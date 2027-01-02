/**
 * EXAM MODE (docs/exams.md): a timed test from a course, one of its modules,
 * or a paper, marked with an explanation of the learner's weak spots.
 *
 *   GET  /api/exams              → { exams, weakSpots, sources }
 *   POST /api/exams              { source, questionCount, minutes } → { exam }
 *        The tutor model writes the questions in the background; the page
 *        follows "exams-changed" (status generating → ready).
 *   GET  /api/exams/<id>         → { exam } (answers hidden until graded)
 *   POST /api/exams/<id>         { action: start | answer | submit | retry | cards | resolve-spot | delete }
 *
 * The clock is the server's: an answer after the deadline (plus a short
 * grace) is refused, and an exam past its deadline is handed in the next
 * time anyone reads it. Multiple choice is marked here; written answers and
 * the weak spots come from one call to the tutor model.
 *
 * The study plan reads weak spots through listWeakSpots().
 */
import path from "node:path";
import { PATHS } from "../../config.ts";
import {
	courseLessons,
	type Course,
	type CourseLesson,
} from "../core/contracts/course.ts";
import {
	DEFAULT_EXAM_MINUTES,
	DEFAULT_EXAM_QUESTIONS,
	EXAM_GRACE_MS,
	EXAM_MINUTES,
	EXAM_QUESTION_COUNTS,
	MAX_SHORT_ANSWER,
	examForLearner,
	examScore,
	gradeChoice,
	isExamId,
	parseExamGrading,
	parseExamQuestions,
	summarizeExam,
	type Exam,
	type ExamQuestion,
	type ExamSource,
	type QuestionGrade,
	type WeakSpot,
} from "../core/contracts/exam.ts";
import { listCourses, readCourse } from "../store/courses.ts";
import { deleteExam, listExamRecords, newExamId, newWeakSpotId, readExam, readWeakSpots, writeExam, writeWeakSpots } from "../store/exams.ts";
import { isServablePaper } from "../store/papers.ts";
import { cloudMode } from "./cloud-auth.ts";
import { isPluginHostError } from "./plugin-host.ts";

/** One call to the tutor model: system prompt + user prompt → text. */
export type ExamModel = (system: string, prompt: string) => Promise<{ text: string; cost: number }>;
export type ExamPluginCall = (pluginId: string, operation: string, input?: unknown) => Promise<unknown>;

export interface ExamOptions {
	dataRoot?: string;
	uploadsRoot?: string;
	env?: NodeJS.ProcessEnv;
	/** Tests: the model. */
	model?: ExamModel;
	/** Tests: the plugin host's call (flashcards). */
	call?: ExamPluginCall;
	/** Tests: a paper's text pages. */
	paperPages?: (pdfPath: string) => Promise<string[] | null>;
	/** Tests: the papers offered as sources. */
	papers?: () => Array<{ path: string; name: string }>;
	now?: () => number;
}

const FLASHCARDS = "flashcards";
const MAX_MATERIAL = 80_000;
/** A writing or marking run older than this with nothing running was cut off (restart). */
const STALE_MS = 10 * 60 * 1000;

const noStore = { "Cache-Control": "no-store" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: noStore });
const nowOf = (o: ExamOptions) => (o.now ?? Date.now)();
const root = (o: ExamOptions) => o.dataRoot ?? PATHS.data;

// ─── Work in the background (writing, marking) ──────────────────────────────

const running = new Map<string, Promise<void>>();
/** Tests: wait for an exam's background work. */
export function examWork(id: string): Promise<void> {
	return running.get(id) ?? Promise.resolve();
}
function runInBackground(id: string, job: () => Promise<void>): void {
	if (running.has(id)) return;
	const p = job().catch(() => {}).finally(() => running.delete(id));
	running.set(id, p);
}

async function defaultModel(system: string, prompt: string): Promise<{ text: string; cost: number }> {
	const [{ resolveRoleSpec }, { stores }, { providerKeyPresent }, { refreshConnectionCatalog }, { isSubscriptionProvider }, { piEngineForSpec }, { runSubagent }] = await Promise.all([
		import("../core/settings-resolution.ts"), import("./stores.ts"), import("./keys.ts"), import("./model-catalog.ts"),
		import("../agent/subscription-connections.ts"), import("../agent/models.ts"), import("../agent/subagents/pi-run.ts"),
	]);
	const spec = resolveRoleSpec("teacher", stores.settingsStore.readSettings());
	if (!spec) throw new Error("Choose a tutor model in Settings → Models first.");
	if (isSubscriptionProvider(spec.provider)) await refreshConnectionCatalog(spec.provider);
	if (!providerKeyPresent(spec.provider)) throw new Error("The tutor model isn't connected. Check Settings → Providers.");
	const engine = piEngineForSpec(spec, false);
	let cost = 0;
	const { text } = await runSubagent([], {
		engine, systemPrompt: system, prompt, maxTurns: 1, bypassWorkerRequestAdmission: true,
		abortSignal: AbortSignal.timeout(5 * 60 * 1000),
		onUsage: (u) => { cost += u.cost?.total ?? 0; },
	});
	return { text, cost };
}

async function defaultPaperPages(pdfPath: string): Promise<string[] | null> {
	const { ensurePaperText } = await import("./paper-text.ts");
	return (await ensurePaperText(pdfPath))?.pages ?? null;
}

async function defaultPapers(): Promise<Array<{ path: string; name: string }>> {
	const { listPapers } = await import("./papers.ts");
	return listPapers().map((p) => ({ path: p.path, name: p.name }));
}

async function defaultCall(pluginId: string, operation: string, input?: unknown): Promise<unknown> {
	const { getPluginHost } = await import("./plugins.ts");
	return (await getPluginHost()).call(pluginId, operation, input);
}

// ─── Source material ────────────────────────────────────────────────────────

interface Material { text: string; lessonIds: string[] }

/** The lessons an exam on this course (or module) covers: those done or
 *  started, or every teaching lesson when none are yet. */
export function examLessons(course: Course, moduleId?: string): CourseLesson[] {
	const modules = course.plan?.modules.filter((m) => !moduleId || m.id === moduleId) ?? [];
	const all = modules.flatMap((m) => m.lessons).filter((l) => l.status !== "skipped");
	const teaching = all.filter((l) => l.kind !== "checkpoint" && l.kind !== "capstone");
	const pool = teaching.length ? teaching : all;
	const studied = pool.filter((l) => l.status === "done" || l.status === "in_progress");
	return studied.length ? studied : pool;
}

function courseMaterial(course: Course, moduleId?: string): Material | string {
	const lessons = examLessons(course, moduleId);
	if (!lessons.length) return "This course has no lessons to test yet.";
	const moduleOf = new Map(course.plan!.modules.flatMap((m) => m.lessons.map((l) => [l.id, m.title] as const)));
	const lines = [
		`Course: ${course.title}`,
		`The learner's goal: ${course.intake?.goal ?? course.subject}`,
		...(course.intake?.background ? [`Background: ${course.intake.background}`] : []),
		"", "Lessons to test:",
	];
	for (const l of lessons) {
		lines.push("", `### lessonId: ${l.id}`, `Title: ${l.title} (module: ${moduleOf.get(l.id) ?? "?"}; ${l.status === "done" ? "finished" : l.status === "in_progress" ? "started" : "not started"})`, `Goal: ${l.goal}`);
		if (l.exercises) lines.push(`Practice it needs: ${l.exercises}`);
		if (l.recap) lines.push(`Recap of what was taught: ${l.recap}`);
		if (l.gaps) lines.push(`Noted as shaky: ${l.gaps}`);
		if (l.resources.length) lines.push(`Material: ${l.resources.map((r) => r.title).join("; ")}`);
	}
	return { text: lines.join("\n").slice(0, MAX_MATERIAL), lessonIds: lessons.map((l) => l.id) };
}

async function paperMaterial(pdfPath: string, o: ExamOptions): Promise<Material | string> {
	const pages = await (o.paperPages ?? defaultPaperPages)(pdfPath);
	const body = (pages ?? []).map((p, i) => (p.trim() ? `[page ${i + 1}]\n${p.trim()}` : "")).filter(Boolean).join("\n\n");
	if (!body.trim()) return "Couldn't read any text in this paper.";
	return { text: `Paper: ${path.basename(pdfPath)}\n\n${body}`.slice(0, MAX_MATERIAL), lessonIds: [] };
}

async function materialFor(source: ExamSource, o: ExamOptions): Promise<Material | string> {
	if (source.kind === "course") {
		const course = readCourse(source.courseId, root(o));
		return course ? courseMaterial(course, source.moduleId) : "The course no longer exists.";
	}
	return paperMaterial(source.path, o);
}

// ─── Prompts ────────────────────────────────────────────────────────────────

const WRITER_SYSTEM = `You write exams for a learner who is studying on their own. You receive study material and write one timed exam from it.
Reply with ONLY a JSON object, no prose, in this shape:
{"questions": [
  {"kind": "choice", "prompt": "...", "options": ["...", "...", "...", "..."], "correct": 0, "explanation": "...", "topic": "...", "lessonId": "..."},
  {"kind": "short", "prompt": "...", "modelAnswer": "...", "explanation": "...", "topic": "...", "lessonId": "..."}
]}
Rules:
- About 60% "choice" (four options, exactly one right, "correct" is its 0-based index; vary its position) and 40% "short" (answerable in two to five sentences, or a short derivation).
- Test understanding, not recall of wording: why something works, what happens if it changes, how to apply it, common misconceptions. Mix easy, medium and hard.
- Spread the questions across the material. "topic" names the idea tested in two to five words.
- "lessonId": for course material, the lessonId the question comes from, exactly as given. Leave it out for a paper.
- "explanation": two or three sentences on why the right answer is right (and, for choice, why the tempting wrong ones are wrong).
- Math in LaTeX with $...$ delimiters. Plain text otherwise, no Markdown headings.`;

function writerPrompt(exam: Exam, material: string): string {
	return `Write an exam of exactly ${exam.questionCount} questions for ${exam.minutes} minutes on "${exam.source.title}".\n\nStudy material:\n\n${material}`;
}

const MARKER_SYSTEM = `You mark a learner's exam and explain their weak spots, like a fair, encouraging teacher.
Reply with ONLY a JSON object, no prose, in this shape:
{"grades": [{"questionId": "q2", "score": 0.5, "feedback": "..."}],
 "weakSpots": [{"title": "...", "detail": "...", "questionIds": ["q2", "q5"]}],
 "resolved": ["spot_..."],
 "summary": "..."}
Rules:
- "grades": one entry for EVERY written ("short") question, none for choice questions. "score" is 0, 0.25, 0.5, 0.75 or 1 against the model answer; give part marks for a partly right idea. Empty answers get 0. "feedback" is one or two sentences to the learner ("you") on what was right and what was missing.
- "weakSpots": at most 5, the underlying ideas the learner is missing, judged from ALL the questions they lost marks on (choice too). Group related misses. "title" is a short name of the idea; "detail" says in one or two sentences what they seem to misunderstand and what to review. No weak spots if they did well everywhere.
- "resolved": ids from the earlier weak spots list that this exam shows they now understand (they got the related questions right). Leave it empty when unsure.
- "summary": two or three sentences to the learner on how it went and what to do next.`;

function markerPrompt(exam: Exam, choiceGrades: QuestionGrade[], earlier: WeakSpot[]): string {
	const choiceBy = new Map(choiceGrades.map((g) => [g.questionId, g]));
	const lines = [`Exam on "${exam.source.title}" (${exam.questions.length} questions).`, ""];
	for (const q of exam.questions) {
		const a = exam.answers[q.id];
		lines.push(`## ${q.id} (${q.kind}, topic: ${q.topic})`, `Question: ${q.prompt}`);
		if (q.kind === "choice") {
			lines.push(`Options: ${q.options.map((o, i) => `${i + 1}. ${o}`).join(" | ")}`, `Right answer: ${q.options[q.correct]}`,
				`Learner picked: ${typeof a?.choice === "number" ? q.options[a.choice] ?? "?" : "(no answer)"} → ${choiceBy.get(q.id)?.score === 1 ? "right" : "wrong"}`);
		} else {
			lines.push(`Model answer: ${q.modelAnswer}`, `Learner's answer: ${a?.text?.trim() || "(no answer)"}`);
		}
		lines.push("");
	}
	if (earlier.length) {
		lines.push("Earlier weak spots on this subject that are still open:");
		for (const s of earlier) lines.push(`- ${s.id}: ${s.title}: ${s.detail}`);
	}
	return lines.join("\n");
}

// ─── Lifecycle ──────────────────────────────────────────────────────────────

const sameSubject = (s: WeakSpot, source: ExamSource) =>
	source.kind === "course" ? s.courseId === source.courseId : s.paperPath === source.path;

async function writeQuestions(id: string, o: ExamOptions): Promise<void> {
	const exam = readExam(id, root(o));
	if (!exam) return;
	const fail = (error: string) => { const e = readExam(id, root(o)); if (e) writeExam({ ...e, status: "failed", error }, root(o)); };
	try {
		const material = await materialFor(exam.source, o);
		if (typeof material === "string") return fail(material);
		const { text, cost } = await (o.model ?? defaultModel)(WRITER_SYSTEM, writerPrompt(exam, material.text));
		const questions = parseExamQuestions(text, material.lessonIds).slice(0, exam.questionCount)
			.map((q, i) => ({ ...q, id: `q${i + 1}` }));
		const latest = readExam(id, root(o));
		if (!latest || latest.status !== "generating") return;
		if (questions.length < Math.min(3, exam.questionCount)) {
			writeExam({ ...latest, status: "failed", error: "The tutor didn't write usable questions. Try again.", cost: (latest.cost ?? 0) + cost }, root(o));
			return;
		}
		writeExam({ ...latest, status: "ready", questions, questionCount: questions.length, error: undefined, cost: (latest.cost ?? 0) + cost }, root(o));
	} catch (error) {
		fail(error instanceof Error && error.message ? `Couldn't write the exam: ${error.message}` : "Couldn't write the exam. Try again.");
	}
}

async function mark(id: string, o: ExamOptions): Promise<void> {
	const exam = readExam(id, root(o));
	if (!exam || exam.status !== "grading") return;
	const choiceGrades = exam.questions.filter((q) => q.kind === "choice").map((q) => gradeChoice(q, exam.answers[q.id]));
	const earlier = readWeakSpots(root(o)).filter((s) => !s.resolvedAt && s.examId !== exam.id && sameSubject(s, exam.source));
	try {
		const { text, cost } = await (o.model ?? defaultModel)(MARKER_SYSTEM, markerPrompt(exam, choiceGrades, earlier));
		const parsed = parseExamGrading(text, exam.questions, earlier.map((s) => s.id));
		if (!parsed) throw new Error("The marking couldn't be read.");
		const shortIds = new Set(exam.questions.filter((q) => q.kind === "short").map((q) => q.id));
		const shortGrades = exam.questions.filter((q) => q.kind === "short").map((q) => {
			const g = parsed.grades.find((x) => x.questionId === q.id);
			const blank = !exam.answers[q.id]?.text?.trim();
			return blank ? { questionId: q.id, score: 0, feedback: "Not answered." } : g ?? { questionId: q.id, score: 0, feedback: "Not marked." };
		});
		const grades = exam.questions.map((q) => (shortIds.has(q.id) ? shortGrades : choiceGrades).find((g) => g.questionId === q.id)!);
		const at = new Date(nowOf(o)).toISOString();
		const byId = new Map(exam.questions.map((q) => [q.id, q]));
		const found: WeakSpot[] = parsed.weakSpots.map((w) => {
			const lessonIds = [...new Set(w.questionIds.map((qid) => byId.get(qid)?.lessonId).filter((l): l is string => !!l))];
			return {
				id: newWeakSpotId(), title: w.title, detail: w.detail, examId: exam.id, foundAt: at,
				...(exam.source.kind === "course" ? { courseId: exam.source.courseId } : { paperPath: exam.source.path }),
				...(lessonIds.length ? { lessonIds } : {}),
			};
		});
		const resolved = new Set(parsed.resolved);
		const spots = readWeakSpots(root(o))
			.filter((s) => s.examId !== exam.id)
			.map((s) => (resolved.has(s.id) && !s.resolvedAt ? { ...s, resolvedAt: at } : s));
		writeWeakSpots([...found, ...spots], root(o));
		const latest = readExam(id, root(o)) ?? exam;
		writeExam({
			...latest, status: "graded", error: undefined, cost: (latest.cost ?? 0) + cost,
			result: { score: examScore(exam.questions, grades), grades, summary: parsed.summary, weakSpotIds: found.map((s) => s.id), gradedAt: at },
		}, root(o));
	} catch (error) {
		const latest = readExam(id, root(o));
		if (latest) writeExam({ ...latest, status: "failed", error: error instanceof Error && error.message ? `Couldn't mark the exam: ${error.message}` : "Couldn't mark the exam. Try again." }, root(o));
	}
}

function handIn(exam: Exam, o: ExamOptions, timedOut: boolean): Exam {
	const saved = writeExam({ ...exam, status: "grading", submittedAt: new Date(nowOf(o)).toISOString(), ...(timedOut ? { timedOut: true } : {}) }, root(o));
	runInBackground(exam.id, () => mark(exam.id, o));
	return saved;
}

/** The exam as it stands now: handed in if its time ran out, failed if its
 *  background work was cut off by a restart. */
function current(id: string, o: ExamOptions): Exam | null {
	return examNow(id, o);
}

/** The exam as it stands now (see above). Study groups read scores through it. */
export function examNow(id: string, o: ExamOptions = {}): Exam | null {
	const exam = readExam(id, root(o));
	if (!exam) return null;
	const now = nowOf(o);
	if (exam.status === "in_progress" && exam.deadline && now > Date.parse(exam.deadline) + EXAM_GRACE_MS) return handIn(exam, o, true);
	if ((exam.status === "generating" || exam.status === "grading") && !running.has(id) && now - Date.parse(exam.updatedAt) > STALE_MS) {
		return writeExam({ ...exam, status: "failed", error: "This was interrupted. Try again." }, root(o));
	}
	return exam;
}

// ─── Reads for others ───────────────────────────────────────────────────────

/** Every weak spot exams found, newest first (open ones have no resolvedAt). */
export function listWeakSpots(dataRoot?: string): WeakSpot[] {
	return readWeakSpots(dataRoot);
}

// ─── HTTP ───────────────────────────────────────────────────────────────────

function parseSource(raw: unknown, o: ExamOptions): ExamSource | string {
	const s = raw as Record<string, unknown> | null;
	if (!s || typeof s !== "object") return "Choose what the exam is on.";
	if (s.kind === "course" && typeof s.courseId === "string") {
		const course = readCourse(s.courseId, root(o));
		if (!course?.plan) return "That course has no plan yet.";
		if (s.moduleId !== undefined) {
			const m = course.plan.modules.find((x) => x.id === s.moduleId);
			if (!m) return "No such module.";
			return { kind: "course", courseId: course.id, moduleId: m.id, title: `${course.title}: ${m.title}` };
		}
		return { kind: "course", courseId: course.id, title: course.title };
	}
	if (s.kind === "paper") {
		if (!cloudMode(o.env ?? process.env)) return "Papers work on a cloud server.";
		if (!isServablePaper(s.path, o.uploadsRoot ?? PATHS.uploads)) return "No such paper.";
		return { kind: "paper", path: s.path, title: path.basename(s.path).replace(/\.pdf$/i, "") };
	}
	return "Choose what the exam is on.";
}

export async function handleExamList(_request: Request, o: ExamOptions = {}): Promise<Response> {
	const exams = listExamRecords(root(o)).map((e) => current(e.id, o) ?? e);
	const courses = listCourses(root(o)).map((c) => readCourse(c.id, root(o))).filter((c): c is Course => !!c?.plan && courseLessons(c.plan).length > 0)
		.map((c) => ({ id: c.id, title: c.title, modules: c.plan!.modules.map((m) => ({ id: m.id, title: m.title })) }));
	let papers: Array<{ path: string; name: string }> = [];
	if (cloudMode(o.env ?? process.env)) { try { papers = await (o.papers ?? defaultPapers)(); } catch { papers = []; } }
	return json({ exams: exams.map(summarizeExam), weakSpots: readWeakSpots(root(o)), sources: { courses, papers } });
}

export async function handleExamCreate(request: Request, o: ExamOptions = {}): Promise<Response> {
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (!body) return json({ error: "Bad request." }, 400);
	const source = parseSource(body.source, o);
	if (typeof source === "string") return json({ error: source }, 400);
	const questionCount = body.questionCount ?? DEFAULT_EXAM_QUESTIONS, minutes = body.minutes ?? DEFAULT_EXAM_MINUTES;
	if (!(EXAM_QUESTION_COUNTS as readonly unknown[]).includes(questionCount)) return json({ error: `questionCount must be one of ${EXAM_QUESTION_COUNTS.join(", ")}` }, 400);
	if (!(EXAM_MINUTES as readonly unknown[]).includes(minutes)) return json({ error: `minutes must be one of ${EXAM_MINUTES.join(", ")}` }, 400);
	const at = new Date(nowOf(o)).toISOString();
	const exam = writeExam({
		id: newExamId(), createdAt: at, updatedAt: at, source, questionCount: questionCount as number, minutes: minutes as number,
		status: "generating", questions: [], answers: {},
	}, root(o));
	runInBackground(exam.id, () => writeQuestions(exam.id, o));
	return json({ exam: examForLearner(exam) });
}

export async function handleExamGet(id: string, o: ExamOptions = {}): Promise<Response> {
	const exam = isExamId(id) ? current(id, o) : null;
	if (!exam) return json({ error: "Exam not found." }, 404);
	return json({ exam: examForLearner(exam), weakSpots: readWeakSpots(root(o)).filter((s) => exam.result?.weakSpotIds.includes(s.id)) });
}

function cardText(q: ExamQuestion): { question: string; answer: string } {
	if (q.kind === "choice") {
		return { question: `${q.prompt}\n\n${q.options.map((opt, i) => `${String.fromCharCode(65 + i)}. ${opt}`).join("\n")}`, answer: `${String.fromCharCode(65 + q.correct)}. ${q.options[q.correct]}\n\n${q.explanation}`.trim() };
	}
	return { question: q.prompt, answer: `${q.modelAnswer}${q.explanation ? `\n\n${q.explanation}` : ""}` };
}

interface DeckView { id: string; name: string }
const decksOf = (view: unknown): DeckView[] => {
	const decks = (view as { decks?: unknown } | null)?.decks;
	return Array.isArray(decks) ? decks.filter((d): d is DeckView => !!d && typeof d.id === "string" && typeof d.name === "string") : [];
};

/** Missed questions (less than full marks) → cards in the exam's own deck. */
async function missedToCards(exam: Exam, o: ExamOptions): Promise<{ exam: Exam; added: number }> {
	const call = o.call ?? defaultCall;
	const missed = exam.questions.filter((q) => (exam.result?.grades.find((g) => g.questionId === q.id)?.score ?? 0) < 1);
	if (!missed.length) return { exam, added: 0 };
	const name = `Exam: ${exam.source.title}`.slice(0, 200);
	let decks = decksOf(await call(FLASHCARDS, "get-state", {}));
	let deck = decks.find((d) => d.id === exam.deckId) ?? decks.find((d) => d.name === name);
	if (!deck) {
		const known = new Set(decks.map((d) => d.id));
		decks = decksOf(await call(FLASHCARDS, "create-deck", { name }));
		deck = decks.find((d) => !known.has(d.id) && d.name === name);
		if (!deck) throw new Error("The exam's deck could not be made.");
	}
	for (const q of missed) {
		const { question, answer } = cardText(q);
		await call(FLASHCARDS, "create-card", { requestId: `${exam.id}-${q.id}`, deckId: deck.id, name: q.topic.slice(0, 200), question, answer });
	}
	return { exam: writeExam({ ...exam, deckId: deck.id }, root(o)), added: missed.length };
}

export async function handleExamChange(id: string, request: Request, o: ExamOptions = {}): Promise<Response> {
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (!body) return json({ error: "Bad request." }, 400);
	let exam = isExamId(id) ? current(id, o) : null;
	if (!exam) return json({ error: "Exam not found." }, 404);
	const out = (e: Exam, extra: object = {}) => json({ exam: examForLearner(e), ...extra });
	const now = nowOf(o);
	switch (body.action) {
		case "start": {
			if (exam.status === "in_progress") return out(exam);
			if (exam.status !== "ready") return json({ error: "This exam can't be started now." }, 409);
			const started = new Date(now);
			return out(writeExam({ ...exam, status: "in_progress", startedAt: started.toISOString(), deadline: new Date(now + exam.minutes * 60_000).toISOString() }, root(o)));
		}
		case "answer": {
			if (exam.status !== "in_progress") return json({ error: exam.status === "grading" || exam.status === "graded" ? "Time's up: this exam was handed in." : "The exam hasn't started." }, 409);
			const q = exam.questions.find((x) => x.id === body.questionId);
			if (!q) return json({ error: "No such question." }, 400);
			const prev = exam.answers[q.id] ?? {};
			const next = { ...prev };
			if (body.choice !== undefined) {
				if (q.kind !== "choice" || (body.choice !== null && (typeof body.choice !== "number" || !Number.isInteger(body.choice) || body.choice < 0 || body.choice >= q.options.length))) return json({ error: "Bad choice." }, 400);
				if (body.choice === null) delete next.choice; else next.choice = body.choice;
			}
			if (body.text !== undefined) {
				if (q.kind !== "short" || typeof body.text !== "string" || body.text.length > MAX_SHORT_ANSWER) return json({ error: `Answers can be up to ${MAX_SHORT_ANSWER} characters.` }, 400);
				next.text = body.text;
			}
			if (body.flagged !== undefined) next.flagged = body.flagged === true;
			return out(writeExam({ ...exam, answers: { ...exam.answers, [q.id]: next } }, root(o)));
		}
		case "submit":
			if (exam.status === "grading" || exam.status === "graded") return out(exam);
			if (exam.status !== "in_progress") return json({ error: "The exam hasn't started." }, 409);
			return out(handIn(exam, o, false));
		case "retry":
			if (exam.status !== "failed") return json({ error: "Nothing to retry." }, 409);
			if (exam.submittedAt) {
				exam = writeExam({ ...exam, status: "grading", error: undefined }, root(o));
				runInBackground(exam.id, () => mark(id, o));
			} else {
				exam = writeExam({ ...exam, status: "generating", error: undefined, questions: [], answers: {} }, root(o));
				runInBackground(exam.id, () => writeQuestions(id, o));
			}
			return out(exam);
		case "resolve-spot": {
			const spots = readWeakSpots(root(o));
			const spot = spots.find((s) => s.id === body.spotId);
			if (!spot) return json({ error: "No such weak spot." }, 404);
			const reopen = body.reopen === true;
			writeWeakSpots(spots.map((s) => (s.id !== spot.id ? s : reopen ? (({ resolvedAt: _r, ...rest }) => rest)(s) : { ...s, resolvedAt: s.resolvedAt ?? new Date(now).toISOString() })), root(o));
			return out(exam, { weakSpots: readWeakSpots(root(o)).filter((s) => exam!.result?.weakSpotIds.includes(s.id)) });
		}
		case "cards": {
			if (exam.status !== "graded") return json({ error: "Cards can be made once the exam is marked." }, 409);
			try {
				const made = await missedToCards(exam, o);
				return out(made.exam, { added: made.added });
			} catch (error) {
				if (isPluginHostError(error) && (error.status === 409 || error.status === 404)) return json({ error: "Turn on the Flashcards plugin to make cards.", code: "flashcards_off" }, 409);
				return json({ error: error instanceof Error ? error.message : "Couldn't make the cards." }, 500);
			}
		}
		case "delete":
			if (running.has(id)) return json({ error: "Wait for the tutor to finish first." }, 409);
			deleteExam(id, root(o));
			return json({ deleted: true });
		default:
			return json({ error: "Unknown action." }, 400);
	}
}
