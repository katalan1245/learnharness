/**
 * Study groups (docs/study-together.md), kept by the accounts front door:
 * the only process that knows who is signed in, so the only one that can
 * say who is in a group. Each group is one file in <LH_ACCOUNTS_ROOT>/groups/,
 * readable by the front door only (like accounts.json).
 *
 * A group holds the course plan everyone learns (frozen when the group was
 * made), who is in it and what each member shows, the last progress each
 * member's own process reported, the group's exams (with their answers,
 * which never leave the front door) and the members' notes.
 *
 * What a member hides is never stored: snapshots are trimmed to their
 * choices when they arrive and when the choices change.
 */
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import {
	GROUP_LIMITS,
	checkGroupName,
	checkNoteText,
	checkShow,
	checkSnapshot,
	groupLessonIds,
	isDay,
	isGroupId,
	isItemId,
	trimSnapshot,
	type GroupExamRecord,
	type GroupExamView,
	type GroupListItem,
	type GroupMemberView,
	type GroupPreview,
	type GroupShow,
	type GroupView,
	type MemberSnapshot,
} from "../core/contracts/group.ts";
import { parseExamQuestions } from "../core/contracts/exam.ts";
import { SHARE_FORMAT, SHARE_VERSION, checkSharePackage, type SharedCourse } from "../core/contracts/share.ts";
import { writeFileAtomicSync } from "../store/atomic-write.ts";
import { ADMIN_ID, type AccountsStore } from "./accounts.ts";
import type { ChildAccount } from "./children.ts";

export interface MemberRecord {
	accountId: string;
	joinedAt: string;
	/** Their own copy of the course, in their account. */
	courseId?: string;
	show: GroupShow;
	snapshot?: MemberSnapshot;
	/** Group exam id → their own exam id. */
	exams: Record<string, string>;
}

export interface NoteRecord {
	id: string;
	by: string;
	at: string;
	text: string;
	lessonId?: string;
}

export interface GroupRecord {
	version: 1;
	id: string;
	name: string;
	createdAt: string;
	organizer: string;
	targetDate?: string;
	joinToken: string;
	course: SharedCourse;
	members: MemberRecord[];
	exams: GroupExamRecord[];
	notes: NoteRecord[];
}

/** A group keeps its course plan; real plans are a few dozen KB. */
const MAX_COURSE_CHARS = 400_000;
const ACCOUNT_ID_RE = /^(admin|[a-z0-9]{12})$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;
const newId = (prefix: string, bytes = 8) => `${prefix}_${randomBytes(bytes).toString("hex")}`;

export class GroupsStore {
	readonly dir: string;

	constructor(root: string) {
		this.dir = path.join(root, "groups");
	}

	private file(id: string): string {
		if (!isGroupId(id)) throw new Error("Invalid group id.");
		return path.join(this.dir, `${id}.json`);
	}

	read(id: string): GroupRecord | null {
		if (!isGroupId(id)) return null;
		try {
			const parsed = JSON.parse(fs.readFileSync(this.file(id), "utf-8")) as GroupRecord;
			return parsed?.version === 1 && parsed.id === id && Array.isArray(parsed.members) ? parsed : null;
		} catch { return null; }
	}

	list(): GroupRecord[] {
		let names: string[] = [];
		try { names = fs.readdirSync(this.dir); } catch { return []; }
		return names.filter((n) => n.endsWith(".json")).map((n) => this.read(n.slice(0, -5))).filter((g): g is GroupRecord => !!g)
			.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	}

	write(group: GroupRecord): GroupRecord {
		fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
		writeFileAtomicSync(this.file(group.id), JSON.stringify(group) + "\n", { mode: 0o600 });
		return group;
	}

	delete(id: string): void {
		try { fs.unlinkSync(this.file(id)); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
	}

	/** Read, change and write one group. The change returns false to skip writing. */
	update(id: string, change: (group: GroupRecord) => boolean | void): GroupRecord | null {
		const group = this.read(id);
		if (!group) return null;
		if (change(group) === false) return group;
		return this.write(group);
	}

	byToken(token: unknown): GroupRecord | null {
		if (typeof token !== "string" || !TOKEN_RE.test(token)) return null;
		return this.list().find((g) => g.joinToken === token) ?? null;
	}
}

// ─── The API ─────────────────────────────────────────────────────────────────

export interface Who { id: string; username: string }

/** One call into an account's own process (ChildManager.call). */
export type Bridge = (account: ChildAccount, action: string, body: unknown, options?: { start?: boolean; timeoutMs?: number }) => Promise<{ status: number; body: unknown } | null>;

export interface GroupsDeps {
	groups: GroupsStore;
	accounts: AccountsStore;
	bridge: Bridge;
	now?: () => number;
}

export interface GroupsRequest {
	method: string;
	/** The path after /api/groups, split on "/". */
	parts: string[];
	body: Record<string, unknown>;
	who: Who;
	origin?: string;
}

export interface GroupsAnswer { status: number; body: Record<string, unknown> }

const ok = (body: Record<string, unknown> = { ok: true }, status = 200): GroupsAnswer => ({ status, body });
const fail = (status: number, error: string, extra: Record<string, unknown> = {}): GroupsAnswer => ({ status, body: { error, ...extra } });

/** Seconds between progress reads of the person looking, and of the others. */
const SELF_SYNC_MS = 10_000;
const OTHERS_SYNC_MS = 60_000;

export function createGroupsApi(deps: GroupsDeps) {
	const { groups, accounts } = deps;
	const now = () => (deps.now ?? Date.now)();
	const iso = () => new Date(now()).toISOString();
	/** When each member's progress was last read, per group (memory only). */
	const lastSync = new Map<string, number>();

	function usernameOf(accountId: string): string | null {
		if (accountId === ADMIN_ID) return accounts.ownerUsername();
		return accounts.byId(accountId)?.username ?? null;
	}

	function childOf(accountId: string): ChildAccount | null {
		if (accountId === ADMIN_ID) return { id: ADMIN_ID, username: accounts.ownerUsername() };
		const account = accounts.byId(accountId);
		return account ? { id: account.id, username: account.username, uid: account.uid } : null;
	}

	/** Members whose accounts still exist. A removed account drops out of every group. */
	function live(group: GroupRecord): MemberRecord[] {
		return group.members.filter((m) => usernameOf(m.accountId) !== null);
	}

	function memberOf(group: GroupRecord, accountId: string): MemberRecord | undefined {
		return live(group).find((m) => m.accountId === accountId);
	}

	function mine(accountId: string): GroupRecord[] {
		return groups.list().filter((g) => memberOf(g, accountId));
	}

	function joinUrl(group: GroupRecord, origin?: string): string {
		return `${origin ?? ""}/groups/join#${group.joinToken}`;
	}

	async function call(accountId: string, action: string, body: unknown, options: { start?: boolean; timeoutMs?: number } = {}): Promise<{ status: number; body: Record<string, unknown> } | null> {
		const child = childOf(accountId);
		if (!child) return null;
		try {
			const answer = await deps.bridge(child, action, body, options);
			if (!answer) return null;
			const value = answer.body && typeof answer.body === "object" && !Array.isArray(answer.body) ? answer.body as Record<string, unknown> : {};
			return { status: answer.status, body: value };
		} catch {
			return null;
		}
	}

	const coursePackageOf = (group: GroupRecord) => ({
		format: SHARE_FORMAT, version: SHARE_VERSION, kind: "course", createdAt: group.createdAt,
		...(usernameOf(group.organizer) ? { from: usernameOf(group.organizer) } : {}), course: group.course,
	});

	const errorOf = (answer: { body: Record<string, unknown> } | null, fallback: string) =>
		typeof answer?.body.error === "string" ? answer.body.error.slice(0, 300) : fallback;

	// ─── Reading members' progress ────────────────────────────────────────

	interface SyncResult { accountId: string; snapshot?: unknown; pending: Array<{ examId: string; questions: unknown; title?: unknown; minutes?: unknown }> }

	async function syncOne(group: GroupRecord, member: MemberRecord, self: boolean): Promise<SyncResult | null> {
		const key = `${group.id}:${member.accountId}`;
		const since = now() - (lastSync.get(key) ?? 0);
		if (since < (self ? SELF_SYNC_MS : OTHERS_SYNC_MS)) return null;
		lastSync.set(key, now());
		const options = { start: self, timeoutMs: 5000 };
		const answer = await call(member.accountId, "snapshot", { courseId: member.courseId ?? "", examIds: Object.values(member.exams) }, options);
		if (!answer || answer.status !== 200) return null;
		const pending: SyncResult["pending"] = [];
		for (const exam of group.exams) {
			if (exam.by !== member.accountId || exam.questions.length) continue;
			const out = await call(member.accountId, "export-exam", { examId: exam.sourceExamId, courseId: member.courseId ?? "" }, options);
			if (out?.status === 200 && Array.isArray(out.body.questions)) pending.push({ examId: exam.id, questions: out.body.questions, title: out.body.title, minutes: out.body.minutes });
		}
		return { accountId: member.accountId, snapshot: answer.body, pending };
	}

	async function sync(groupId: string, viewer: string): Promise<void> {
		const group = groups.read(groupId);
		if (!group) return;
		const results = await Promise.all(live(group).map((m) => syncOne(group, m, m.accountId === viewer).catch(() => null)));
		const found = results.filter((r): r is SyncResult => !!r);
		if (!found.length) return;
		groups.update(groupId, (g) => {
			const lessonIds = groupLessonIds(g.course);
			for (const r of found) {
				const member = g.members.find((m) => m.accountId === r.accountId);
				if (!member) continue;
				member.snapshot = checkSnapshot(r.snapshot, g.course, member.show, new Map(Object.entries(member.exams)), new Date(now()));
				for (const p of r.pending) {
					const exam = g.exams.find((e) => e.id === p.examId && e.by === r.accountId && !e.questions.length);
					if (!exam) continue;
					const questions = parseExamQuestions(JSON.stringify({ questions: p.questions }), lessonIds);
					if (questions.length) exam.questions = questions;
				}
			}
		});
	}

	// ─── Views ────────────────────────────────────────────────────────────

	function view(group: GroupRecord, who: Who, origin?: string): GroupView {
		const members = live(group);
		const me = members.find((m) => m.accountId === who.id)!;
		const name = (id: string) => usernameOf(id) ?? "someone who left";
		const memberViews: GroupMemberView[] = members.map((m) => {
			const you = m.accountId === who.id;
			const snapshot = trimSnapshot(m.snapshot, m.show);
			return {
				id: m.accountId, username: name(m.accountId), you, organizer: m.accountId === group.organizer, joinedAt: m.joinedAt,
				show: m.show, ...(snapshot ? { snapshot } : {}),
			};
		});
		const exams: GroupExamView[] = group.exams.map((e) => {
			const scores = members
				.filter((m) => m.show.exams && typeof m.snapshot?.exams?.[e.id]?.score === "number")
				.map((m) => ({ username: name(m.accountId), you: m.accountId === who.id, score: m.snapshot!.exams![e.id]!.score!, ...(m.snapshot!.exams![e.id]!.at ? { at: m.snapshot!.exams![e.id]!.at } : {}) }))
				.sort((a, b) => b.score - a.score);
			return {
				id: e.id, title: e.title, by: name(e.by), byYou: e.by === who.id, createdAt: e.createdAt, minutes: e.minutes,
				questionCount: e.questions.length, pending: e.questions.length === 0,
				...(me.exams[e.id] ? { yourExamId: me.exams[e.id] } : {}), scores,
			};
		}).reverse();
		return {
			id: group.id, name: group.name, createdAt: group.createdAt, organizer: group.organizer === who.id,
			...(group.targetDate ? { targetDate: group.targetDate } : {}),
			course: group.course,
			members: memberViews,
			exams,
			notes: [...group.notes].reverse().map((n) => ({ id: n.id, by: name(n.by), byYou: n.by === who.id, at: n.at, text: n.text, ...(n.lessonId ? { lessonId: n.lessonId } : {}) })),
			...(me.courseId ? { yourCourseId: me.courseId } : {}),
			...(group.organizer === who.id ? { joinUrl: joinUrl(group, origin) } : {}),
		};
	}

	function listItem(group: GroupRecord, who: Who): GroupListItem {
		const me = memberOf(group, who.id)!;
		const lessons = groupLessonIds(group.course).length;
		const p = me.snapshot?.progress;
		return {
			id: group.id, name: group.name, courseTitle: group.course.title, members: live(group).length, organizer: group.organizer === who.id,
			...(me.courseId ? { yourCourseId: me.courseId } : {}),
			...(group.targetDate ? { targetDate: group.targetDate } : {}),
			...(p ? { yourProgress: { done: p.done, total: p.total || lessons } } : {}),
		};
	}

	// ─── Actions ──────────────────────────────────────────────────────────

	async function create(req: GroupsRequest): Promise<GroupsAnswer> {
		const { who, body } = req;
		if (typeof body.courseId !== "string" || !/^[a-z0-9_-]{1,80}$/i.test(body.courseId)) return fail(400, "Choose one of your courses.");
		if (groups.list().length >= GROUP_LIMITS.groups) return fail(409, `This server has room for ${GROUP_LIMITS.groups} groups.`);
		if (mine(who.id).length >= GROUP_LIMITS.perPerson) return fail(409, `You're in ${GROUP_LIMITS.perPerson} groups already. Leave one first.`);
		const answer = await call(who.id, "course-package", { courseId: body.courseId }, { timeoutMs: 30_000 });
		if (!answer || answer.status !== 200) return fail(answer?.status && answer.status < 500 ? answer.status : 502, errorOf(answer, "Couldn't read that course. Try again."));
		const checked = checkSharePackage(answer.body.package);
		if (!checked.ok || checked.pkg.kind !== "course") return fail(400, checked.ok ? "That isn't a course." : checked.error);
		if (JSON.stringify(checked.pkg.course).length > MAX_COURSE_CHARS) return fail(413, "That course is too big for a group.");
		const named = checkGroupName(body.name ?? checked.pkg.course.title);
		if ("error" in named) return fail(400, named.error);
		const at = iso();
		const group = groups.write({
			version: 1, id: newId("grp"), name: named.name.slice(0, GROUP_LIMITS.name), createdAt: at, organizer: who.id,
			joinToken: randomBytes(24).toString("base64url"), course: checked.pkg.course,
			members: [{ accountId: who.id, joinedAt: at, courseId: body.courseId, show: checkShow(body.show), exams: {} }],
			exams: [], notes: [],
		});
		console.log(`[front door] ${who.username} made the study group ${group.id}.`);
		return ok({ group: view(group, who, req.origin) }, 201);
	}

	async function join(req: GroupsRequest): Promise<GroupsAnswer> {
		const { who, body } = req;
		const group = groups.byToken(body.token);
		if (!group) return fail(404, "This group link doesn't work. Ask for a new one.");
		const members = live(group);
		const already = members.some((m) => m.accountId === who.id);
		if (body.join !== true) {
			const preview: GroupPreview = {
				name: group.name, courseTitle: group.course.title, lessons: groupLessonIds(group.course).length,
				organizer: usernameOf(group.organizer) ?? "", members: members.map((m) => usernameOf(m.accountId)!),
				alreadyMember: already, ...(already ? { groupId: group.id } : {}),
			};
			return ok({ preview });
		}
		if (already) return ok({ groupId: group.id });
		if (members.length >= GROUP_LIMITS.members) return fail(409, `This group is full (${GROUP_LIMITS.members} people).`);
		if (mine(who.id).length >= GROUP_LIMITS.perPerson) return fail(409, `You're in ${GROUP_LIMITS.perPerson} groups already. Leave one first.`);
		const copied = await call(who.id, "import-course", { package: coursePackageOf(group) }, { timeoutMs: 60_000 });
		const courseId = copied?.status === 201 || copied?.status === 200 ? copied.body.courseId : undefined;
		if (typeof courseId !== "string") return fail(502, errorOf(copied, "Couldn't copy the course into your account. Try again."));
		const show = checkShow(body.show);
		const saved = groups.update(group.id, (g) => {
			if (g.joinToken !== body.token) return false;
			g.members = g.members.filter((m) => m.accountId !== who.id);
			g.members.push({ accountId: who.id, joinedAt: iso(), courseId, show, exams: {} });
		});
		if (!saved || !memberOf(saved, who.id)) return fail(404, "This group link stopped working. Ask for a new one.");
		console.log(`[front door] ${who.username} joined the study group ${group.id}.`);
		return ok({ groupId: group.id, courseId });
	}

	async function copyCourse(group: GroupRecord, who: Who): Promise<GroupsAnswer> {
		const copied = await call(who.id, "import-course", { package: coursePackageOf(group) }, { timeoutMs: 60_000 });
		const courseId = copied?.body.courseId;
		if (typeof courseId !== "string") return fail(502, errorOf(copied, "Couldn't copy the course. Try again."));
		groups.update(group.id, (g) => { const m = g.members.find((x) => x.accountId === who.id); if (!m) return false; m.courseId = courseId; });
		lastSync.delete(`${group.id}:${who.id}`);
		return ok({ courseId });
	}

	async function publishExam(group: GroupRecord, me: MemberRecord, who: Who, examId: unknown): Promise<GroupsAnswer> {
		if (typeof examId !== "string" || !/^exam_[a-z0-9_]+$/.test(examId) || examId.length > 64) return fail(400, "Choose one of your exams.");
		if (group.exams.length >= GROUP_LIMITS.exams) return fail(409, `A group holds ${GROUP_LIMITS.exams} exams. Remove an old one first.`);
		if (Object.values(me.exams).includes(examId)) return fail(409, "That exam is in the group already.");
		if (!me.courseId) return fail(409, "Copy the group's course first.");
		const out = await call(who.id, "export-exam", { examId, courseId: me.courseId });
		if (!out || out.status !== 200) return fail(out?.status && out.status < 500 ? out.status : 502, errorOf(out, "Couldn't read that exam. Try again."));
		const questions = Array.isArray(out.body.questions) ? parseExamQuestions(JSON.stringify({ questions: out.body.questions }), groupLessonIds(group.course)) : [];
		const minutes = typeof out.body.minutes === "number" && Number.isInteger(out.body.minutes) && out.body.minutes > 0 && out.body.minutes <= 120 ? out.body.minutes : 20;
		const title = typeof out.body.title === "string" && out.body.title.trim() ? out.body.title.trim().slice(0, 300) : group.course.title;
		const record: GroupExamRecord = { id: newId("gex", 8), by: who.id, createdAt: iso(), title, minutes, questions, sourceExamId: examId };
		groups.update(group.id, (g) => {
			const m = g.members.find((x) => x.accountId === who.id);
			if (!m) return false;
			g.exams.push(record);
			m.exams[record.id] = examId;
		});
		return ok({ examId: record.id, pending: questions.length === 0 }, 201);
	}

	async function takeExam(group: GroupRecord, me: MemberRecord, who: Who, groupExamId: string): Promise<GroupsAnswer> {
		const exam = group.exams.find((e) => e.id === groupExamId);
		if (!exam) return fail(404, "That exam was removed.");
		if (me.exams[exam.id]) return ok({ examId: me.exams[exam.id] });
		if (!exam.questions.length) return fail(409, `${usernameOf(exam.by) ?? "Its author"}'s exam is still being written. Try again in a minute.`);
		const out = await call(who.id, "import-exam", {
			courseId: me.courseId ?? "", title: exam.title, minutes: exam.minutes, questions: exam.questions,
			group: { groupId: group.id, groupName: group.name, by: usernameOf(exam.by) ?? "", examId: exam.id },
		});
		const localId = out?.body.examId;
		if (typeof localId !== "string") return fail(out?.status && out.status < 500 ? out.status : 502, errorOf(out, "Couldn't set up the exam in your account. Try again."), out?.body.code === "no-course" ? { code: "no-course" } : {});
		groups.update(group.id, (g) => { const m = g.members.find((x) => x.accountId === who.id); if (!m) return false; m.exams[exam.id] = localId; });
		lastSync.delete(`${group.id}:${who.id}`);
		return ok({ examId: localId }, 201);
	}

	/** The organizer leaves or is gone: the longest-standing member takes over; an empty group is deleted. */
	function settle(g: GroupRecord): boolean {
		const members = live(g);
		g.members = members;
		if (!members.length) return false;
		if (!members.some((m) => m.accountId === g.organizer)) g.organizer = members[0]!.accountId;
		return true;
	}

	async function handle(req: GroupsRequest): Promise<GroupsAnswer> {
		const { method, parts, who, body } = req;
		if (parts.length === 0) {
			if (method === "GET") return ok({ groups: mine(who.id).map((g) => listItem(g, who)) });
			if (method === "POST") return create(req);
			return fail(405, "Method not allowed.");
		}
		if (parts[0] === "join" && parts.length === 1 && method === "POST") return join(req);

		const group = groups.read(parts[0]!);
		const me = group ? memberOf(group, who.id) : undefined;
		// Not a member looks the same as no such group.
		if (!group || !me) return fail(404, "No such group, or you're not in it.");
		const organizer = group.organizer === who.id;
		const rest = parts.slice(1);
		const action = `${method} ${rest.map((p, i) => (i === 1 && rest.length >= 2 && ["members", "notes", "exams"].includes(rest[0]!) ? ":id" : p)).join("/")}`;
		const itemId = rest[1];

		switch (action) {
			case "GET ": {
				await sync(group.id, who.id);
				const fresh = groups.read(group.id);
				if (!fresh || !memberOf(fresh, who.id)) return fail(404, "No such group, or you're not in it.");
				return ok({ group: view(fresh, who, req.origin), today: new Date(now()).toISOString().slice(0, 10) });
			}
			case "PUT ": {
				if (!organizer) return fail(403, "Only the group's organizer changes its name and date.");
				let name: string | undefined;
				if (body.name !== undefined) {
					const checked = checkGroupName(body.name);
					if ("error" in checked) return fail(400, checked.error);
					name = checked.name;
				}
				if (body.targetDate !== undefined && body.targetDate !== null && !isDay(body.targetDate)) return fail(400, "Pick a date.");
				groups.update(group.id, (g) => {
					if (name) g.name = name;
					if (body.targetDate === null || body.targetDate === "") delete g.targetDate;
					else if (typeof body.targetDate === "string") g.targetDate = body.targetDate;
				});
				return ok();
			}
			case "DELETE ": {
				if (!organizer) return fail(403, "Only the group's organizer can delete it.");
				groups.delete(group.id);
				console.log(`[front door] ${who.username} deleted the study group ${group.id}.`);
				return ok();
			}
			case "POST link": {
				if (!organizer) return fail(403, "Only the group's organizer makes join links.");
				const saved = groups.update(group.id, (g) => { g.joinToken = randomBytes(24).toString("base64url"); });
				return ok({ joinUrl: joinUrl(saved!, req.origin) });
			}
			case "PUT me": {
				const show = checkShow(body.show, me.show);
				groups.update(group.id, (g) => {
					const m = g.members.find((x) => x.accountId === who.id);
					if (!m) return false;
					m.show = show;
					m.snapshot = trimSnapshot(m.snapshot, show);
				});
				lastSync.delete(`${group.id}:${who.id}`);
				return ok({ show });
			}
			case "POST leave": {
				groups.update(group.id, (g) => {
					g.members = g.members.filter((m) => m.accountId !== who.id);
					if (!settle(g)) { groups.delete(g.id); return false; }
				});
				return ok();
			}
			case "POST copy-course":
				// Only when their copy is missing, so it can't fill their account with copies.
				if (me.courseId && me.snapshot?.hasCourse !== false) return fail(409, "You have the course already.");
				return copyCourse(group, who);
			case "DELETE members/:id": {
				if (!organizer) return fail(403, "Only the group's organizer removes people.");
				if (!itemId || !ACCOUNT_ID_RE.test(itemId)) return fail(404, "No such member.");
				if (itemId === who.id) return fail(409, "Leave the group instead.");
				if (!group.members.some((m) => m.accountId === itemId)) return fail(404, "No such member.");
				groups.update(group.id, (g) => { g.members = g.members.filter((m) => m.accountId !== itemId); });
				return ok();
			}
			case "POST notes": {
				const text = checkNoteText(body.text);
				if ("error" in text) return fail(400, text.error);
				const lessonId = typeof body.lessonId === "string" && groupLessonIds(group.course).includes(body.lessonId) ? body.lessonId : undefined;
				const note: NoteRecord = { id: newId("note", 8), by: who.id, at: iso(), text: text.text, ...(lessonId ? { lessonId } : {}) };
				groups.update(group.id, (g) => { g.notes.push(note); if (g.notes.length > GROUP_LIMITS.notes) g.notes.splice(0, g.notes.length - GROUP_LIMITS.notes); });
				return ok({ noteId: note.id }, 201);
			}
			case "DELETE notes/:id": {
				const note = group.notes.find((n) => n.id === itemId);
				if (!note || !isItemId(itemId)) return fail(404, "No such note.");
				if (note.by !== who.id && !organizer) return fail(403, "You can remove your own notes.");
				groups.update(group.id, (g) => { g.notes = g.notes.filter((n) => n.id !== itemId); });
				return ok();
			}
			case "POST exams":
				return publishExam(group, me, who, body.examId);
			case "POST exams/:id/take":
				if (!isItemId(itemId)) return fail(404, "That exam was removed.");
				return takeExam(group, me, who, itemId!);
			case "DELETE exams/:id": {
				const exam = group.exams.find((e) => e.id === itemId);
				if (!exam || !isItemId(itemId)) return fail(404, "That exam was removed.");
				if (exam.by !== who.id && !organizer) return fail(403, "Only whoever posted it, or the organizer, removes an exam.");
				// Everyone's own copies stay in their accounts; only the group's entry goes.
				groups.update(group.id, (g) => {
					g.exams = g.exams.filter((e) => e.id !== itemId);
					for (const m of g.members) { delete m.exams[itemId!]; if (m.snapshot?.exams) delete m.snapshot.exams[itemId!]; }
				});
				return ok();
			}
			default:
				return fail(404, "Not found.");
		}
	}

	return { handle, sync, view };
}

