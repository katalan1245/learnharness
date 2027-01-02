"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRightIcon, CheckIcon, LayersIcon, LibraryIcon, TargetIcon, XIcon, ZapIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import {
	addDays,
	ALL_WEEKDAYS,
	DEFAULT_STUDY_DAYS,
	lessonUrl,
	planStateLine,
	WEEKDAY_SHORT,
	type PlanDay,
	type PlanItem,
	type StudyPlanView,
	type Weekday,
} from "@/src/core";

/**
 * The study plan on Progress (docs/study-plan.md): a goal, a date and the
 * study weekdays in; today's lessons, card review and weak-spot reviews,
 * the next days, and whether it's on track out. The schedule comes from the
 * server (src/core/study-plan.ts) with the Progress payload; this card only
 * shows it and edits the learner's choices.
 */

export const FLASHCARDS_REVIEW_HREF = "/plugins/flashcards/library";

export interface PlannableCourse { id: string; title: string; status: string; lessonsLeft: number; deadline?: string }

const dayDate = (day: string) => new Date(`${day}T12:00:00Z`);
export function planDayLabel(day: string, today: string): string {
	if (day === today) return "Today";
	if (day === addDays(today, 1)) return "Tomorrow";
	return dayDate(day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}
export const planDate = (day: string) => dayDate(day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Where an item opens. */
export function planItemHref(item: PlanItem): string {
	switch (item.kind) {
		case "lesson": return lessonUrl(item);
		case "cards": return FLASHCARDS_REVIEW_HREF;
		case "weak-spot": return item.courseId && item.lessonId ? lessonUrl({ courseId: item.courseId, lessonId: item.lessonId }) : `/exams/${encodeURIComponent(item.examId)}`;
	}
}

const STATE_PILL: Record<StudyPlanView["state"], string> = {
	on_track: "lh-pill-success",
	ahead: "lh-pill-success",
	done: "lh-pill-success",
	behind: "lh-pill-warning",
	too_tight: "lh-pill-warning",
	past_date: "lh-pill-warning",
};

function deviceTimeZone(): string | null {
	try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; }
}

export function StudyPlanCard({ plan, phone = false, onChanged }: { plan: StudyPlanView | null | undefined; phone?: boolean; onChanged?: () => void }) {
	const [editing, setEditing] = useState(false);
	if (editing) return <StudyPlanEditor plan={plan ?? null} phone={phone} onDone={(changed) => { setEditing(false); if (changed) onChanged?.(); }} />;
	if (!plan) {
		return (
			<section data-testid="study-plan" data-state="none" className="lh-surface rounded-2xl p-4">
				<div className="flex items-center gap-2">
					<TargetIcon className="size-4 shrink-0 text-[var(--lh-accent-ink)]" />
					<h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold tracking-[-0.01em]">Study plan</h2>
				</div>
				<div className={cn("mt-2 flex gap-3", phone ? "flex-col" : "items-center")}>
					<p className="min-w-0 flex-1 text-[13px] leading-snug text-muted-foreground">Give it a goal and a date, and it spreads your course lessons and reviews over the days you study, moving them when a day slips.</p>
					<button type="button" data-testid="study-plan-new" onClick={() => setEditing(true)}
						className="lh-btn-accent flex h-8 shrink-0 items-center justify-center gap-1 self-start rounded-lg px-3 text-[13px] font-medium">Make a study plan</button>
				</div>
			</section>
		);
	}
	return <StudyPlanSummary plan={plan} phone={phone} onEdit={() => setEditing(true)} />;
}

export function StudyPlanSummary({ plan, phone = false, onEdit }: { plan: StudyPlanView; phone?: boolean; onEdit?: () => void }) {
	const [today, ...upcoming] = plan.days;
	const title = plan.settings.goal || (plan.courses.length === 1 ? plan.courses[0]!.title : "Study plan");
	const facts = plan.state === "done"
		? [`Goal date ${planDate(plan.settings.targetDate)}`]
		: [
			`By ${planDate(plan.settings.targetDate)}`,
			plural(plan.lessonsLeft, "lesson") + " left",
			...(plan.state !== "past_date" && plan.minutesPerDay > 0 ? [`about ${plan.minutesPerDay} min a study day`] : []),
		];
	return (
		<section data-testid="study-plan" data-state={plan.state} className="lh-surface rounded-2xl p-4">
			<div className="flex items-center gap-2">
				<TargetIcon className="size-4 shrink-0 text-[var(--lh-accent-ink)]" />
				<h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold tracking-[-0.01em]">{title}</h2>
				<span data-testid="study-plan-state" className={cn("lh-pill shrink-0", STATE_PILL[plan.state])}>{planStateLine(plan)}</span>
				{onEdit && <button type="button" data-testid="study-plan-edit" onClick={onEdit} className="shrink-0 text-[12.5px] font-medium text-[var(--lh-accent-ink)] underline-offset-2 hover:underline">Change</button>}
			</div>
			<p data-testid="study-plan-facts" className="mt-1 text-[12.5px] text-muted-foreground">{facts.join(" · ")}</p>
			{plan.suggestedDate && (
				<p data-testid="study-plan-suggest" className="mt-1 text-[12.5px] text-muted-foreground">
					A date around {planDate(plan.suggestedDate)} would make it about an hour a study day.
				</p>
			)}
			{plan.courses.some((c) => c.missing) && <p className="mt-1 text-[12.5px] text-muted-foreground">A course in this plan was deleted. Change the plan to pick again.</p>}
			{today && (
				<div className={cn("mt-3 grid gap-3", !phone && upcoming.length > 0 && "grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]")}>
					<TodayList day={today} />
					{upcoming.length > 0 && plan.state !== "done" && <UpcomingList days={upcoming} today={plan.today} />}
				</div>
			)}
		</section>
	);
}

function TodayList({ day }: { day: PlanDay }) {
	const items = day.items;
	return (
		<div data-testid="study-plan-today" className="min-w-0">
			<div className="text-[12px] font-medium text-muted-foreground">Today</div>
			{items.length === 0 ? (
				<p className="mt-1 text-[13px] text-muted-foreground">{day.studyDay ? "Nothing left for today." : "A day off. Nothing planned."}</p>
			) : (
				<ul className="mt-1.5 space-y-1.5">
					{items.map((item) => <PlanItemRow key={itemKey(item)} item={item} />)}
				</ul>
			)}
		</div>
	);
}

const itemKey = (item: PlanItem) => item.kind === "lesson" ? `l:${item.courseId}:${item.lessonId}` : item.kind === "weak-spot" ? `w:${item.id}` : "cards";

function PlanItemRow({ item }: { item: PlanItem }) {
	const done = item.kind === "lesson" && item.done;
	const Icon = item.kind === "lesson" ? (done ? CheckIcon : LibraryIcon) : item.kind === "cards" ? LayersIcon : ZapIcon;
	const label = item.kind === "lesson" ? item.title : item.kind === "cards" ? (item.due ? `Review ${plural(item.due, "card")}` : "Review cards") : `Weak spot: ${item.title}`;
	const meta = item.kind === "lesson" ? `${item.courseTitle} · ${item.minutes} min` : item.kind === "cards" ? (item.minutes ? `about ${item.minutes} min` : "") : (item.detail ?? `about ${item.minutes} min`);
	return (
		<li>
			<Link href={planItemHref(item)} data-testid="study-plan-item" data-kind={item.kind} data-done={done || undefined}
				className="group/pi flex min-h-11 items-center gap-2.5 rounded-xl border border-[var(--lh-hairline)] px-3 py-2 active:bg-accent hover:bg-accent/60">
				<Icon className={cn("size-4 shrink-0", done ? "text-[var(--lh-success)]" : "text-[var(--lh-accent-ink)]")} />
				<span className="min-w-0 flex-1">
					<span className={cn("block truncate text-[13.5px] font-medium", done && "text-muted-foreground line-through")}>{label}</span>
					{meta && <span className="block truncate text-[12px] text-muted-foreground">{meta}</span>}
				</span>
				{!done && <ArrowRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-hover/pi:translate-x-0.5" />}
			</Link>
		</li>
	);
}

function UpcomingList({ days, today }: { days: PlanDay[]; today: string }) {
	return (
		<div data-testid="study-plan-upcoming" className="min-w-0">
			<div className="text-[12px] font-medium text-muted-foreground">Next days</div>
			<ul className="mt-1.5 divide-y divide-[var(--lh-hairline)]">
				{days.map((d) => {
					const lessons = d.items.filter((i): i is Extract<PlanItem, { kind: "lesson" }> => i.kind === "lesson");
					const extras = d.items.filter((i) => i.kind !== "lesson");
					const text = !d.studyDay ? "Day off"
						: lessons.length ? lessons.map((l) => l.title).join(", ")
						: extras.length ? "Reviews only" : "Nothing planned";
					return (
						<li key={d.day} data-testid="study-plan-day" className="flex items-baseline gap-2 py-1.5 text-[13px] first:pt-0">
							<span className="w-[5.5rem] shrink-0 text-[12px] text-muted-foreground">{planDayLabel(d.day, today)}</span>
							<span className={cn("min-w-0 flex-1 truncate", !d.studyDay && "text-muted-foreground")}>{text}</span>
							{d.lessonMinutes > 0 && <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-muted-foreground">{d.lessonMinutes}m</span>}
						</li>
					);
				})}
			</ul>
		</div>
	);
}

// ─── Editor ──────────────────────────────────────────────────────────────────

function localToday(): string {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function StudyPlanEditor({ plan, phone = false, onDone }: { plan: StudyPlanView | null; phone?: boolean; onDone: (changed: boolean) => void }) {
	const [courses, setCourses] = useState<PlannableCourse[] | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [goal, setGoal] = useState(plan?.settings.goal ?? "");
	const [picked, setPicked] = useState<string[]>(plan?.settings.courseIds ?? []);
	const [date, setDate] = useState(plan?.settings.targetDate ?? "");
	const [days, setDays] = useState<Weekday[]>(plan?.settings.studyDays ?? [...DEFAULT_STUDY_DAYS]);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [isNew] = useState(() => !plan);

	useEffect(() => {
		let live = true;
		fetch("/api/study-plan", { cache: "no-store" }).then(async (res) => {
			const body = await res.json().catch(() => ({})) as { courses?: PlannableCourse[]; error?: string };
			if (!live) return;
			if (!res.ok) { setLoadError(body.error || `Request failed (${res.status})`); return; }
			const list = body.courses ?? [];
			setCourses(list);
			// A new plan: one course preselected, with its deadline as the date.
			if (isNew && list.length === 1) {
				setPicked([list[0]!.id]);
				if (list[0]!.deadline && list[0]!.deadline >= localToday()) setDate(list[0]!.deadline);
			}
		}, () => { if (live) setLoadError("Couldn't load your courses."); });
		return () => { live = false; };
	}, [isNew]);

	const toggleCourse = (id: string) => setPicked((p) => {
		const next = p.includes(id) ? p.filter((x) => x !== id) : [...p, id];
		if (!date && next.length === 1) {
			const deadline = courses?.find((c) => c.id === next[0])?.deadline;
			if (deadline && deadline >= localToday()) setDate(deadline);
		}
		return next;
	});
	const toggleDay = (d: Weekday) => setDays((p) => (p.includes(d) ? p.filter((x) => x !== d) : [...p, d].sort() as Weekday[]));
	const valid = picked.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= localToday() && days.length > 0;

	const save = async () => {
		if (!valid || busy) return;
		setBusy(true); setError(null);
		try {
			const res = await fetch("/api/study-plan", {
				method: "PUT", headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ goal: goal.trim(), courseIds: picked, targetDate: date, studyDays: days, timeZone: deviceTimeZone() }),
			});
			const body = await res.json().catch(() => ({})) as { error?: string };
			if (!res.ok) { setError(body.error || `Request failed (${res.status})`); return; }
			onDone(true);
		} catch {
			setError("Couldn't save. Check your connection and try again.");
		} finally {
			setBusy(false);
		}
	};
	const remove = async () => {
		if (busy) return;
		setBusy(true); setError(null);
		try {
			const res = await fetch("/api/study-plan", { method: "DELETE" });
			if (!res.ok) { setError(`Request failed (${res.status})`); return; }
			onDone(true);
		} catch {
			setError("Couldn't remove it. Check your connection and try again.");
		} finally {
			setBusy(false);
		}
	};

	const field = "h-10 w-full rounded-lg border border-border bg-background px-3 text-base outline-none focus:border-primary md:h-9 md:text-sm";
	return (
		<section data-testid="study-plan-editor" className="lh-surface rounded-2xl p-4">
			<form onSubmit={(e) => { e.preventDefault(); void save(); }} className="space-y-3.5">
				<div className="flex items-center gap-2">
					<TargetIcon className="size-4 shrink-0 text-[var(--lh-accent-ink)]" />
					<h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold tracking-[-0.01em]">{plan ? "Change study plan" : "New study plan"}</h2>
					<button type="button" onClick={() => onDone(false)} aria-label="Cancel" className="flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-accent active:bg-accent"><XIcon className="size-4" /></button>
				</div>

				<div>
					<label htmlFor="study-plan-goal" className="text-[12.5px] font-medium text-muted-foreground">Goal (optional)</label>
					<input id="study-plan-goal" data-testid="study-plan-goal" value={goal} maxLength={200} onChange={(e) => setGoal(e.target.value)}
						placeholder="Ready for my ML interview" className={cn(field, "mt-1")} />
				</div>

				<fieldset>
					<legend className="text-[12.5px] font-medium text-muted-foreground">Courses</legend>
					{loadError ? <p role="alert" className="mt-1 text-[13px] text-destructive">{loadError}</p>
						: !courses ? <p className="mt-1 text-[13px] text-muted-foreground">Loading your courses…</p>
						: courses.length === 0 ? (
							<p className="mt-1 text-[13px] text-muted-foreground">
								A plan is built from your courses, and you don&apos;t have one with a plan yet. <Link href="/courses" className="font-medium text-[var(--lh-accent-ink)] underline-offset-2 hover:underline">Plan a course first</Link>.
							</p>
						) : (
							<div className="mt-1.5 flex flex-wrap gap-1.5">
								{courses.map((c) => {
									const on = picked.includes(c.id);
									return (
										<button key={c.id} type="button" data-testid="study-plan-course" aria-pressed={on} onClick={() => toggleCourse(c.id)}
											className={cn("flex min-h-9 max-w-full items-center gap-1.5 rounded-full border px-3 text-[13px]", on ? "border-[color-mix(in_oklab,var(--lh-accent)_40%,transparent)] bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]" : "border-border text-foreground hover:bg-accent")}>
											{on && <CheckIcon className="size-3.5 shrink-0" />}
											<span className="truncate">{c.title}</span>
											<span className="shrink-0 text-[11.5px] text-muted-foreground">{plural(c.lessonsLeft, "lesson")} left</span>
										</button>
									);
								})}
							</div>
						)}
				</fieldset>

				<div className={cn("grid gap-3.5", !phone && "grid-cols-[12rem_minmax(0,1fr)]")}>
					<div>
						<label htmlFor="study-plan-date" className="text-[12.5px] font-medium text-muted-foreground">Finish by</label>
						<input id="study-plan-date" data-testid="study-plan-date" type="date" min={localToday()} value={date} onChange={(e) => setDate(e.target.value)} className={cn(field, "mt-1")} />
					</div>
					<fieldset>
						<legend className="text-[12.5px] font-medium text-muted-foreground">Study days</legend>
						<div className="mt-1 flex gap-1">
							{ALL_WEEKDAYS.map((d) => {
								const on = days.includes(d);
								return (
									<button key={d} type="button" data-testid="study-plan-weekday" aria-pressed={on} aria-label={WEEKDAY_SHORT[d]} onClick={() => toggleDay(d)}
										className={cn("flex h-10 min-w-0 flex-1 items-center justify-center rounded-lg border text-[12.5px] font-medium md:h-9", on ? "border-transparent bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]" : "border-border text-muted-foreground hover:bg-accent")}>
										{phone ? WEEKDAY_SHORT[d].slice(0, 2) : WEEKDAY_SHORT[d]}
									</button>
								);
							})}
						</div>
					</fieldset>
				</div>

				{error && <p role="alert" className="text-[13px] text-destructive">{error}</p>}
				<div className="flex flex-wrap items-center gap-2">
					<button type="submit" data-testid="study-plan-save" disabled={!valid || busy} className="lh-btn-accent h-9 rounded-lg px-4 text-[13px] font-medium disabled:opacity-50">{plan ? "Save" : "Make plan"}</button>
					<button type="button" onClick={() => onDone(false)} className="lh-btn-quiet h-9 rounded-lg px-4 text-[13px] font-medium">Cancel</button>
					{plan && <button type="button" data-testid="study-plan-remove" disabled={busy} onClick={() => void remove()} className="ml-auto h-9 rounded-lg px-3 text-[13px] font-medium text-muted-foreground hover:text-destructive">Remove plan</button>}
				</div>
			</form>
		</section>
	);
}
