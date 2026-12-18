"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LibraryIcon, PlusIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { stashOpeningPrompt } from "@/components/opening-prompt";
import { courseOpeningPrompt, createCourse, useCourses } from "./course-client";
import { formatMinutes } from "./lesson-kind";

/**
 * The Courses list (docs/courses-plan.md): the phone's Courses tab and the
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

	return (
		<div data-testid="courses-screen" className={cn("flex h-full min-w-0 flex-1 flex-col bg-background", !phone && "mx-auto w-full max-w-3xl")}>
			<div className={cn("flex items-end justify-between", phone ? "px-5 pt-3 pb-2" : "px-8 pt-10 pb-4")}>
				<h1 className={cn("font-title leading-tight tracking-tight", phone ? "text-[32px]" : "text-4xl")}>Courses</h1>
				{!creating && (
					<button type="button" data-testid="new-course" onClick={() => setCreating(true)}
						className="mb-1 flex h-9 items-center gap-1.5 rounded-full bg-primary px-3.5 font-sans text-sm font-medium text-primary-foreground active:scale-95">
						<PlusIcon className="size-4" /> New course
					</button>
				)}
			</div>
			<div className={cn("min-h-0 flex-1 overflow-y-auto", phone ? "px-4 pb-[calc(70px+env(safe-area-inset-bottom))] phone-land:pb-4" : "px-8 pb-10")}>
				{creating && (
					<form data-testid="new-course-form" className="mb-4 space-y-2 rounded-2xl border border-border bg-card p-4 font-sans"
						onSubmit={(e) => { e.preventDefault(); void create(); }}>
						<label htmlFor="course-subject" className="block text-sm font-medium">What do you want to learn?</label>
						<input id="course-subject" data-testid="new-course-subject" autoFocus value={subject} onChange={(e) => setSubject(e.target.value)}
							placeholder="e.g. Transformers, Deep learning, Bayesian statistics" maxLength={200}
							className="h-11 w-full rounded-xl border border-border bg-background px-3 text-base outline-none focus:border-primary" />
						<p className="text-xs text-muted-foreground">The planner asks about your goal and checks what you know, researches the field, then builds the course for you to review.</p>
						{createError && <p role="alert" className="text-sm text-destructive">{createError}</p>}
						<div className="flex justify-end gap-2 pt-1">
							<button type="button" onClick={() => { setCreating(false); setSubject(""); }} className="h-9 rounded-full px-3.5 text-sm text-muted-foreground active:bg-accent">Cancel</button>
							<button type="submit" data-testid="new-course-create" disabled={!subject.trim() || busy}
								className="h-9 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy ? "Starting…" : "Start planning"}</button>
						</div>
					</form>
				)}
				{error && <p role="alert" className="px-1 py-4 font-sans text-sm text-destructive">{error}</p>}
				{courses && courses.length === 0 && !creating && (
					<div className="flex flex-col items-center gap-3 px-8 py-20 text-center text-muted-foreground">
						<LibraryIcon className="size-9 opacity-50" />
						<p className="font-sans text-[17px]">No courses yet.</p>
						<p className="max-w-sm font-sans text-sm text-muted-foreground/70">A course is a full plan for a big subject, with lessons, readings, projects and tests, built around what you already know.</p>
					</div>
				)}
				<ul className="space-y-2">
					{courses?.map((c) => {
						const pct = c.lessonsTotal ? Math.round((c.lessonsDone / c.lessonsTotal) * 100) : 0;
						return (
							<li key={c.id}>
								<button type="button" data-testid="course-row" onClick={() => router.push(`/courses/${c.id}`)}
									className="w-full rounded-2xl border border-border bg-card px-4 py-3 text-left font-sans transition-colors hover:bg-accent/40 active:bg-accent">
									<div className="flex items-baseline justify-between gap-3">
										<span className="min-w-0 truncate text-[17px] font-medium">{c.title}</span>
										<span className="shrink-0 text-xs uppercase tracking-wide text-muted-foreground">{STATUS_LABEL[c.status]}</span>
									</div>
									{c.lessonsTotal > 0 && (
										<>
											<div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
												<div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
											</div>
											<div className="mt-1.5 flex justify-between gap-3 text-xs text-muted-foreground">
												<span className="min-w-0 truncate">{c.next ? `Next: ${c.next.title}` : c.status === "finished" ? "All lessons done" : ""}</span>
												<span className="shrink-0 tabular-nums">{c.lessonsDone}/{c.lessonsTotal} · {formatMinutes(c.estMinutesTotal)}</span>
											</div>
										</>
									)}
								</button>
							</li>
						);
					})}
				</ul>
			</div>
		</div>
	);
}

export const STATUS_LABEL = { planning: "Planning", review: "Ready to start", active: "In progress", finished: "Finished" } as const;
