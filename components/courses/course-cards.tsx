"use client";

import { useContext, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2Icon, ChevronRightIcon, LibraryIcon } from "lucide-react";
import { findCourseLesson, nextCourseLesson, type CourseLessonKind } from "@/src/core";
import { stashOpeningPrompt } from "@/components/opening-prompt";
import { changeCourse, lessonOpeningPrompt, openCourseLesson, useCourse } from "./course-client";
import { CourseLinkContext } from "./course-chat-bar";
import { formatMinutes, LessonKindIcon } from "./lesson-kind";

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
			if (created) stashOpeningPrompt(chatId, lessonOpeningPrompt(next.title));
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
