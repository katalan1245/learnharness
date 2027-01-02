"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightIcon, LibraryIcon, PlayIcon, PlusIcon, Share2Icon, UsersIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { stashOpeningPrompt } from "@/components/opening-prompt";
import { courseOpeningPrompt, createCourse, useCourses } from "./course-client";
import { formatMinutes } from "./lesson-kind";
import { useAccountsOn } from "@/components/groups/group-client";

/**
 * The Courses list (docs/archive/courses-plan.md): the phone's Courses tab and the
 * PC's /courses page. Each row shows progress and the next lesson; New
 * course asks for the subject and opens the planner.
 */
export function CoursesScreen({ phone = false }: { phone?: boolean }) {
	const router = useRouter();
	const { courses, error } = useCourses();
	const [creating, setCreating] = useState(false);
	const [subject, setSubject] = useState("");
	const [busy, setBusy] = useState(false);
	const [createError, setCreateError] = useState<string | null>(null);

	const create = async () => {
		const s = subject.trim();
		if (!s || busy) return;
		setBusy(true);
		setCreateError(null);
		try {
			const { chatId } = await createCourse(s);
			stashOpeningPrompt(chatId, courseOpeningPrompt(s));
			router.push(`/chat/${chatId}`);
		} catch (e) {
			setCreateError(e instanceof Error ? e.message : "Couldn't create the course.");
			setBusy(false);
		}
	};

	const accountsOn = useAccountsOn();
	const active = courses?.filter((c) => c.status !== "finished").length ?? 0;
	return (
		<div data-testid="courses-screen" className={cn("relative flex h-full min-w-0 flex-1 flex-col bg-background", !phone && "w-full")}>
			{!phone && <div aria-hidden="true" className="lh-aurora pointer-events-none absolute inset-x-0 top-0 h-80" />}
			<div className={cn("relative", phone ? "px-5 pt-4 pb-3" : "px-10 pt-14 pb-6")}>
			<div className={cn("flex items-end justify-between gap-4", !phone && "mx-auto w-full max-w-4xl")}>
				<div className="min-w-0">
					{!phone && <div className="lh-caption mb-2 flex items-center gap-1.5"><LibraryIcon className="size-3.5" />Library</div>}
					<h1 className={cn("font-title leading-tight", phone ? "text-[30px]" : "text-[34px]")}>Courses</h1>
					{!phone && courses && courses.length > 0 && <p className="mt-1.5 text-[14px] text-muted-foreground">{active} in progress · multi-week plans built around what you already know</p>}
				</div>
				{!creating && (
					<div className="mb-1 flex shrink-0 items-center gap-2">
					{accountsOn && (
						<button type="button" data-testid="courses-together" aria-label="Study together" onClick={() => router.push("/groups")}
							className={cn("lh-btn-quiet flex shrink-0 items-center gap-1.5 font-medium active:scale-95", phone ? "size-9 justify-center rounded-full" : "h-9 rounded-lg px-3 text-[13px]")}>
							<UsersIcon className="size-4 text-muted-foreground" />{!phone && "Study together"}
						</button>
					)}
					<button type="button" data-testid="courses-sharing" aria-label="Sharing" onClick={() => router.push("/share")}
						className={cn("lh-btn-quiet flex shrink-0 items-center gap-1.5 font-medium active:scale-95", phone ? "size-9 justify-center rounded-full" : "h-9 rounded-lg px-3 text-[13px]")}>
						<Share2Icon className="size-4 text-muted-foreground" />{!phone && "Sharing"}
					</button>
					<button type="button" data-testid="new-course" onClick={() => setCreating(true)}
						className={cn("lh-btn-accent flex shrink-0 items-center gap-1.5 font-medium active:scale-95", phone ? "h-9 rounded-full px-3.5 text-[14px]" : "h-9 rounded-lg px-3.5 text-[13px]")}>
						<PlusIcon className="size-4" strokeWidth={2.25} /> New course
					</button>
					</div>
				)}
			</div>
			</div>
			<div className={cn("relative min-h-0 flex-1 overflow-y-auto", phone ? "px-4 pb-[calc(70px+var(--lh-safe-bottom))] phone-land:pb-4" : "px-10 pb-12")}>
				<div className={cn(!phone && "mx-auto w-full max-w-4xl")}>
				{creating && (
					<form data-testid="new-course-form" className="lh-surface mb-4 space-y-3 rounded-2xl p-5 font-sans shadow-[var(--lh-shadow-md)]"
						onSubmit={(e) => { e.preventDefault(); void create(); }}>
						<label htmlFor="course-subject" className="block text-[15px] font-semibold tracking-[-0.01em]">What do you want to learn?</label>
						<input id="course-subject" data-testid="new-course-subject" autoFocus value={subject} onChange={(e) => setSubject(e.target.value)}
							placeholder="e.g. Transformers, Deep learning, Bayesian statistics" maxLength={200}
							className="h-11 w-full rounded-xl border border-[var(--lh-hairline)] bg-background px-3.5 text-base outline-none transition-shadow focus:border-[var(--lh-accent-line)] focus:ring-4 focus:ring-[var(--lh-accent-soft)]" />
						<p className="text-[13px] text-muted-foreground">The planner asks about your goal and checks what you know, researches the field, then builds the course for you to review.</p>
						{createError && <p role="alert" className="text-sm text-destructive">{createError}</p>}
						<div className="flex justify-end gap-2 pt-1">
							<button type="button" onClick={() => { setCreating(false); setSubject(""); }} className="h-9 rounded-lg px-3.5 text-[13px] font-medium text-muted-foreground hover:bg-foreground/[0.05]">Cancel</button>
							<button type="submit" data-testid="new-course-create" disabled={!subject.trim() || busy}
								className="lh-btn-accent h-9 rounded-lg px-4 text-[13px] font-medium disabled:opacity-50">{busy ? "Starting…" : "Start planning"}</button>
						</div>
					</form>
				)}
				{error && <p role="alert" className="px-1 py-4 font-sans text-sm text-destructive">{error}</p>}
				{courses && courses.length === 0 && !creating && (
					<div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-[var(--lh-hairline)] px-8 py-16 text-center text-muted-foreground">
						<span className="flex size-11 items-center justify-center rounded-xl bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]"><LibraryIcon className="size-5" /></span>
						<p className="text-[16px] font-semibold text-foreground">No courses yet</p>
						<p className="max-w-sm text-[13.5px]">A course is a full plan for a big subject, with lessons, readings, projects and tests, built around what you already know.</p>
					</div>
				)}
				<ul className={cn("grid gap-3", !phone && "grid-cols-2")}>
					{courses?.map((c) => {
						const pct = c.lessonsTotal ? Math.round((c.lessonsDone / c.lessonsTotal) * 100) : 0;
						const hue = courseHue(c.id);
						return (
							<li key={c.id}>
								<button type="button" data-testid="course-row" onClick={() => router.push(`/courses/${c.id}`)}
									className="group/course lh-surface relative flex w-full flex-col overflow-hidden rounded-2xl text-left font-sans transition-all hover:-translate-y-px hover:border-border hover:shadow-[var(--lh-shadow-md)] active:translate-y-0">
									<span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-24 opacity-70" style={{ background: `radial-gradient(80% 100% at 0% 0%, hsl(${hue} 80% 60% / 0.16), transparent 70%)` }} />
									<span className="relative flex items-start gap-3 px-4 pt-4">
										<span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-xl text-[17px] font-semibold text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.3),0_6px_16px_-6px_hsl(var(--h)_80%_50%/0.7)]"
											style={{ background: `linear-gradient(135deg, hsl(${hue} 75% 62%), hsl(${(hue + 40) % 360} 70% 48%))`, ["--h" as string]: hue }}>
											{c.title.trim().charAt(0).toUpperCase()}
										</span>
										<span className="min-w-0 flex-1">
											<span className="line-clamp-2 text-[15.5px] leading-snug font-semibold tracking-[-0.012em]">{c.title}</span>
											<span className="mt-1 flex items-center gap-2 text-[12px] text-muted-foreground">
												<span className={cn("lh-pill", c.status === "active" ? "lh-pill-accent" : c.status === "finished" ? "lh-pill-success" : "lh-pill-muted")}>{c.status === "active" && <span className="lh-pill-dot" />}{STATUS_LABEL[c.status]}</span>
												{c.lessonsTotal > 0 && <span className="font-mono tabular-nums">{c.lessonsDone}/{c.lessonsTotal} lessons · {formatMinutes(c.estMinutesTotal)}</span>}
											</span>
										</span>
										{c.lessonsTotal > 0 && <span className="shrink-0 font-mono text-[13px] font-medium tabular-nums text-foreground/90">{pct}%</span>}
									</span>
									{c.lessonsTotal > 0 && (
										<span className="relative mx-4 mt-3.5 block h-1.5 lh-progress-track">
											<span className="lh-progress-fill block h-full" style={{ width: `${Math.max(pct, 2)}%` }} />
										</span>
									)}
									<span className="relative mt-3.5 flex items-center gap-2.5 border-t border-[var(--lh-hairline)] bg-foreground/[0.02] px-4 py-2.5 text-[13px]">
										{c.next ? (<>
											<span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]"><PlayIcon className="size-2.5 fill-current" /></span>
											<span className="shrink-0 text-muted-foreground">Up next</span>
											<span className="min-w-0 flex-1 truncate font-medium">{c.next.title}</span>
										</>) : (
											<span className="min-w-0 flex-1 truncate text-muted-foreground">{c.status === "finished" ? "All lessons done" : "Planning…"}</span>
										)}
										<ArrowRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-hover/course:translate-x-0.5 group-hover/course:text-foreground" />
									</span>
								</button>
							</li>
						);
					})}
				</ul>
				</div>
			</div>
		</div>
	);
}

/** A stable hue per course (cover tile + glow), from its id. */
function courseHue(id: string): number {
	let h = 0;
	for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
	const palette = [258, 220, 190, 162, 330, 28, 285];
	return palette[h % palette.length]!;
}

export const STATUS_LABEL = { planning: "Planning", review: "Ready to start", active: "In progress", finished: "Finished" } as const;
