/**
 * SHARING (docs/sharing.md): a course plan or a card deck, packed so a
 * friend can copy it into their own account.
 *
 * A share package carries ONLY what the sharer chose to share: a course's
 * plan (titles, goals, kinds, times, prerequisites, exercise notes and
 * resource links) or a deck's name and card text. Never chats, progress,
 * recaps, gaps, background, pace, review history, saved file paths or keys.
 * Packages are built from an allow-list of fields, never by deleting
 * fields from a record, so a new private field can't leak by accident.
 *
 * Pure: browser-safe (the share preview uses the same builders).
 */
import {
	COURSE_LESSON_KINDS,
	COURSE_LIMITS,
	coursePlanProblems,
	type Course,
	type CourseLessonKind,
	type CoursePlanInput,
	type CourseResourceType,
} from "./course.ts";

export const SHARE_FORMAT = "learnharness-share";
export const SHARE_VERSION = 1;

export const SHARE_LIMITS = Object.freeze({
	/** Whole package, as JSON. */
	bytes: 2_000_000,
	cards: 2000,
	cuesPerCard: 20,
	cardText: 8000,
	name: 200,
	from: 80,
});

export interface SharedLesson {
	id: string;
	title: string;
	goal: string;
	kind: CourseLessonKind;
	prereqs: string[];
	estMinutes: number;
	exercises?: string;
	resources: Array<{ type: CourseResourceType; title: string; url: string; why?: string }>;
}

export interface SharedCourse {
	title: string;
	summary: string;
	/** The course's goal, as shown on its page. */
	goal: string;
	modules: Array<{ id: string; title: string; goal: string; lessons: SharedLesson[] }>;
}

/** One card: a name and its questions (a card can have several). */
export interface SharedCard {
	name: string;
	cues: Array<{ question: string; answer: string }>;
}

export interface SharedDeck {
	name: string;
	cards: SharedCard[];
}

interface PackageBase {
	format: typeof SHARE_FORMAT;
	version: typeof SHARE_VERSION;
	createdAt: string;
	/** The sharer's account name, when the server knows it. */
	from?: string;
}

export type SharePackage =
	| (PackageBase & { kind: "course"; course: SharedCourse })
	| (PackageBase & { kind: "deck"; deck: SharedDeck });

export type ShareKind = SharePackage["kind"];

/** What a package holds, for lists and previews. */
export interface ShareSummary {
	kind: ShareKind;
	title: string;
	from?: string;
	createdAt: string;
	/** Course: modules and lessons; deck: cards and questions. */
	counts: { modules?: number; lessons?: number; minutes?: number; cards?: number; questions?: number };
}

const clip = (value: string, max: number) => value.trim().slice(0, max);

const SHARE_ID_RE = /^[a-z0-9][a-z0-9-]*$/;

/** Ids the plan checks accept (lowercase letters, digits, dashes, at most
 *  40). Plans the app writes already qualify; records made or edited by hand
 *  may not, so sharing maps any other id to a valid, unique one. */
function idMapper(): (id: string, key?: string) => string {
	const map = new Map<string, string>(), taken = new Set<string>();
	return (id: string, key: string = id) => {
		const known = map.get(key);
		if (known) return known;
		let base = SHARE_ID_RE.test(id) && id.length <= COURSE_LIMITS.idLength ? id
			: id.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^[^a-z0-9]+/, "").replace(/-+$/, "").slice(0, COURSE_LIMITS.idLength - 4) || "item";
		if (!SHARE_ID_RE.test(base)) base = "item";
		let next = base;
		for (let n = 2; taken.has(next); n++) next = `${base.slice(0, COURSE_LIMITS.idLength - String(n).length - 1)}-${n}`;
		map.set(key, next); taken.add(next);
		return next;
	};
}

/** A course's plan as a share package. Progress and personal intake fields
 *  stay behind. */
export function courseSharePackage(course: Course, from?: string, now: Date = new Date()): SharePackage | null {
	if (!course.plan || course.plan.modules.length === 0) return null;
	// Lesson ids first, so prerequisites map the same way; module ids share the namespace.
	const mapId = idMapper();
	const kept = course.plan.modules.map((m) => m.lessons.filter((l) => l.status !== "skipped" && !l.id.startsWith("fix-")));
	for (const lessons of kept) for (const l of lessons) mapId(l.id);
	const lessonIds = new Set(kept.flat().map((l) => l.id));
	return {
		format: SHARE_FORMAT,
		version: SHARE_VERSION,
		kind: "course",
		createdAt: now.toISOString(),
		...(from?.trim() ? { from: clip(from, SHARE_LIMITS.from) } : {}),
		course: {
			title: course.title,
			summary: course.plan.summary,
			goal: course.intake?.goal || course.subject,
			modules: course.plan.modules.map((m, mi) => ({
				id: mapId(m.id, `\u0000module:${m.id}`),
				title: m.title,
				goal: m.goal,
				// Skipped lessons were dropped from the sharer's path; fix
				// lessons are about the sharer's own misses.
				lessons: kept[mi]!
					.map((l) => ({
						id: mapId(l.id),
						title: l.title,
						goal: l.goal,
						kind: l.kind,
						prereqs: l.prereqs.filter((p) => lessonIds.has(p)).map((p) => mapId(p)),
						estMinutes: l.estMinutes,
						...(l.exercises ? { exercises: l.exercises } : {}),
						resources: l.resources.map((r) => ({ type: r.type, title: r.title, url: r.url, ...(r.why ? { why: r.why } : {}) })),
					})),
			})).filter((m) => m.lessons.length > 0),
		},
	};
}

/** The shared course as planner input for the friend's new course. Removed
 *  lessons' prerequisites are dropped so the plan still checks. */
export function sharedCourseInput(shared: SharedCourse): CoursePlanInput {
	const ids = new Set(shared.modules.flatMap((m) => m.lessons.map((l) => l.id)));
	return {
		title: shared.title,
		summary: shared.summary,
		intake: { goal: shared.goal, background: "Copied from a shared course. Talk to the planner to fit it to you." },
		modules: shared.modules.map((m) => ({
			id: m.id,
			title: m.title,
			goal: m.goal,
			lessons: m.lessons.map((l) => ({ ...l, prereqs: l.prereqs.filter((p) => ids.has(p)) })),
		})),
	};
}

/** Raw Flashcards plugin state, as far as sharing reads it. */
export interface FlashcardsStateView {
	decks?: Array<{ id: string; name: string; propositionIds?: string[] }>;
	propositions?: Array<{ id: string; name?: string; statement?: string; archived?: boolean; cues?: Array<{ question?: string; answer?: string; deleted?: boolean }> }>;
}

/** A deck's cards as a share package: card names and question/answer text
 *  only. Review history and schedules stay behind. */
export function deckSharePackage(state: FlashcardsStateView, deckId: string, from?: string, now: Date = new Date()): SharePackage | null {
	const deck = state.decks?.find((d) => d.id === deckId);
	if (!deck) return null;
	const byId = new Map((state.propositions ?? []).map((p) => [p.id, p]));
	const cards: SharedCard[] = [];
	for (const id of deck.propositionIds ?? []) {
		const p = byId.get(id);
		if (!p || p.archived) continue;
		const cues = (p.cues ?? [])
			.filter((c) => !c.deleted && typeof c.question === "string" && c.question.trim() && typeof c.answer === "string" && c.answer.trim())
			.slice(0, SHARE_LIMITS.cuesPerCard)
			.map((c) => ({ question: c.question!, answer: c.answer! }));
		if (cues.length === 0) continue;
		const name = (p.name || p.statement || cues[0]!.question).trim().slice(0, SHARE_LIMITS.name) || "Card";
		cards.push({ name, cues });
		if (cards.length >= SHARE_LIMITS.cards) break;
	}
	return {
		format: SHARE_FORMAT,
		version: SHARE_VERSION,
		kind: "deck",
		createdAt: now.toISOString(),
		...(from?.trim() ? { from: clip(from, SHARE_LIMITS.from) } : {}),
		deck: { name: deck.name, cards },
	};
}

export function summarizeShare(pkg: SharePackage): ShareSummary {
	const base = { kind: pkg.kind, createdAt: pkg.createdAt, ...(pkg.from ? { from: pkg.from } : {}) };
	if (pkg.kind === "course") {
		const lessons = pkg.course.modules.flatMap((m) => m.lessons);
		return { ...base, title: pkg.course.title, counts: { modules: pkg.course.modules.length, lessons: lessons.length, minutes: lessons.reduce((n, l) => n + l.estMinutes, 0) } };
	}
	return { ...base, title: pkg.deck.name, counts: { cards: pkg.deck.cards.length, questions: pkg.deck.cards.reduce((n, c) => n + c.cues.length, 0) } };
}

type Checked = { ok: true; pkg: SharePackage } | { ok: false; error: string };

const str = (v: unknown, max: number, required = true): v is string =>
	typeof v === "string" && v.length <= max && (!required || v.trim().length > 0);

/**
 * Read an untrusted package (an uploaded file, or a file another account
 * wrote into the share folder) and rebuild it from known fields only.
 * Unknown fields are dropped; anything malformed is refused whole.
 */
export function checkSharePackage(raw: unknown): Checked {
	const bad = (error: string): Checked => ({ ok: false, error });
	const value = raw as Record<string, unknown> | null;
	if (!value || typeof value !== "object" || Array.isArray(value)) return bad("This isn't a LearnHarness share file.");
	if (value.format !== SHARE_FORMAT) return bad("This isn't a LearnHarness share file.");
	if (value.version !== SHARE_VERSION) return bad("This share file comes from a newer version of LearnHarness. Update the app and try again.");
	const createdAt = typeof value.createdAt === "string" && !Number.isNaN(Date.parse(value.createdAt)) ? new Date(value.createdAt).toISOString() : new Date(0).toISOString();
	const from = str(value.from, 500) ? clip(value.from, SHARE_LIMITS.from) : undefined;
	const base = { format: SHARE_FORMAT, version: SHARE_VERSION, createdAt, ...(from ? { from } : {}) } as const;

	if (value.kind === "course") {
		const c = value.course as Record<string, unknown> | null;
		if (!c || typeof c !== "object") return bad("The shared course is missing.");
		if (!str(c.title, COURSE_LIMITS.text) || !str(c.summary, COURSE_LIMITS.text) || !str(c.goal, COURSE_LIMITS.text)) return bad("The shared course needs a title, summary and goal.");
		if (!Array.isArray(c.modules)) return bad("The shared course has no modules.");
		const modules: SharedCourse["modules"] = [];
		for (const m of c.modules as Array<Record<string, unknown>>) {
			if (!m || typeof m !== "object" || !Array.isArray(m.lessons)) return bad("A module of the shared course is malformed.");
			const lessons: SharedLesson[] = [];
			for (const l of m.lessons as Array<Record<string, unknown>>) {
				if (!l || typeof l !== "object") return bad("A lesson of the shared course is malformed.");
				const resources = Array.isArray(l.resources) ? (l.resources as Array<Record<string, unknown>>) : [];
				lessons.push({
					id: String(l.id ?? ""),
					title: String(l.title ?? ""),
					goal: String(l.goal ?? ""),
					kind: (COURSE_LESSON_KINDS as readonly unknown[]).includes(l.kind) ? l.kind as CourseLessonKind : "teach",
					prereqs: Array.isArray(l.prereqs) ? l.prereqs.filter((p): p is string => typeof p === "string") : [],
					estMinutes: typeof l.estMinutes === "number" ? l.estMinutes : NaN,
					...(typeof l.exercises === "string" && l.exercises.trim() ? { exercises: l.exercises } : {}),
					resources: resources.map((r) => ({
						type: (["paper", "video", "link"] as const).find((t) => t === r?.type) ?? "link",
						title: String(r?.title ?? ""),
						url: String(r?.url ?? ""),
						...(typeof r?.why === "string" && r.why.trim() ? { why: r.why } : {}),
					})),
				});
			}
			modules.push({ id: String(m.id ?? ""), title: String(m.title ?? ""), goal: String(m.goal ?? ""), lessons });
		}
		const course: SharedCourse = { title: c.title, summary: c.summary, goal: c.goal, modules };
		const problems = coursePlanProblems(sharedCourseInput(course));
		if (problems.length) return bad(`The shared course doesn't check out: ${problems[0]}`);
		return { ok: true, pkg: { ...base, kind: "course", course } };
	}

	if (value.kind === "deck") {
		const d = value.deck as Record<string, unknown> | null;
		if (!d || typeof d !== "object" || !str(d.name, SHARE_LIMITS.name)) return bad("The shared deck needs a name.");
		if (!Array.isArray(d.cards)) return bad("The shared deck has no cards.");
		if (d.cards.length > SHARE_LIMITS.cards) return bad(`A shared deck can hold at most ${SHARE_LIMITS.cards} cards.`);
		const cards: SharedCard[] = [];
		for (const card of d.cards as Array<Record<string, unknown>>) {
			if (!card || typeof card !== "object" || !str(card.name, SHARE_LIMITS.name) || !Array.isArray(card.cues)) return bad("A card of the shared deck is malformed.");
			const cues = card.cues as Array<Record<string, unknown>>;
			if (cues.length === 0 || cues.length > SHARE_LIMITS.cuesPerCard) return bad("A card of the shared deck is malformed.");
			for (const q of cues) {
				if (!q || !str(q.question, SHARE_LIMITS.cardText) || !str(q.answer, SHARE_LIMITS.cardText)) return bad("A card of the shared deck is malformed.");
			}
			cards.push({ name: card.name.trim(), cues: cues.map((q) => ({ question: String(q.question), answer: String(q.answer) })) });
		}
		if (cards.length === 0) return bad("The shared deck has no cards.");
		return { ok: true, pkg: { ...base, kind: "deck", deck: { name: d.name.trim(), cards } } };
	}

	return bad("This share file holds something this version can't open.");
}
