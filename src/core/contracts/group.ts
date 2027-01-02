/**
 * STUDY GROUPS (docs/study-together.md): friends on the same server learn
 * one course together. The accounts front door keeps the groups (it is the
 * only process that knows who is who); each member learns from their own
 * copy of the course in their own account.
 *
 * Pure types and checks, browser-safe: the group page uses the same pace
 * and lesson-map helpers the front door does.
 */
import type { ExamQuestion } from "./exam.ts";
import type { SharedCourse } from "./share.ts";

export const GROUP_LIMITS = Object.freeze({
	name: 80,
	/** Groups on the whole server. */
	groups: 40,
	/** Groups one person is in. */
	perPerson: 20,
	members: 12,
	exams: 30,
	notes: 300,
	noteText: 1000,
});

/** What a member lets the rest of the group see. Hidden parts are never stored. */
export interface GroupShow {
	/** Lessons finished and the lesson they're on. */
	progress: boolean;
	/** Study time this week, streak and the last day they studied. */
	study: boolean;
	/** Their scores on group exams. */
	exams: boolean;
}

export const DEFAULT_SHOW: GroupShow = Object.freeze({ progress: true, study: true, exams: true });

export type SnapshotLessonStatus = "in_progress" | "done" | "skipped";

/** What a member's own account reports about their copy of the course. */
export interface MemberSnapshot {
	at: string;
	/** False when they deleted their copy. */
	hasCourse: boolean;
	progress?: {
		/** Keyed by the GROUP plan's lesson ids. */
		lessons: Record<string, SnapshotLessonStatus>;
		done: number;
		total: number;
		next?: { lessonId: string; title: string };
	};
	study?: { weekSeconds: number; streak: number; lastStudied?: string };
	/** By group exam id. */
	exams?: Record<string, { status: string; score?: number; at?: string }>;
}

// ─── What the browser sees ───────────────────────────────────────────────────

export interface GroupMemberView {
	id: string;
	username: string;
	you: boolean;
	organizer: boolean;
	joinedAt: string;
	/** Only what they chose to show (everything, for yourself). */
	show: GroupShow;
	snapshot?: MemberSnapshot;
}

export interface GroupExamView {
	id: string;
	title: string;
	by: string;
	byYou: boolean;
	createdAt: string;
	minutes: number;
	questionCount: number;
	/** The publisher's exam is still being written. */
	pending: boolean;
	/** Your own exam from it, once you took it. */
	yourExamId?: string;
	/** Scores of everyone who shows them, best first. */
	scores: Array<{ username: string; you: boolean; score: number; at?: string }>;
}

export interface GroupNoteView {
	id: string;
	by: string;
	byYou: boolean;
	at: string;
	text: string;
	lessonId?: string;
}

export interface GroupView {
	id: string;
	name: string;
	createdAt: string;
	organizer: boolean;
	targetDate?: string;
	course: SharedCourse;
	members: GroupMemberView[];
	exams: GroupExamView[];
	notes: GroupNoteView[];
	/** Your own copy of the course in your account. */
	yourCourseId?: string;
	/** Only for the organizer. */
	joinUrl?: string;
}

export interface GroupListItem {
	id: string;
	name: string;
	courseTitle: string;
	members: number;
	organizer: boolean;
	yourCourseId?: string;
	targetDate?: string;
	yourProgress?: { done: number; total: number };
}

/** The join page's preview of a group, before joining. */
export interface GroupPreview {
	name: string;
	courseTitle: string;
	lessons: number;
	organizer: string;
	members: string[];
	alreadyMember: boolean;
	groupId?: string;
}

// ─── Checks ──────────────────────────────────────────────────────────────────

const GROUP_ID_RE = /^grp_[a-f0-9]{16}$/;
const ITEM_ID_RE = /^[a-z]{1,4}_[a-f0-9]{12,32}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isGroupId(id: unknown): id is string {
	return typeof id === "string" && GROUP_ID_RE.test(id);
}

/** Group exam and note ids, and account ids. */
export function isItemId(id: unknown): id is string {
	return typeof id === "string" && id.length <= 40 && ITEM_ID_RE.test(id);
}

export function isDay(value: unknown): value is string {
	return typeof value === "string" && DAY_RE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
}

export function checkGroupName(raw: unknown): { name: string } | { error: string } {
	if (typeof raw !== "string") return { error: "Give the group a name." };
	const name = raw.replace(/\s+/g, " ").trim();
	if (!name) return { error: "Give the group a name." };
	if (name.length > GROUP_LIMITS.name) return { error: `Keep the name under ${GROUP_LIMITS.name} characters.` };
	return { name };
}

export function checkShow(raw: unknown, fallback: GroupShow = DEFAULT_SHOW): GroupShow {
	const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const pick = (key: keyof GroupShow) => typeof value[key] === "boolean" ? value[key] as boolean : fallback[key];
	return { progress: pick("progress"), study: pick("study"), exams: pick("exams") };
}

export function checkNoteText(raw: unknown): { text: string } | { error: string } {
	if (typeof raw !== "string" || !raw.trim()) return { error: "Write something first." };
	const text = raw.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
	if (text.length > GROUP_LIMITS.noteText) return { error: `Keep notes under ${GROUP_LIMITS.noteText} characters.` };
	return { text };
}

export function groupLessonIds(course: SharedCourse): string[] {
	return course.modules.flatMap((m) => m.lessons.map((l) => l.id));
}

const finite = (v: unknown, min: number, max: number): number | undefined =>
	typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : undefined;

/**
 * A member's account reported its progress: rebuild the snapshot from known
 * fields only, with lessons mapped to the group plan (by id, or by title when
 * the sharer's own ids were renamed for sharing), and keep only what they show.
 */
export function checkSnapshot(raw: unknown, course: SharedCourse, show: GroupShow, examIds: ReadonlyMap<string, string>, now: Date = new Date()): MemberSnapshot {
	const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const out: MemberSnapshot = { at: now.toISOString(), hasCourse: value.hasCourse === true };
	const p = value.progress as Record<string, unknown> | undefined;
	if (show.progress && out.hasCourse && p && typeof p === "object") {
		const byId = new Map<string, string>(), byTitle = new Map<string, string>();
		for (const m of course.modules) for (const l of m.lessons) { byId.set(l.id, l.id); if (!byTitle.has(l.title)) byTitle.set(l.title, l.id); }
		const lessons: Record<string, SnapshotLessonStatus> = {};
		let next: { lessonId: string; title: string } | undefined;
		const list = Array.isArray(p.lessons) ? (p.lessons as Array<Record<string, unknown>>).slice(0, 400) : [];
		for (const l of list) {
			if (!l || typeof l !== "object") continue;
			const id = (typeof l.id === "string" && byId.get(l.id)) || (typeof l.title === "string" && byTitle.get(l.title));
			if (!id) continue;
			if (l.status === "done" || l.status === "in_progress" || l.status === "skipped") lessons[id] = l.status;
			if (l.next === true && !next) next = { lessonId: id, title: course.modules.flatMap((m) => m.lessons).find((x) => x.id === id)!.title };
		}
		const total = finite(p.total, 0, 1000) ?? 0;
		out.progress = { lessons, done: Math.min(finite(p.done, 0, 1000) ?? 0, total), total, ...(next ? { next } : {}) };
	}
	const s = value.study as Record<string, unknown> | undefined;
	if (show.study && s && typeof s === "object") {
		out.study = {
			weekSeconds: finite(s.weekSeconds, 0, 7 * 24 * 3600) ?? 0,
			streak: finite(s.streak, 0, 100_000) ?? 0,
			...(isDay(s.lastStudied) ? { lastStudied: s.lastStudied } : {}),
		};
	}
	const e = value.exams as Record<string, unknown> | undefined;
	if (show.exams && e && typeof e === "object") {
		const exams: NonNullable<MemberSnapshot["exams"]> = {};
		for (const [groupExamId, localId] of examIds) {
			const r = e[localId] as Record<string, unknown> | undefined;
			if (!r || typeof r !== "object" || typeof r.status !== "string") continue;
			const status = ["ready", "in_progress", "grading", "graded", "failed", "generating"].includes(r.status) ? r.status : "ready";
			const score = status === "graded" ? finite(r.score, 0, 100) : undefined;
			const at = typeof r.at === "string" && !Number.isNaN(Date.parse(r.at)) ? new Date(r.at).toISOString() : undefined;
			exams[groupExamId] = { status, ...(score !== undefined ? { score } : {}), ...(at ? { at } : {}) };
		}
		out.exams = exams;
	}
	return out;
}

/** Keep only what a member now shows (after they hide something). */
export function trimSnapshot(snapshot: MemberSnapshot | undefined, show: GroupShow): MemberSnapshot | undefined {
	if (!snapshot) return undefined;
	const { progress, study, exams, ...rest } = snapshot;
	return { ...rest, ...(show.progress && progress ? { progress } : {}), ...(show.study && study ? { study } : {}), ...(show.exams && exams ? { exams } : {}) };
}

// ─── Pace ────────────────────────────────────────────────────────────────────

export type Pace = { kind: "ahead" | "on-track" | "behind"; expected: number; lessons: number } | { kind: "done" } | { kind: "past" };

/**
 * Where someone should be by today to finish by the group's target date,
 * counting evenly from the day the group started. `lessons` is how many
 * lessons ahead (or behind) of that they are.
 */
export function paceFor(done: number, total: number, startedAt: string, targetDate: string, today: string): Pace | null {
	if (!isDay(targetDate) || total <= 0) return null;
	if (done >= total) return { kind: "done" };
	const start = Date.parse(`${startedAt.slice(0, 10)}T00:00:00Z`), end = Date.parse(`${targetDate}T00:00:00Z`), now = Date.parse(`${today}T00:00:00Z`);
	if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(now)) return null;
	if (now > end) return { kind: "past" };
	// On the group's first day there's no pace to be ahead of yet.
	if (now - start < 86_400_000) return null;
	const span = Math.max(1, end - start);
	const expected = Math.min(total, Math.max(0, Math.floor((total * (now - start)) / span)));
	const lessons = done - expected;
	return { kind: lessons >= 1 ? "ahead" : lessons <= -2 ? "behind" : "on-track", expected, lessons };
}

/** Who finished each lesson of the group's plan (usernames, in member order). */
export function lessonMap(course: SharedCourse, members: readonly GroupMemberView[]): Map<string, { done: string[]; here: string[] }> {
	const map = new Map<string, { done: string[]; here: string[] }>();
	for (const id of groupLessonIds(course)) map.set(id, { done: [], here: [] });
	for (const m of members) {
		const p = m.snapshot?.progress;
		if (!p) continue;
		for (const [id, status] of Object.entries(p.lessons)) if (status === "done") map.get(id)?.done.push(m.username);
		if (p.next) map.get(p.next.lessonId)?.here.push(m.username);
	}
	return map;
}

/** A group exam, as the front door keeps it (questions never reach a browser). */
export interface GroupExamRecord {
	id: string;
	by: string;
	createdAt: string;
	title: string;
	minutes: number;
	/** Empty while the publisher's exam is still being written. */
	questions: ExamQuestion[];
	/** The publisher's own exam, for a pending one. */
	sourceExamId: string;
}
