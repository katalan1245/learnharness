"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckIcon, ChevronLeftIcon, CircleDotIcon, CircleIcon, ExternalLinkIcon, LockIcon, MessagesSquareIcon, PlayIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { courseLessons, lessonReady, nextCourseLesson, type Course, type CourseLesson } from "@/src/core";
import { stashOpeningPrompt } from "@/components/opening-prompt";
import { SidebarToggle } from "@/components/sidebar";
import { usePhone } from "@/components/phone/use-phone";
import { changeCourse, lessonOpeningPrompt, openCourseLesson, useCourse } from "./course-client";
import { formatMinutes, LessonKindIcon, LESSON_KIND_LABEL } from "./lesson-kind";
import { STATUS_LABEL } from "./courses-screen";

/**
 * One course (docs/courses-plan.md): goal, progress, Continue, and the
 * plan as modules of lessons. Tap a lesson for its goal, material and
 * Open lesson; a locked lesson asks first.
 */
export function CoursePage({ id }: { id: string }) {
	const router = useRouter();
	const phone = usePhone();
	const { course, error, setCourse } = useCourse(id);
	const [openId, setOpenId] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);

	const run = async (fn: () => Promise<void>) => {
		if (busy) return;
		setBusy(true);
		setActionError(null);
		try { await fn(); } catch (e) { setActionError(e instanceof Error ? e.message : "Something went wrong."); }
		finally { setBusy(false); }
	};
	const openLesson = (lesson: CourseLesson) => run(async () => {
		const { chatId, created } = await openCourseLesson(id, lesson.id);
		if (created) stashOpeningPrompt(chatId, lessonOpeningPrompt(lesson.title));
		router.push(`/chat/${chatId}`);
	});
	const change = (c: Parameters<typeof changeCourse>[1]) => run(async () => { setCourse(await changeCourse(id, c)); });

	if (error) return <Shell phone={phone} onBack={() => router.push(phone ? "/?tab=courses" : "/courses")}><p role="alert" className="p-6 font-sans text-sm text-destructive">{error}</p></Shell>;
	if (!course) return <Shell phone={phone} onBack={() => router.push(phone ? "/?tab=courses" : "/courses")}><p className="p-6 font-sans text-sm text-muted-foreground">Loading…</p></Shell>;

	const lessons = courseLessons(course.plan);
	const done = lessons.filter((l) => l.status === "done").length;
	const totalMin = lessons.reduce((s, l) => s + l.estMinutes, 0);
	const leftMin = lessons.filter((l) => l.status !== "done").reduce((s, l) => s + l.estMinutes, 0);
	const next = nextCourseLesson(course.plan);
	const pct = lessons.length ? Math.round((done / lessons.length) * 100) : 0;

	return (
		<Shell phone={phone} title={course.title} onBack={() => router.push(phone ? "/?tab=courses" : "/courses")}>
			<div data-testid="course-page" className={cn("font-sans", phone ? "px-4 pb-[calc(24px+env(safe-area-inset-bottom))]" : "px-8 pb-12")}>
				{!phone && <h1 className="pt-8 font-title text-4xl leading-tight tracking-tight">{course.title}</h1>}
				<p className="mt-1 text-xs uppercase tracking-wide text-muted-foreground">{STATUS_LABEL[course.status]}</p>
				{course.intake?.goal && <p className="mt-3 text-[15px] leading-relaxed"><span className="text-muted-foreground">Goal: </span>{course.intake.goal}</p>}
				{course.plan?.summary && <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{course.plan.summary}</p>}

				{lessons.length > 0 && (
					<div className="mt-4">
						<div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} /></div>
						<div className="mt-1.5 flex justify-between text-xs text-muted-foreground tabular-nums">
							<span>{done} of {lessons.length} lessons</span>
							<span>{done ? `${formatMinutes(leftMin)} left of ${formatMinutes(totalMin)}` : `About ${formatMinutes(totalMin)}`}</span>
						</div>
					</div>
				)}

				<div className="mt-4 flex flex-wrap gap-2">
					{course.status === "review" && (
						<button type="button" data-testid="course-start" disabled={busy} onClick={() => void change({ action: "start" })}
							className="flex h-11 items-center gap-2 rounded-full bg-primary px-5 text-[15px] font-medium text-primary-foreground disabled:opacity-50">
							<PlayIcon className="size-4" /> Start course
						</button>
					)}
					{(course.status === "active" || course.status === "finished") && next && (
						<button type="button" data-testid="course-continue" disabled={busy} onClick={() => void openLesson(next)}
							className="flex h-11 min-w-0 items-center gap-2 rounded-full bg-primary px-5 text-[15px] font-medium text-primary-foreground disabled:opacity-50">
							<PlayIcon className="size-4 shrink-0" /> <span className="truncate">Continue: {next.title}</span>
						</button>
					)}
					<button type="button" data-testid="course-planner" onClick={() => router.push(`/chat/${course.planningChatId}`)}
						className="flex h-11 items-center gap-2 rounded-full border border-border px-4 text-[15px] active:bg-accent">
						<MessagesSquareIcon className="size-4" /> Talk to the planner
					</button>
				</div>
				{course.status === "planning" && <p className="mt-3 text-sm text-muted-foreground">The planner is still building this course. Open the planner to answer its questions.</p>}
				{course.status === "review" && <p className="mt-3 text-sm text-muted-foreground">Look through the plan. Ask the planner for any changes, then start the course.</p>}
				{actionError && <p role="alert" className="mt-3 text-sm text-destructive">{actionError}</p>}

				<div className="mt-6 space-y-6">
					{course.plan?.modules.map((m, mi) => (
						<section key={m.id} data-testid="course-module">
							<h2 className="font-title text-xl leading-snug tracking-tight">{mi + 1}. {m.title}</h2>
							<p className="mt-0.5 text-sm text-muted-foreground">{m.goal}</p>
							<ul className="mt-2 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
								{m.lessons.map((l) => (
									<LessonRow key={l.id} course={course} lesson={l} open={openId === l.id} busy={busy}
										onToggle={() => setOpenId(openId === l.id ? null : l.id)}
										onOpen={() => {
											const started = course.status === "active" || course.status === "finished";
											if (!started) { setActionError("Start the course first."); return; }
											if (!lessonReady(course.plan, l) && l.status === "todo" && !window.confirm("The lessons this one builds on aren't done yet. Open it anyway?")) return;
											void openLesson(l);
										}}
										onDone={() => void change({ action: "lesson-done", lessonId: l.id })}
										onReopen={() => void change({ action: "lesson-reopen", lessonId: l.id })} />
								))}
							</ul>
						</section>
					))}
				</div>
			</div>
		</Shell>
	);
}

function LessonRow({ course, lesson, open, busy, onToggle, onOpen, onDone, onReopen }: {
	course: Course; lesson: CourseLesson; open: boolean; busy: boolean;
	onToggle: () => void; onOpen: () => void; onDone: () => void; onReopen: () => void;
}) {
	const ready = lessonReady(course.plan, lesson);
	const state = lesson.status === "done" ? "done" : lesson.status === "in_progress" ? "in_progress" : ready ? "ready" : "locked";
	const byId = new Map(courseLessons(course.plan).map((l) => [l.id, l]));
	return (
		<li data-testid="course-lesson" data-state={state}>
			<button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-3 px-3.5 py-3 text-left active:bg-accent">
				<StateIcon state={state} />
				<LessonKindIcon kind={lesson.kind} className="size-4 shrink-0 text-muted-foreground" />
				<span className={cn("min-w-0 flex-1 text-[15px]", state === "done" && "text-muted-foreground", state === "locked" && "text-muted-foreground/80")}>{lesson.title}</span>
				<span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatMinutes(lesson.estMinutes)}</span>
			</button>
			{open && (
				<div data-testid="course-lesson-detail" className="space-y-2 px-3.5 pb-3.5 pl-[3.25rem] text-sm">
					<p className="text-xs uppercase tracking-wide text-muted-foreground">{LESSON_KIND_LABEL[lesson.kind]}</p>
					<p className="leading-relaxed">{lesson.goal}</p>
					{lesson.exercises && <p className="leading-relaxed text-muted-foreground"><span className="font-medium text-foreground">Practice: </span>{lesson.exercises}</p>}
					{lesson.prereqs.length > 0 && (
						<p className="text-muted-foreground">Builds on: {lesson.prereqs.map((p) => byId.get(p)?.title ?? p).join(", ")}</p>
					)}
					{lesson.resources.length > 0 && (
						<ul className="space-y-1">
							{lesson.resources.map((r) => (
								<li key={r.url}>
									<a href={r.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline">
										{r.title} <ExternalLinkIcon className="size-3" />
									</a>
									<span className="text-muted-foreground"> · {r.type}{r.path ? ", saved in the app" : ""}{r.why ? ` · ${r.why}` : ""}</span>
								</li>
							))}
						</ul>
					)}
					{lesson.recap && <p className="leading-relaxed text-muted-foreground"><span className="font-medium text-foreground">Recap: </span>{lesson.recap}</p>}
					{lesson.gaps && <p className="leading-relaxed text-muted-foreground"><span className="font-medium text-foreground">Still shaky: </span>{lesson.gaps}</p>}
					<div className="flex flex-wrap gap-2 pt-1">
						<button type="button" data-testid="course-lesson-open" disabled={busy} onClick={onOpen}
							className="h-9 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">
							{lesson.chatId ? "Open lesson" : "Start lesson"}
						</button>
						{lesson.status === "done" ? (
							<button type="button" data-testid="course-lesson-reopen" disabled={busy} onClick={onReopen} className="h-9 rounded-full border border-border px-4 text-sm active:bg-accent">Reopen</button>
						) : (course.status === "active" || course.status === "finished") && (
							<button type="button" data-testid="course-lesson-done" disabled={busy} onClick={onDone} className="h-9 rounded-full border border-border px-4 text-sm active:bg-accent">Mark done</button>
						)}
					</div>
				</div>
			)}
		</li>
	);
}

function StateIcon({ state }: { state: "done" | "in_progress" | "ready" | "locked" }) {
	const cls = "size-[18px] shrink-0";
	if (state === "done") return <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground" aria-label="Done"><CheckIcon className="size-3" strokeWidth={3} /></span>;
	if (state === "in_progress") return <CircleDotIcon className={cn(cls, "text-primary")} aria-label="In progress" />;
	if (state === "ready") return <CircleIcon className={cn(cls, "text-foreground/70")} aria-label="Ready" />;
	return <LockIcon className={cn(cls, "p-0.5 text-muted-foreground/70")} aria-label="Locked" />;
}

/** Page frame: on the phone a pushed screen with a back arrow. */
function Shell({ phone, title, onBack, children }: { phone: boolean; title?: string; onBack: () => void; children: React.ReactNode }) {
	return (
		<div className="relative flex h-dvh min-w-0 flex-1 flex-col bg-background">
			{/* Same floating reopen control as the home view: shown only while the sidebar is closed. */}
			{!phone && <div className="absolute left-3 top-2 z-10"><SidebarToggle /></div>}
			{phone ? (
				<div className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-1.5 pt-[env(safe-area-inset-top)] phone-land:pl-[max(env(safe-area-inset-left),6px)]">
					<button type="button" aria-label="Back" data-testid="course-back" onClick={onBack} className="flex size-10 items-center justify-center rounded-full active:bg-accent">
						<ChevronLeftIcon className="size-6" />
					</button>
					<span className="min-w-0 truncate font-title text-[19px]">{title}</span>
				</div>
			) : null}
			<div className="min-h-0 flex-1 overflow-y-auto">
				<div className={cn(!phone && "mx-auto w-full max-w-3xl", phone && "phone-land:mx-auto phone-land:max-w-[40rem]")}>{children}</div>
			</div>
		</div>
	);
}
