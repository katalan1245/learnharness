"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CheckIcon, ChevronLeftIcon, ClipboardCheckIcon, CircleDotIcon, CircleIcon, ExternalLinkIcon, LockIcon, MessagesSquareIcon, MinusIcon, PartyPopperIcon, PlayIcon, Share2Icon, UsersIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { courseLessons, courseProgress, lessonLock, nextCourseLesson, type Course, type CourseLesson } from "@/src/core";
import { stashOpeningPrompt } from "@/components/opening-prompt";
import { SidebarToggle } from "@/components/sidebar";
import { usePhone } from "@/components/phone/use-phone";
import { changeCourse, lessonOpeningPrompt, openCourseLesson, useCourse } from "./course-client";
import { formatMinutes, LessonKindIcon, LESSON_KIND_LABEL } from "./lesson-kind";
import { STATUS_LABEL } from "./courses-screen";
import { CheckpointStatus, PaceLine, SuggestedChanges } from "./course-round2";
import { useAccountsOn, useGroups } from "@/components/groups/group-client";

/**
 * One course (docs/archive/courses-plan.md): goal, progress, Continue, and the
 * plan as modules of lessons. Tap a lesson for its goal, material and
 * Open lesson; a locked lesson asks first.
 */
export function CoursePage({ id }: { id: string }) {
	const router = useRouter();
	const phone = usePhone();
	const { course, error, setCourse } = useCourse(id);
	const [openId, setOpenId] = useState<string | null>(null);
	const accountsOn = useAccountsOn();
	const { groups } = useGroups(accountsOn === true);
	const courseGroup = groups?.find((g) => g.yourCourseId === id);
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
		if (created) stashOpeningPrompt(chatId, lessonOpeningPrompt(lesson.title, lesson));
		router.push(`/chat/${chatId}`);
	});
	// A reminder's tap (/courses/<id>?lesson=<lessonId>, night plan group B)
	// opens that lesson, once, like tapping its Open lesson.
	const search = useSearchParams();
	const lessonParam = search?.get("lesson") ?? null;
	const openedFromLink = useRef(false);
	useEffect(() => {
		if (!course || !lessonParam || openedFromLink.current) return;
		openedFromLink.current = true;
		const lesson = courseLessons(course.plan).find((l) => l.id === lessonParam);
		if (lesson && lessonLock(course.plan, lesson) === null) void openLesson(lesson);
		else router.replace(`/courses/${id}`);
	// Runs once, when the course arrives (openLesson is recreated each render).
	}, [course, lessonParam]);
	const change = (c: Parameters<typeof changeCourse>[1]) => run(async () => { setCourse(await changeCourse(id, c)); });

	if (error) return <Shell phone={phone} onBack={() => router.push(phone ? "/?tab=courses" : "/courses")}><p role="alert" className="p-6 font-sans text-sm text-destructive">{error}</p></Shell>;
	if (!course) return <Shell phone={phone} onBack={() => router.push(phone ? "/?tab=courses" : "/courses")}><p className="p-6 font-sans text-sm text-muted-foreground">Loading…</p></Shell>;

	const lessons = courseLessons(course.plan);
	const progress = courseProgress(course.plan);
	const done = progress.done;
	const totalMin = progress.estMinutesTotal;
	const leftMin = progress.estMinutesLeft;
	const next = nextCourseLesson(course.plan);
	const pct = progress.total ? Math.round((done / progress.total) * 100) : 0;

	return (
		<Shell phone={phone} title={course.title} onBack={() => router.push(phone ? "/?tab=courses" : "/courses")}>
			<div data-testid="course-page" className={cn("font-sans", phone ? "px-4 pb-[calc(24px+var(--lh-safe-bottom))]" : "px-8 pb-12")}>
				{/* Hero: the course as a lit card — status, title, goal, a glowing
				    progress rail with its numbers, and the next step as the one
				    primary action. */}
				<div className={cn("relative overflow-hidden rounded-2xl lh-surface shadow-[var(--lh-shadow-md)]", phone ? "mt-4 p-4" : "mt-10 p-6")}>
					<div aria-hidden="true" className="lh-aurora pointer-events-none absolute inset-0 opacity-90" />
					<div className="relative">
						<div className="flex items-center gap-2">
							<span className={cn("lh-pill", course.status === "active" ? "lh-pill-accent" : course.status === "finished" ? "lh-pill-success" : "lh-pill-muted")}>{course.status === "active" && <span className="lh-pill-dot" />}{STATUS_LABEL[course.status]}</span>
							{lessons.length > 0 && <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">{course.plan?.modules.length} modules · {progress.total} lessons</span>}
						</div>
						{!phone && <h1 className="mt-3 font-title text-[32px] leading-[1.15]">{course.title}</h1>}
						{course.intake?.goal && <p className="mt-2 text-[15px] leading-relaxed"><span className="text-muted-foreground">Goal · </span><span className="font-medium">{course.intake.goal}</span></p>}
						{course.plan?.summary && <p className="mt-1 text-[14px] leading-relaxed text-muted-foreground">{course.plan.summary}</p>}
						{course.status === "finished" && (
							<div data-testid="course-finished" className="mt-3 flex items-center gap-2.5 rounded-xl border border-[var(--lh-hairline)] bg-background/60 px-3.5 py-2.5">
								<PartyPopperIcon className="size-5 shrink-0 text-[var(--lh-accent-ink)]" />
								<p className="text-[14px]"><span className="font-medium">Course finished</span>{course.finishedAt ? <span className="text-muted-foreground"> on {new Date(course.finishedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</span> : null}</p>
							</div>
						)}

						{lessons.length > 0 && (
							<div className="mt-5">
								<div className="mb-2 flex items-end justify-between text-[12.5px] text-muted-foreground tabular-nums">
									<span><span className="font-mono text-[20px] font-semibold tracking-tight text-foreground">{pct}%</span><span className="ml-2">{done} of {progress.total} lessons</span></span>
									<span className="font-mono text-[11.5px]">{done ? `${formatMinutes(leftMin)} left of ${formatMinutes(totalMin)}` : `About ${formatMinutes(totalMin)}`}</span>
								</div>
								<div className="lh-progress-track h-1.5"><div className="lh-progress-fill h-full" style={{ width: `${Math.max(pct, 1.5)}%` }} /></div>
							</div>
						)}

						<div className="mt-5 flex flex-wrap gap-2">
							{course.status === "review" && (
								<button type="button" data-testid="course-start" disabled={busy} onClick={() => void change({ action: "start" })}
									className="lh-btn-accent flex h-10 items-center gap-2 rounded-lg px-4 text-[14px] font-medium disabled:opacity-50">
									<PlayIcon className="size-3.5 fill-current" /> Start course
								</button>
							)}
							{(course.status === "active" || course.status === "finished") && next && (
								<button type="button" data-testid="course-continue" disabled={busy} onClick={() => void openLesson(next)}
									className="lh-btn-accent flex h-10 min-w-0 items-center gap-2 rounded-lg px-4 text-[14px] font-medium disabled:opacity-50">
									<PlayIcon className="size-3.5 shrink-0 fill-current" /> <span className="truncate">Continue · {next.title}</span>
								</button>
							)}
							<button type="button" data-testid="course-planner" onClick={() => router.push(`/chat/${course.planningChatId}`)}
								className="lh-btn-quiet flex h-10 items-center gap-2 rounded-lg px-3.5 text-[14px] font-medium">
								<MessagesSquareIcon className="size-4 text-muted-foreground" /> Talk to the planner
							</button>
							{(course.status === "active" || course.status === "finished") && lessons.length > 0 && (
								<button type="button" data-testid="course-exam" onClick={() => router.push(`/exams?course=${encodeURIComponent(course.id)}`)}
									className="lh-btn-quiet flex h-10 items-center gap-2 rounded-lg px-3.5 text-[14px] font-medium">
									<ClipboardCheckIcon className="size-4 text-muted-foreground" /> Take an exam
								</button>
							)}
							{accountsOn && lessons.length > 0 && (
								<button type="button" data-testid="course-together" onClick={() => router.push(courseGroup ? `/groups/${courseGroup.id}` : `/groups?course=${encodeURIComponent(course.id)}`)}
									className="lh-btn-quiet flex h-10 min-w-0 items-center gap-2 rounded-lg px-3.5 text-[14px] font-medium">
									<UsersIcon className="size-4 shrink-0 text-muted-foreground" /> <span className="truncate">{courseGroup ? courseGroup.name : "Study together"}</span>
								</button>
							)}
							{lessons.length > 0 && (
								<button type="button" data-testid="course-share" onClick={() => router.push(`/share?course=${encodeURIComponent(course.id)}`)}
									className="lh-btn-quiet flex h-10 items-center gap-2 rounded-lg px-3.5 text-[14px] font-medium">
									<Share2Icon className="size-4 text-muted-foreground" /> Share
								</button>
							)}
						</div>
				{course.status === "planning" && <p className="mt-3 text-sm text-muted-foreground">The planner is still building this course. Open the planner to answer its questions.</p>}
				{course.status === "review" && <p className="mt-3 text-sm text-muted-foreground">Look through the plan. Ask the planner for any changes, then start the course.</p>}
				{actionError && <p role="alert" className="mt-3 text-sm text-destructive">{actionError}</p>}
				<PaceLine course={course} busy={busy} onSet={(hoursPerWeek) => void change({ action: "set-pace", hoursPerWeek })} />
					</div>
				</div>
				<SuggestedChanges course={course} busy={busy}
					onApply={(proposalId) => void change({ action: "proposal-apply", proposalId })}
					onDismiss={(proposalId) => void change({ action: "proposal-dismiss", proposalId })} />

				<div className="mt-8 space-y-7">
					{course.plan?.modules.map((m, mi) => {
						const mDone = m.lessons.filter((l) => l.status === "done" || l.status === "skipped").length;
						return (
						<section key={m.id} data-testid="course-module">
							<div className="flex items-end gap-3 px-1">
								<span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-[var(--lh-hairline)] bg-card font-mono text-[12px] font-medium text-muted-foreground">{String(mi + 1).padStart(2, "0")}</span>
								<div className="min-w-0 flex-1">
									<h2 className="font-title text-[17px] leading-snug">{m.title}</h2>
									<p className="text-[13px] text-muted-foreground">{m.goal}</p>
								</div>
								<span className="mb-0.5 shrink-0 font-mono text-[11.5px] text-muted-foreground tabular-nums">{mDone}/{m.lessons.length}</span>
							</div>
							<ul className="mt-3 divide-y divide-[var(--lh-hairline)] overflow-hidden rounded-2xl lh-surface">
								{m.lessons.map((l) => (
									<LessonRow key={l.id} course={course} lesson={l} open={openId === l.id} busy={busy}
										onToggle={() => setOpenId(openId === l.id ? null : l.id)}
										onOpen={() => {
											const started = course.status === "active" || course.status === "finished";
											if (!started) { setActionError("Start the course first."); return; }
											const lock = l.status === "todo" ? lessonLock(course.plan, l) : null;
											if (lock && !window.confirm(lock === "checkpoint" ? "Checkpoint not passed yet. Open anyway?" : "The lessons this one builds on aren't done yet. Open it anyway?")) return;
											void openLesson(l);
										}}
										onDone={() => void change({ action: "lesson-done", lessonId: l.id })}
										onReopen={() => void change({ action: "lesson-reopen", lessonId: l.id })}
										onApplyProposal={(proposalId) => void change({ action: "proposal-apply", proposalId })}
										onMoveOn={() => void change({ action: "move-on", lessonId: l.id })} />
								))}
							</ul>
						</section>
						);
					})}
				</div>
			</div>
		</Shell>
	);
}

function LessonRow({ course, lesson, open, busy, onToggle, onOpen, onDone, onReopen, onApplyProposal, onMoveOn }: {
	course: Course; lesson: CourseLesson; open: boolean; busy: boolean;
	onToggle: () => void; onOpen: () => void; onDone: () => void; onReopen: () => void;
	onApplyProposal: (proposalId: string) => void; onMoveOn: () => void;
}) {
	const lock = lessonLock(course.plan, lesson);
	const state = lesson.status === "done" ? "done" : lesson.status === "skipped" ? "skipped" : lesson.status === "in_progress" ? "in_progress" : lock ? "locked" : "ready";
	const exam = lesson.kind === "checkpoint" || (lesson.kind === "capstone" && lesson.capstoneMode === "exam");
	const byId = new Map(courseLessons(course.plan).map((l) => [l.id, l]));
	return (
		<li data-testid="course-lesson" data-state={state}>
			<button type="button" onClick={onToggle} aria-expanded={open} className={cn("group/lesson relative flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-foreground/[0.03] active:bg-foreground/[0.05]", state === "in_progress" && "bg-[var(--lh-accent-soft)] hover:bg-[var(--lh-accent-soft)]")}>
				{state === "in_progress" && <span aria-hidden="true" className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-[var(--lh-accent)] shadow-[0_0_10px_var(--lh-accent)]" />}
				<StateIcon state={state} />
				<LessonKindIcon kind={lesson.kind} className="size-4 shrink-0 text-muted-foreground" />
				<span className={cn("min-w-0 flex-1 text-[14px] font-medium tracking-[-0.006em]", state === "done" && "text-muted-foreground", state === "locked" && "text-muted-foreground/80", state === "skipped" && "text-muted-foreground line-through")}>{lesson.title}</span>
				{state === "in_progress" && <span className="lh-pill lh-pill-accent shrink-0"><span className="lh-pill-dot" />In progress</span>}
				{lesson.movedOn && <span className="lh-pill lh-pill-muted shrink-0">moved on</span>}
				<span className="shrink-0 font-mono text-[11.5px] text-muted-foreground tabular-nums">{formatMinutes(lesson.estMinutes)}</span>
			</button>
			{open && (
				<div data-testid="course-lesson-detail" className="space-y-2 px-3.5 pb-3.5 pl-[3.25rem] text-sm">
					<p className="text-xs font-medium tracking-wide text-muted-foreground">{LESSON_KIND_LABEL[lesson.kind]}{lesson.kind === "capstone" && lesson.capstoneMode ? ` · ${lesson.capstoneMode}` : ""}{state === "skipped" ? " · skipped" : ""}</p>
					{state === "locked" && lock === "checkpoint" && <p className="text-muted-foreground">Unlocks when the previous module&apos;s checkpoint is passed.</p>}
					<p className="leading-relaxed">{lesson.goal}</p>
					{lesson.exercises && <p className="leading-relaxed text-muted-foreground"><span className="font-medium text-foreground">Practice: </span>{lesson.exercises}</p>}
					{lesson.prereqs.length > 0 && (
						<p className="text-muted-foreground">Builds on: {lesson.prereqs.map((p) => byId.get(p)?.title ?? p).join(", ")}</p>
					)}
					{lesson.resources.length > 0 && (
						<ul className="space-y-1">
							{lesson.resources.map((r) => (
								<li key={r.url}>
									<a href={r.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[var(--lh-accent-ink)] font-medium underline-offset-2 hover:underline">
										{r.title} <ExternalLinkIcon className="size-3" />
									</a>
									<span className="text-muted-foreground"> · {r.type}{r.path ? ", saved in the app" : ""}{r.why ? ` · ${r.why}` : ""}</span>
								</li>
							))}
						</ul>
					)}
					{lesson.recap && <p className="leading-relaxed text-muted-foreground"><span className="font-medium text-foreground">Recap: </span>{lesson.recap}</p>}
					{lesson.gaps && <p className="leading-relaxed text-muted-foreground"><span className="font-medium text-foreground">Still shaky: </span>{lesson.gaps}</p>}
					{exam && <CheckpointStatus course={course} lesson={lesson} busy={busy} onApply={onApplyProposal} onMoveOn={onMoveOn} />}
					{state !== "skipped" && <div className="flex flex-wrap gap-2 pt-1">
						<button type="button" data-testid="course-lesson-open" disabled={busy} onClick={onOpen}
							className="h-9 rounded-lg lh-btn-accent px-4 text-[13px] font-medium disabled:opacity-50">
							{exam ? (lesson.chatId && lesson.status !== "todo" ? (lesson.kind === "capstone" ? "Open exam" : "Open checkpoint") : (lesson.attempts?.length ? "Start retest" : lesson.kind === "capstone" ? "Start exam" : "Start checkpoint")) : lesson.chatId ? "Open lesson" : "Start lesson"}
						</button>
						{lesson.status === "done" ? (
							<button type="button" data-testid="course-lesson-reopen" disabled={busy} onClick={onReopen} className="h-9 rounded-lg lh-btn-quiet px-4 text-[13px] font-medium">Reopen</button>
						) : (course.status === "active" || course.status === "finished") && (
							<button type="button" data-testid="course-lesson-done" disabled={busy} onClick={onDone} className="h-9 rounded-lg lh-btn-quiet px-4 text-[13px] font-medium">Mark done</button>
						)}
					</div>}
				</div>
			)}
		</li>
	);
}

function StateIcon({ state }: { state: "done" | "in_progress" | "ready" | "locked" | "skipped" }) {
	const cls = "size-[18px] shrink-0";
	if (state === "skipped") return <MinusIcon className={cn(cls, "text-muted-foreground/70")} aria-label="Skipped" />;
	if (state === "done") return <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-[var(--lh-success)] text-background shadow-[0_0_8px_color-mix(in_oklab,var(--lh-success)_50%,transparent)]" aria-label="Done"><CheckIcon className="size-3" strokeWidth={3} /></span>;
	if (state === "in_progress") return <CircleDotIcon className={cn(cls, "text-[var(--lh-accent-ink)]")} aria-label="In progress" />;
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
				<div className="flex h-12 shrink-0 items-center gap-1 border-b border-[var(--lh-hairline)] px-1.5 pt-[env(safe-area-inset-top)] phone-land:pl-[max(env(safe-area-inset-left),6px)]">
					<button type="button" aria-label="Back" data-testid="course-back" onClick={onBack} className="flex size-10 items-center justify-center rounded-full active:bg-accent">
						<ChevronLeftIcon className="size-6" />
					</button>
					<span className="min-w-0 truncate font-title text-[17px]">{title}</span>
				</div>
			) : null}
			<div className="min-h-0 flex-1 overflow-y-auto">
				<div className={cn(!phone && "mx-auto w-full max-w-[46rem]", phone && "phone-land:mx-auto phone-land:max-w-[40rem]")}>{children}</div>
			</div>
		</div>
	);
}
