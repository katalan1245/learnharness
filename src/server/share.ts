/**
 * Sharing a course or card deck with a friend (docs/sharing.md).
 *
 *   GET  /api/share                 → your share links, and what you can share
 *   POST /api/share { action: "preview", kind, id }  → the package that would travel
 *   POST /api/share { action: "create",  kind, id }  → a new link /shared/<code>
 *   POST /api/share { action: "stop",    code }      → delete one of YOUR links
 *   POST /api/share { action: "import",  code | package } → copy into this account
 *   GET  /api/share/<code>          → the shared package, for the preview page
 *
 * Share links are files in the SHARE FOLDER (LH_SHARE_DIR): one folder every
 * account's process can read. With accounts, the front door points every
 * process at /data/shares; without it, the folder sits in the data dir.
 * A link's package is frozen when it's made. Which links are yours is kept
 * in your own data dir (share-links.json), so only you can stop your links.
 *
 * Files in the share folder may come from another account: they are
 * re-checked field by field (checkSharePackage) every time they are read.
 * Importing makes an independent copy: a new course (with its own planner
 * chat) or a new deck with new cards and a fresh schedule.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";
import {
	checkSharePackage,
	courseSharePackage,
	deckSharePackage,
	sharedCourseInput,
	summarizeShare,
	SHARE_LIMITS,
	type FlashcardsStateView,
	type ShareKind,
	type SharePackage,
	type ShareSummary,
} from "../core/contracts/share.ts";
import { applyCoursePlan, isCourseId, listCourses, readCourse } from "../store/courses.ts";
import { writeFileAtomicSync } from "../store/atomic-write.ts";
import { cloudMode } from "./cloud-auth.ts";
import { isPluginHostError } from "./plugin-host.ts";

const FLASHCARDS = "flashcards";
const CODE_RE = /^[A-Za-z0-9_-]{22,64}$/;
const MAX_LINKS = 200;

export type PluginCall = (pluginId: string, operation: string, input?: unknown) => Promise<unknown>;

export interface ShareOptions {
	env?: NodeJS.ProcessEnv;
	dataRoot?: string;
	/** Tests: the plugin host's call. */
	call?: PluginCall;
	/** Tests: make the course (and its planner chat); returns its id. */
	createCourse?: (title: string) => string;
	/** Tests: fetch the papers of an imported course. */
	importPapers?: (courseId: string) => Promise<void>;
}

export interface ShareLinkRecord {
	code: string;
	kind: ShareKind;
	/** The course id or deck id it was made from. */
	sourceId: string;
	title: string;
	createdAt: string;
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export function shareDir(env: NodeJS.ProcessEnv = process.env, dataRoot: string = PATHS.data): string {
	const configured = env.LH_SHARE_DIR?.trim();
	return configured ? path.resolve(/* turbopackIgnore: true */ configured) : path.join(/* turbopackIgnore: true */ dataRoot, "shares");
}

const linksFile = (dataRoot: string) => path.join(/* turbopackIgnore: true */ dataRoot, "share-links.json");
const sharedFile = (dir: string, code: string) => {
	if (!CODE_RE.test(code)) throw new Error("Invalid share code.");
	return path.join(/* turbopackIgnore: true */ dir, `${code}.json`);
};

export function readShareLinks(dataRoot: string = PATHS.data): ShareLinkRecord[] {
	try {
		const parsed = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ linksFile(dataRoot), "utf-8")) as { links?: ShareLinkRecord[] };
		return Array.isArray(parsed.links) ? parsed.links.filter((l) => l && typeof l.code === "string" && CODE_RE.test(l.code)) : [];
	} catch {
		return [];
	}
}

function writeShareLinks(links: ShareLinkRecord[], dataRoot: string) {
	fs.mkdirSync(/* turbopackIgnore: true */ dataRoot, { recursive: true });
	writeFileAtomicSync(linksFile(dataRoot), JSON.stringify({ version: 1, links }, null, "\t"));
}

/** A shared package by its code, re-checked. null = no such link (stopped,
 *  never made, or unreadable). */
export function readSharedPackage(code: string, dir: string): SharePackage | null {
	if (typeof code !== "string" || !CODE_RE.test(code)) return null;
	try {
		const file = sharedFile(dir, code);
		if (fs.statSync(/* turbopackIgnore: true */ file).size > SHARE_LIMITS.bytes) return null;
		const checked = checkSharePackage(JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ file, "utf-8")));
		return checked.ok ? checked.pkg : null;
	} catch {
		return null;
	}
}

async function defaultCall(pluginId: string, operation: string, input?: unknown): Promise<unknown> {
	const { getPluginHost } = await import("./plugins.ts");
	return (await getPluginHost()).call(pluginId, operation, input);
}

async function defaultCreateCourse(title: string): Promise<string> {
	const { createCourseSession } = await import("./courses.ts");
	return createCourseSession(title).course.id;
}

async function defaultImportPapers(courseId: string): Promise<void> {
	const { importCoursePapers } = await import("./courses.ts");
	return importCoursePapers(courseId);
}

const accountName = (env: NodeJS.ProcessEnv) => env.LH_ACCOUNT_NAME?.trim() || undefined;

class ShareError extends Error {
	constructor(readonly status: number, message: string, readonly code?: string) { super(message); }
}

function flashcardsFailure(error: unknown): never {
	if (isPluginHostError(error) && (error.status === 409 || error.status === 404)) {
		throw new ShareError(409, "Turn on the Flashcards plugin (Settings → Plugins) to share and copy card decks.", "flashcards_off");
	}
	throw error;
}

async function flashcardsState(call: PluginCall): Promise<FlashcardsStateView> {
	try { return (await call(FLASHCARDS, "get-state", {})) as FlashcardsStateView; }
	catch (error) { flashcardsFailure(error); }
}

/** The package for one of your own courses or decks. */
async function packageFor(kind: unknown, id: unknown, options: ShareOptions): Promise<{ pkg: SharePackage; sourceId: string }> {
	const env = options.env ?? process.env;
	if (kind === "course") {
		const course = isCourseId(id) ? readCourse(id, options.dataRoot) : null;
		if (!course) throw new ShareError(404, "Course not found.");
		const pkg = courseSharePackage(course, accountName(env));
		if (!pkg) throw new ShareError(409, "This course has no plan yet. Finish planning it first.");
		// Whatever can be shared must open: the package passes the same check
		// the friend's side runs.
		const checked = checkSharePackage(pkg);
		if (!checked.ok) throw new ShareError(409, `This course can't be shared as it is. ${checked.error}`);
		return { pkg: checked.pkg, sourceId: course.id };
	}
	if (kind === "deck") {
		if (typeof id !== "string" || !id || id.length > 100) throw new ShareError(404, "Deck not found.");
		const pkg = deckSharePackage(await flashcardsState(options.call ?? defaultCall), id, accountName(env));
		if (!pkg) throw new ShareError(404, "Deck not found.");
		if (pkg.kind === "deck" && pkg.deck.cards.length === 0) throw new ShareError(409, "This deck has no cards to share yet.");
		const checked = checkSharePackage(pkg);
		if (!checked.ok) throw new ShareError(409, `This deck can't be shared as it is. ${checked.error}`);
		return { pkg: checked.pkg, sourceId: id };
	}
	throw new ShareError(400, "kind must be course or deck");
}

function newCode(): string {
	return randomBytes(18).toString("base64url");
}

/** Make a share link: write the frozen package into the share folder and
 *  remember it as yours. */
async function createLink(kind: unknown, id: unknown, options: ShareOptions): Promise<{ record: ShareLinkRecord; summary: ShareSummary }> {
	const dataRoot = options.dataRoot ?? PATHS.data;
	const links = readShareLinks(dataRoot);
	if (links.length >= MAX_LINKS) throw new ShareError(409, `You have ${MAX_LINKS} share links. Stop some old ones first.`);
	const { pkg, sourceId } = await packageFor(kind, id, options);
	const body = JSON.stringify(pkg);
	if (Buffer.byteLength(body) > SHARE_LIMITS.bytes) throw new ShareError(413, "This is too big to share in one link.");
	const dir = shareDir(options.env ?? process.env, dataRoot);
	fs.mkdirSync(/* turbopackIgnore: true */ dir, { recursive: true });
	const code = newCode();
	writeFileAtomicSync(sharedFile(dir, code), body);
	const summary = summarizeShare(pkg);
	const record: ShareLinkRecord = { code, kind: pkg.kind, sourceId, title: summary.title, createdAt: pkg.createdAt };
	writeShareLinks([...links, record], dataRoot);
	return { record, summary };
}

function stopLink(code: unknown, options: ShareOptions): void {
	const dataRoot = options.dataRoot ?? PATHS.data;
	const links = readShareLinks(dataRoot);
	const mine = links.find((l) => l.code === code);
	if (!mine) throw new ShareError(404, "That isn't one of your share links.");
	try { fs.unlinkSync(/* turbopackIgnore: true */ sharedFile(shareDir(options.env ?? process.env, dataRoot), mine.code)); }
	catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
	writeShareLinks(links.filter((l) => l.code !== mine.code), dataRoot);
}

/** Clear all data: stop every link this account made (they share courses
 *  and decks that are about to be gone). */
export function stopAllShareLinks(dataRoot: string = PATHS.data, env: NodeJS.ProcessEnv = process.env): void {
	const dir = shareDir(env, dataRoot);
	for (const link of readShareLinks(dataRoot)) {
		try { fs.unlinkSync(/* turbopackIgnore: true */ sharedFile(dir, link.code)); }
		catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
	}
	try { fs.unlinkSync(/* turbopackIgnore: true */ linksFile(dataRoot)); }
	catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
}

export type ImportResult =
	| { kind: "course"; courseId: string; title: string }
	| { kind: "deck"; deckId: string; deckName: string; cards: number };

/** Copy a package into THIS account, as a new, independent course or deck. */
export async function importSharePackage(pkg: SharePackage, options: ShareOptions = {}): Promise<ImportResult> {
	if (pkg.kind === "course") {
		const input = sharedCourseInput(pkg.course);
		const courseId = await (options.createCourse?.(input.title) ?? defaultCreateCourse(input.title));
		const result = applyCoursePlan(courseId, input, options.dataRoot);
		if (!result.ok) throw new ShareError(400, result.problems?.[0] ?? result.error);
		if (cloudMode(options.env ?? process.env)) void (options.importPapers ?? defaultImportPapers)(courseId).catch(() => {});
		return { kind: "course", courseId, title: result.course.title };
	}
	const call = options.call ?? defaultCall;
	const before = await flashcardsState(call);
	const names = new Set((before.decks ?? []).map((d) => d.name));
	const base = pkg.deck.name.slice(0, SHARE_LIMITS.name - 12);
	let name = pkg.deck.name.slice(0, SHARE_LIMITS.name);
	for (let n = 1; names.has(name); n++) name = n === 1 ? `${base} (copy)` : `${base} (copy ${n})`;
	const known = new Set((before.decks ?? []).map((d) => d.id));
	let after: FlashcardsStateView;
	try { after = (await call(FLASHCARDS, "create-deck", { name })) as FlashcardsStateView; }
	catch (error) { flashcardsFailure(error); }
	const deck = after.decks?.find((d) => !known.has(d.id) && d.name === name);
	if (!deck) throw new ShareError(500, "The deck could not be made.");
	const requestId = () => `share-${randomBytes(12).toString("hex")}`;
	for (const card of pkg.deck.cards) {
		const [first, ...rest] = card.cues;
		const created = await call(FLASHCARDS, "create-card", { requestId: requestId(), deckId: deck.id, name: card.name, question: first!.question, answer: first!.answer }) as { propositionId: string };
		for (const cue of rest) await call(FLASHCARDS, "create-cue", { requestId: requestId(), propositionId: created.propositionId, question: cue.question, answer: cue.answer });
	}
	return { kind: "deck", deckId: deck.id, deckName: name, cards: pkg.deck.cards.length };
}

function failure(error: unknown): Response {
	if (error instanceof ShareError) return json({ error: error.message, ...(error.code ? { code: error.code } : {}) }, error.status);
	if (isPluginHostError(error)) return json({ error: error.message }, error.status >= 400 && error.status < 600 ? error.status : 500);
	console.error("[share]", error);
	return json({ error: "Something went wrong. Try again." }, 500);
}

/** GET /api/share: your links (with whether each still works) and what you
 *  can share. Decks are listed when the Flashcards plugin is on. */
export async function handleShareList(options: ShareOptions = {}): Promise<Response> {
	try {
		const dataRoot = options.dataRoot ?? PATHS.data;
		const dir = shareDir(options.env ?? process.env, dataRoot);
		const links = readShareLinks(dataRoot).map((l) => ({ ...l, live: readSharedPackage(l.code, dir) !== null }));
		const courses = listCourses(dataRoot).map((c) => ({ id: c.id, title: c.title, status: c.status, lessons: c.lessonsTotal, shareable: c.lessonsTotal > 0 }));
		let decks: Array<{ id: string; name: string; cards: number }> | null = null;
		try {
			const state = await flashcardsState(options.call ?? defaultCall);
			const live = new Set((state.propositions ?? []).filter((p) => !p.archived && (p.cues ?? []).some((c) => !c.deleted)).map((p) => p.id));
			decks = (state.decks ?? []).map((d) => ({ id: d.id, name: d.name, cards: (d.propositionIds ?? []).filter((id) => live.has(id)).length }));
		} catch { decks = null; }
		return json({ links: links.reverse(), courses, decks });
	} catch (error) {
		return failure(error);
	}
}

/** GET /api/share/<code>: the shared package for the preview page. */
export async function handleShareGet(code: string, options: ShareOptions = {}): Promise<Response> {
	const dataRoot = options.dataRoot ?? PATHS.data;
	const pkg = readSharedPackage(code, shareDir(options.env ?? process.env, dataRoot));
	if (!pkg) return json({ error: "This share link doesn't work. It may have been stopped." }, 404);
	return json({ package: pkg, summary: summarizeShare(pkg), mine: readShareLinks(dataRoot).some((l) => l.code === code) });
}

export async function handleShareAction(request: Request, options: ShareOptions = {}): Promise<Response> {
	const text = await request.text().catch(() => "");
	if (Buffer.byteLength(text) > SHARE_LIMITS.bytes + 1000) return json({ error: "That share file is too big." }, 413);
	let body: Record<string, unknown> | null = null;
	try { body = JSON.parse(text) as Record<string, unknown>; } catch { body = null; }
	if (!body || typeof body !== "object") return json({ error: "Invalid request." }, 400);
	try {
		switch (body.action) {
			case "preview": {
				const { pkg } = await packageFor(body.kind, body.id, options);
				return json({ package: pkg, summary: summarizeShare(pkg) });
			}
			case "create": {
				const { record, summary } = await createLink(body.kind, body.id, options);
				return json({ link: record, summary, url: `/shared/${record.code}` }, 201);
			}
			case "stop":
				stopLink(body.code, options);
				return json({ ok: true });
			case "import": {
				let pkg: SharePackage | null;
				if (typeof body.code === "string") {
					pkg = readSharedPackage(body.code, shareDir(options.env ?? process.env, options.dataRoot ?? PATHS.data));
					if (!pkg) return json({ error: "This share link doesn't work. It may have been stopped." }, 404);
				} else {
					const checked = checkSharePackage(body.package);
					if (!checked.ok) return json({ error: checked.error }, 400);
					pkg = checked.pkg;
				}
				return json({ imported: await importSharePackage(pkg, options) }, 201);
			}
			default:
				return json({ error: "action must be preview, create, stop or import" }, 400);
		}
	} catch (error) {
		return failure(error);
	}
}
