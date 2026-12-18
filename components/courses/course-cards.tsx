"use client";

import { useContext, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2Icon, ChevronRightIcon, ClipboardCheckIcon, LibraryIcon, SparklesIcon, TrophyIcon } from "lucide-react";
import { describePlanOp, findCourseLesson, nextCourseLesson, type CourseLesson, type CourseLessonKind } from "@/src/core";
import { stashOpeningPrompt } from "@/components/opening-prompt";
import { changeCourse, lessonOpeningPrompt, openCourseLesson, useCourse } from "./course-client";
import { CourseLinkContext } from "./course-chat-bar";
import { formatMinutes, LessonKindIcon } from "./lesson-kind";
import { UnitResults } from "./course-round2";

type PartProps = { part: { state?: string; input?: unknown; output?: unknown } };

interface PlanCardInput {
	title: string;
	summary: string;
	modules: Array<{ id: string; title: string; goal: string; lessons: Array<{ id: string; title: string; kind: CourseLessonKind; estMinutes: number }> }>;
}

/** Loose shape check: the card only renders what it can read. */
function planOf(input: unknown): PlanCardInput | null {
	const p = input as PlanCardInput | undefined;
	if (!p || typeof p.title !== "string" || !Array.isArray(p.modules)) return null;
	const ok = p.modules.every((m) => m && typeof m.title === "string" && Array.isArray(m.lessons)
		&& m.lessons.every((l) => l && typeof l.title === "string" && typeof l.estMinutes === "number"));
	return ok ? p : null;
}

/** The planner's course_plan call: the plan at a glance, with Open course. */
export function CoursePlanCard({ part }: PartProps) {
	const router = useRouter();
	const link = useContext(CourseLinkContext);
	const [openModule, setOpenModule] = useState<string | null>(null);
	const plan = planOf(part.input);
	if (part.state === "output-error") {
		return <p data-testid="course-plan-card" className="my-2 font-sans text-xs text-muted-foreground">The plan didn&apos;t pass the checks; the planner is fixing it.</p>;
	}
	if (!plan || part.state === "input-streaming") {
		return <p data-testid="course-plan-card" className="my-2 font-sans text-xs text-muted-foreground">Writing the course plan…</p>;
	}
	const lessons = plan.modules.flatMap((m) => m.lessons);
	const minutes = lessons.reduce((s, l) => s + l.estMinutes, 0);
	return (
		<div data-testid="course-plan-card" className="my-3 overflow-hidden rounded-2xl border border-border bg-card font-sans">
			<div className="px-4 pt-3.5 pb-3">
				<div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
					<LibraryIcon className="size-3.5 text-primary" /> Course plan
				</div>
				<p className="mt-1 font-title text-xl leading-snug tracking-tight">{plan.title}</p>
				<p className="mt-1 text-sm text-muted-foreground">{plan.modules.length} modules · {lessons.length} lessons · about {formatMinutes(minutes)}</p>
				{plan.summary && <p className="mt-2 text-sm leading-relaxed">{plan.summary}</p>}
			</div>
			<ul className="divide-y divide-border border-t border-border">
				{plan.modules.map((m, i) => (
					<li key={m.id ?? i}>
						<button type="button" onClick={() => setOpenModule(openModule === m.id ? null : m.id)} aria-expanded={openModule === m.id}
							className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm active:bg-accent">
							<ChevronRightIcon className={`size-4 shrink-0 text-muted-foreground transition-transform ${openModule === m.id ? "rotate-90" : ""}`} />
							<span className="min-w-0 flex-1 truncate font-medium">{i + 1}. {m.title}</span>
							<span className="shrink-0 text-xs text-muted-foreground tabular-nums">{m.lessons.length}</span>
						</button>
						{openModule === m.id && (
							<ul className="space-y-1 px-4 pb-3 pl-10">
								{m.lessons.map((l) => (
									<li key={l.id} className="flex items-center gap-2 text-sm">
										<LessonKindIcon kind={l.kind} className="size-3.5 shrink-0 text-muted-foreground" />
										<span className="min-w-0 flex-1 truncate">{l.title}</span>
										<span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatMinutes(l.estMinutes)}</span>
									</li>
								))}
							</ul>
						)}
					</li>
				))}
			</ul>
			{link && (
				<div className="border-t border-border px-4 py-3">
					<button type="button" data-testid="course-plan-open" onClick={() => router.push(`/courses/${link.courseId}`)}
						className="h-9 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground">Open course</button>
				</div>
			)}
		</div>
	);
}

/** The teacher's lesson_done call: the recap, and the learner's choice. */
export function LessonDoneCard({ part }: PartProps) {
	const router = useRouter();
	const link = useContext(CourseLinkContext);
	const { course, setCourse } = useCourse(link?.courseId ?? null);
	const [dismissed, setDismissed] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const input = part.input as { recap?: unknown; gaps?: unknown } | undefined;
	const recap = typeof input?.recap === "string" ? input.recap : null;
	const gaps = typeof input?.gaps === "string" && input.gaps.trim() ? input.gaps : null;
	if (part.state === "output-error" || !recap) return null;
	const lesson = link?.lessonId && course ? findCourseLesson(course.plan, link.lessonId)?.lesson : undefined;
	const done = lesson?.status === "done";
	const next = done ? nextCourseLesson(course?.plan) : null;

	const markDone = async () => {
		if (!link?.lessonId || busy) return;
		setBusy(true); setError(null);
		try { setCourse(await changeCourse(link.courseId, { action: "lesson-done", lessonId: link.lessonId, recap, ...(gaps ? { gaps } : {}) })); }
		catch (e) { setError(e instanceof Error ? e.message : "Couldn't save."); }
		finally { setBusy(false); }
	};
	const openNext = async () => {
		if (!link || !next || busy) return;
		setBusy(true); setError(null);
		try {
			const { chatId, created } = await openCourseLesson(link.courseId, next.id);
			if (created) stashOpeningPrompt(chatId, lessonOpeningPrompt(next.title, next));
			router.push(`/chat/${chatId}`);
		} catch (e) { setError(e instanceof Error ? e.message : "Couldn't open the next lesson."); setBusy(false); }
	};

	return (
		<div data-testid="lesson-done-card" className="my-3 rounded-2xl border border-border bg-card px-4 py-3.5 font-sans">
			<div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
				<CheckCircle2Icon className="size-3.5 text-primary" /> {done ? "Lesson done" : "Lesson goal reached?"}
			</div>
			<p className="mt-2 text-[15px] leading-relaxed">{recap}</p>
			{gaps && <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground"><span className="font-medium text-foreground">Still shaky: </span>{gaps}</p>}
			{error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
			<div className="mt-3 flex flex-wrap gap-2">
				{done ? (
					next ? (
						<button type="button" data-testid="lesson-next" disabled={busy} onClick={() => void openNext()}
							className="h-9 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">Next lesson: {next.title}</button>
					) : link && (
						<button type="button" onClick={() => router.push(`/courses/${link.courseId}`)}
							className="h-9 rounded-full border border-border px-4 text-sm active:bg-accent">Back to the course</button>
					)
				) : dismissed ? (
					<p className="text-sm text-muted-foreground">Keep going. You can mark it done later on the course page.</p>
				) : (
					<>
						<button type="button" data-testid="lesson-done-confirm" disabled={busy || !lesson} onClick={() => void markDone()}
							className="h-9 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">Mark lesson done</button>
						<button type="button" data-testid="lesson-done-dismiss" onClick={() => setDismissed(true)}
							className="h-9 rounded-full border border-border px-4 text-sm active:bg-accent">Not yet</button>
					</>
				)}
			</div>
		</div>
	);
}

/** Opens a course lesson (or checkpoint attempt) from a card. */
function useLessonOpener(courseId: string | undefined) {
	const router = useRouter();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const open = async (lesson: CourseLesson) => {
		if (!courseId || busy) return;
		setBusy(true); setError(null);
		try {
			const { chatId, created } = await openCourseLesson(courseId, lesson.id);
			if (created) stashOpeningPrompt(chatId, lessonOpeningPrompt(lesson.title, lesson));
			router.push(`/chat/${chatId}`);
		} catch (e) { setError(e instanceof Error ? e.message : "Couldn't open it."); setBusy(false); }
	};
	return { open, busy, error, setBusy, setError };
}

const BUTTON = "h-9 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50";
const BUTTON_QUIET = "h-9 rounded-full border border-border px-4 text-sm active:bg-accent disabled:opacity-50";

/** checkpoint_result: passed or missed, per unit; on a miss the learner adds
 *  the fix lessons (then retests) or moves on. */
export function CheckpointResultCard({ part }: PartProps) {
	const link = useContext(CourseLinkContext);
	const { course, setCourse } = useCourse(link?.courseId ?? null);
	const opener = useLessonOpener(link?.courseId);
	if (part.state === "output-error") return null;
	const lesson = link?.lessonId && course ? findCourseLesson(course.plan, link.lessonId)?.lesson : undefined;
	const attempt = lesson?.attempts?.find((a) => a.chatId === link?.chatId);
	const result = attempt?.result;
	if (!course || !lesson || !result) {
		return <p data-testid="checkpoint-result-card" className="my-2 font-sans text-xs text-muted-foreground">Recording the checkpoint result…</p>;
	}
	const proposal = result.proposalId ? course.proposals?.find((p) => p.id === result.proposalId) : undefined;
	const next = nextCourseLesson(course.plan);
	const act = async (change: Parameters<typeof changeCourse>[1]) => {
		if (!link || opener.busy) return;
		opener.setBusy(true); opener.setError(null);
		try { setCourse(await changeCourse(link.courseId, change)); }
		catch (e) { opener.setError(e instanceof Error ? e.message : "Couldn't save."); }
		finally { opener.setBusy(false); }
	};
	const retestReady = !result.passed && proposal?.status === "applied" && lesson.status === "todo";
	return (
		<div data-testid="checkpoint-result-card" data-passed={result.passed ? "yes" : "no"} className="my-3 rounded-2xl border border-border bg-card px-4 py-3.5 font-sans">
			<div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
				<ClipboardCheckIcon className="size-3.5 text-primary" /> {lesson.kind === "capstone" ? "Final exam" : "Checkpoint"} {result.passed ? "passed" : "missed"}
			</div>
			<UnitResults course={course} units={result.units} />
			{!result.passed && proposal && (
				<div className="mt-3 rounded-xl bg-muted/50 px-3 py-2 text-sm">
					<p className="font-medium">Fix lessons</p>
					<ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
						{proposal.ops.map((op, i) => <li key={i}>{describePlanOp(course, op)}</li>)}
					</ul>
				</div>
			)}
			{opener.error && <p role="alert" className="mt-2 text-sm text-destructive">{opener.error}</p>}
			<div className="mt-3 flex flex-wrap gap-2">
				{result.passed || lesson.movedOn || (lesson.status === "done") ? (
					next ? <button type="button" data-testid="checkpoint-next" disabled={opener.busy} onClick={() => void opener.open(next)} className={BUTTON}>Next lesson: {next.title}</button>
						: <p className="text-sm text-muted-foreground">That was the last lesson.</p>
				) : retestReady ? (
					<p className="text-sm text-muted-foreground">Fix lessons added. Do them, then start the retest from the course.</p>
				) : (
					<>
						{proposal?.status === "pending" && (
							<button type="button" data-testid="checkpoint-card-apply" disabled={opener.busy} onClick={() => void act({ action: "proposal-apply", proposalId: proposal.id })} className={BUTTON}>Add fix lessons and retest</button>
						)}
						<button type="button" data-testid="checkpoint-card-move-on" disabled={opener.busy} onClick={() => void act({ action: "move-on", lessonId: lesson.id })} className={BUTTON_QUIET}>Move on anyway</button>
					</>
				)}
			</div>
		</div>
	);
}

/** propose_plan_change: the proposed change, applied or dismissed here or
 *  on the course page. */
export function PlanChangeCard({ part }: PartProps) {
	const link = useContext(CourseLinkContext);
	const { course, setCourse } = useCourse(link?.courseId ?? null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	if (part.state === "output-error" || part.state === "input-streaming") return null;
	const reason = typeof (part.input as { reason?: unknown } | undefined)?.reason === "string" ? (part.input as { reason: string }).reason.trim() : null;
	const proposal = course && reason ? [...(course.proposals ?? [])].reverse().find((p) => p.chatId === link?.chatId && p.reason === reason) : undefined;
	if (!course || !proposal) return null;
	const act = async (action: "proposal-apply" | "proposal-dismiss") => {
		if (!link || busy) return;
		setBusy(true); setError(null);
		try { setCourse(await changeCourse(link.courseId, { action, proposalId: proposal.id })); }
		catch (e) { setError(e instanceof Error ? e.message : "Couldn't save."); }
		finally { setBusy(false); }
	};
	return (
		<div data-testid="plan-change-card" data-status={proposal.status} className="my-3 rounded-2xl border border-border bg-card px-4 py-3.5 font-sans">
			<div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
				<SparklesIcon className="size-3.5 text-primary" /> Suggested course change
			</div>
			<p className="mt-2 text-[15px] leading-relaxed">{proposal.reason}</p>
			<ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
				{proposal.ops.map((op, i) => <li key={i}>{describePlanOp(course, op)}</li>)}
			</ul>
			{error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
			<div className="mt-3 flex flex-wrap gap-2">
				{proposal.status === "pending" ? (
					<>
						<button type="button" data-testid="plan-change-apply" disabled={busy} onClick={() => void act("proposal-apply")} className={BUTTON}>Apply</button>
						<button type="button" data-testid="plan-change-dismiss" disabled={busy} onClick={() => void act("proposal-dismiss")} className={BUTTON_QUIET}>Dismiss</button>
					</>
				) : (
					<p className="text-sm text-muted-foreground">{proposal.status === "applied" ? "Applied to the course." : "Dismissed."}</p>
				)}
			</div>
		</div>
	);
}

/** capstone_choice: an exam gets a Start exam button; a project goes on here. */
export function CapstoneChoiceCard({ part }: PartProps) {
	const link = useContext(CourseLinkContext);
	const { course } = useCourse(link?.courseId ?? null);
	const opener = useLessonOpener(link?.courseId);
	if (part.state === "output-error" || part.state === "input-streaming") return null;
	const mode = (part.input as { mode?: unknown } | undefined)?.mode;
	if (mode !== "project" && mode !== "exam") return null;
	const lesson = link?.lessonId && course ? findCourseLesson(course.plan, link.lessonId)?.lesson : undefined;
	return (
		<div data-testid="capstone-card" data-mode={mode} className="my-3 rounded-2xl border border-border bg-card px-4 py-3.5 font-sans">
			<div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
				<TrophyIcon className="size-3.5 text-primary" /> Capstone: {mode}
			</div>
			{mode === "project" ? (
				<p className="mt-2 text-sm text-muted-foreground">The project runs here. The teacher sets the task and reviews your work.</p>
			) : (
				<>
					<p className="mt-2 text-sm text-muted-foreground">The exam runs in its own session, with problems from every module.</p>
					{opener.error && <p role="alert" className="mt-2 text-sm text-destructive">{opener.error}</p>}
					{lesson && (
						<button type="button" data-testid="capstone-start-exam" disabled={opener.busy} onClick={() => void opener.open(lesson)} className={`mt-3 ${BUTTON}`}>
							{lesson.status === "done" ? "Open the exam" : "Start exam"}
						</button>
					)}
				</>
			)}
		</div>
	);
}
