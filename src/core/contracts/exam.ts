/**
 * EXAM MODE (docs/exams.md): a timed test built from a course (or one of its
 * modules) or a paper, graded with an explanation of the learner's weak spots.
 *
 * Pure types + logic, browser-safe: the exam page uses the same timer and
 * scoring functions the server does. The server writes the questions and the
 * grading with the tutor model; everything here only checks and shapes them.
 */

export type ExamSource =
	| { kind: "course"; courseId: string; moduleId?: string; title: string }
	| { kind: "paper"; path: string; title: string };

export type ExamStatus =
	/** The model is writing the questions. */
	| "generating"
	/** Questions ready, the clock hasn't started. */
	| "ready"
	| "in_progress"
	/** Handed in; the model is marking the written answers. */
	| "grading"
	| "graded"
	/** Writing or marking failed; `error` says why, and it can be retried. */
	| "failed";

interface QuestionBase {
	id: string;
	prompt: string;
	/** The idea it tests, in a few words ("scaled dot-product attention"). */
	topic: string;
	/** Course exams: the lesson it comes from. */
	lessonId?: string;
	/** Why the right answer is right. Hidden until the exam is graded. */
	explanation: string;
}

export interface ChoiceQuestion extends QuestionBase {
	kind: "choice";
	options: string[];
	/** Index into options. Hidden until graded. */
	correct: number;
}

export interface ShortQuestion extends QuestionBase {
	kind: "short";
	/** A full-marks answer. Hidden until graded. */
	modelAnswer: string;
}

export type ExamQuestion = ChoiceQuestion | ShortQuestion;

export interface ExamAnswer {
	choice?: number;
	text?: string;
	/** The learner flagged it to come back to. */
	flagged?: boolean;
}

export interface QuestionGrade {
	questionId: string;
	/** 0 to 1 (written answers can get part marks). */
	score: number;
	/** One or two sentences on this answer. */
	feedback: string;
}

export interface ExamResult {
	/** 0 to 100. */
	score: number;
	grades: QuestionGrade[];
	/** Two or three sentences on how it went. */
	summary: string;
	/** The weak spots this exam found (ids in the weak-spot list). */
	weakSpotIds: string[];
	gradedAt: string;
}

export interface Exam {
	id: string;
	createdAt: string;
	updatedAt: string;
	source: ExamSource;
	questionCount: number;
	minutes: number;
	status: ExamStatus;
	error?: string;
	questions: ExamQuestion[];
	answers: Record<string, ExamAnswer>;
	startedAt?: string;
	/** startedAt + minutes. Past it, the exam is handed in. */
	deadline?: string;
	submittedAt?: string;
	/** Handed in by the clock, not the learner. */
	timedOut?: boolean;
	result?: ExamResult;
	/** The Flashcards deck the missed questions went into, once made. */
	deckId?: string;
	/** A study group's exam (docs/study-together.md): the same questions as the friend who posted it. */
	group?: { groupId: string; groupName: string; by: string; examId: string };
	/** Model spend for writing and marking, in dollars (when the provider reports it). */
	cost?: number;
}

/** A weak spot an exam found. The study plan reads these (listWeakSpots). */
export interface WeakSpot {
	id: string;
	title: string;
	/** One or two sentences on what went wrong. */
	detail: string;
	courseId?: string;
	lessonIds?: string[];
	paperPath?: string;
	examId: string;
	foundAt: string;
	/** A later exam on the same course or paper got it right, or the learner tapped Got it. */
	resolvedAt?: string;
}

export interface ExamSummary {
	id: string;
	createdAt: string;
	source: ExamSource;
	questionCount: number;
	minutes: number;
	status: ExamStatus;
	score?: number;
	weakSpots: number;
}

export const EXAM_QUESTION_COUNTS = [5, 10, 20] as const;
export const EXAM_MINUTES = [10, 20, 30, 45, 60] as const;
export const DEFAULT_EXAM_QUESTIONS = 10;
export const DEFAULT_EXAM_MINUTES = 20;
/** A hand-in that arrives this long after the deadline still counts (slow networks). */
export const EXAM_GRACE_MS = 30_000;
export const MAX_SHORT_ANSWER = 4000;

export function isExamId(id: unknown): id is string {
	return typeof id === "string" && /^exam_[a-z0-9_]+$/.test(id) && id.length <= 64;
}

/** Milliseconds left on the clock (0 when out of time); null before it starts. */
export function examTimeLeft(exam: Pick<Exam, "deadline">, now: number): number | null {
	if (!exam.deadline) return null;
	const end = Date.parse(exam.deadline);
	return Number.isNaN(end) ? 0 : Math.max(0, end - now);
}

/** "12:05" from milliseconds. */
export function formatClock(ms: number): string {
	const total = Math.ceil(ms / 1000);
	const m = Math.floor(total / 60), s = total % 60;
	return `${m}:${String(s).padStart(2, "0")}`;
}

export function isAnswered(answer: ExamAnswer | undefined, question: ExamQuestion): boolean {
	if (!answer) return false;
	return question.kind === "choice" ? typeof answer.choice === "number" : !!answer.text?.trim();
}

/** A multiple-choice answer's mark: no model needed. */
export function gradeChoice(question: ChoiceQuestion, answer: ExamAnswer | undefined): QuestionGrade {
	const picked = answer?.choice;
	if (typeof picked !== "number") return { questionId: question.id, score: 0, feedback: "Not answered." };
	return picked === question.correct
		? { questionId: question.id, score: 1, feedback: "Correct." }
		: { questionId: question.id, score: 0, feedback: `You picked "${question.options[picked] ?? "?"}". The answer is "${question.options[question.correct]}".` };
}

/** The exam's score out of 100, from its marks (unmarked questions count 0). */
export function examScore(questions: readonly ExamQuestion[], grades: readonly QuestionGrade[]): number {
	if (!questions.length) return 0;
	const byId = new Map(grades.map((g) => [g.questionId, g.score]));
	const total = questions.reduce((sum, q) => sum + Math.min(1, Math.max(0, byId.get(q.id) ?? 0)), 0);
	return Math.round((total / questions.length) * 100);
}

/** What the learner sees before it's graded: no answers or explanations. */
export function examForLearner(exam: Exam): Exam {
	if (exam.status === "graded") return exam;
	return {
		...exam,
		questions: exam.questions.map((q) => q.kind === "choice"
			? { ...q, correct: -1, explanation: "" }
			: { ...q, modelAnswer: "", explanation: "" }),
	};
}

export function summarizeExam(exam: Exam): ExamSummary {
	return {
		id: exam.id, createdAt: exam.createdAt, source: exam.source, questionCount: exam.questionCount, minutes: exam.minutes, status: exam.status,
		...(exam.result ? { score: exam.result.score } : {}), weakSpots: exam.result?.weakSpotIds.length ?? 0,
	};
}

// ─── Model output: checked, never trusted ───────────────────────────────────

/** The first JSON object in a model reply (it may wrap it in a code fence or prose). */
export function jsonObjectIn(text: string): unknown {
	const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
	const body = fenced ? fenced[1]! : text;
	const start = body.indexOf("{"), end = body.lastIndexOf("}");
	if (start < 0 || end <= start) return null;
	try { return JSON.parse(body.slice(start, end + 1)); } catch { return null; }
}

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/** The questions from the writer's reply, checked. Bad entries are dropped;
 *  lessonIds outside `lessonIds` are removed. */
export function parseExamQuestions(reply: string, lessonIds: readonly string[] = []): ExamQuestion[] {
	const raw = (jsonObjectIn(reply) as { questions?: unknown } | null)?.questions;
	if (!Array.isArray(raw)) return [];
	const known = new Set(lessonIds);
	const out: ExamQuestion[] = [];
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const q = item as Record<string, unknown>;
		const prompt = str(q.prompt, 2000), topic = str(q.topic, 120) ?? "General", explanation = str(q.explanation, 2000) ?? "";
		if (!prompt) continue;
		const lessonId = typeof q.lessonId === "string" && known.has(q.lessonId) ? q.lessonId : undefined;
		const base = { id: `q${out.length + 1}`, prompt, topic, explanation, ...(lessonId ? { lessonId } : {}) };
		if (q.kind === "choice") {
			const options = Array.isArray(q.options) ? q.options.map((o) => str(o, 500)).filter((o): o is string => !!o) : [];
			const correct = typeof q.correct === "number" ? q.correct : -1;
			if (options.length < 2 || options.length > 6 || !Number.isInteger(correct) || correct < 0 || correct >= options.length) continue;
			if (new Set(options).size !== options.length) continue;
			out.push({ ...base, kind: "choice", options, correct });
		} else if (q.kind === "short") {
			const modelAnswer = str(q.modelAnswer, 2000);
			if (!modelAnswer) continue;
			out.push({ ...base, kind: "short", modelAnswer });
		}
	}
	return out;
}

export interface ParsedGrading {
	grades: QuestionGrade[];
	summary: string;
	weakSpots: Array<{ title: string; detail: string; questionIds: string[] }>;
	/** Earlier weak spots (by id) this exam shows are now understood. */
	resolved: string[];
}

/** The marker's reply, checked against the exam's questions. */
export function parseExamGrading(reply: string, questions: readonly ExamQuestion[], openSpotIds: readonly string[] = []): ParsedGrading | null {
	const raw = jsonObjectIn(reply) as Record<string, unknown> | null;
	if (!raw || typeof raw !== "object") return null;
	const ids = new Set(questions.map((q) => q.id));
	const grades: QuestionGrade[] = [];
	for (const g of Array.isArray(raw.grades) ? raw.grades : []) {
		const r = g as Record<string, unknown> | null;
		if (!r || typeof r.questionId !== "string" || !ids.has(r.questionId) || typeof r.score !== "number" || Number.isNaN(r.score)) continue;
		if (grades.some((x) => x.questionId === r.questionId)) continue;
		grades.push({ questionId: r.questionId, score: Math.min(1, Math.max(0, r.score)), feedback: str(r.feedback, 1000) ?? "" });
	}
	const weakSpots: ParsedGrading["weakSpots"] = [];
	for (const w of Array.isArray(raw.weakSpots) ? raw.weakSpots : []) {
		const r = w as Record<string, unknown> | null;
		const title = str(r?.title, 120), detail = str(r?.detail, 600);
		if (!title || !detail) continue;
		const questionIds = Array.isArray(r?.questionIds) ? (r.questionIds as unknown[]).filter((x): x is string => typeof x === "string" && ids.has(x)) : [];
		weakSpots.push({ title, detail, questionIds });
		if (weakSpots.length >= 5) break;
	}
	const open = new Set(openSpotIds);
	const resolved = Array.isArray(raw.resolved) ? (raw.resolved as unknown[]).filter((x): x is string => typeof x === "string" && open.has(x)) : [];
	return { grades, summary: str(raw.summary, 1500) ?? "", weakSpots, resolved };
}
