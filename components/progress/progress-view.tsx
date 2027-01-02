"use client";

import Link from "next/link";
import { ArrowRightIcon, CalendarDaysIcon, ClockIcon, FlameIcon, LayersIcon, LibraryIcon, NetworkIcon, SparklesIcon, TrophyIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import {
	calendarLevel,
	formatStudyTime,
	STREAK_DAY_SECONDS,
	type CalendarDay,
	type ProgressPayload,
	type ProgressTopic,
	type WeeklySummary,
} from "@/src/core";
import { StudyPlanCard } from "./study-plan-card";

/**
 * The Progress dashboard (docs/archive/night-plan.md, group C): streaks, study
 * time, the 12-week calendar, cards, courses, the topics that grew, and the
 * week's summary. Pure presentation over the /api/progress payload: the
 * PC's /progress page and the top of the phone's Activity tab both render it.
 */

/** The Flashcards review (the plugin's library view). */
export const FLASHCARDS_HREF = "/plugins/flashcards/library";

const dayDate = (day: string) => new Date(`${day}T12:00:00Z`);
export function formatDay(day: string, options: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }): string {
	return dayDate(day).toLocaleDateString(undefined, { ...options, timeZone: "UTC" });
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function ProgressView({ progress, phone = false, onChanged }: { progress: ProgressPayload; phone?: boolean; onChanged?: () => void }) {
	const { streak } = progress;
	const todayLeft = Math.max(0, STREAK_DAY_SECONDS - progress.todaySeconds);
	return (
		<div data-testid="progress-view" className="space-y-3 font-sans">
			<StudyPlanCard plan={progress.studyPlan} phone={phone} onChanged={onChanged} />
			<div className={cn("grid gap-3", phone ? "grid-cols-2" : "grid-cols-4")}>
				<StatTile testid="progress-streak" icon={FlameIcon} label="Current streak" value={plural(streak.current, "day")}
					hint={streak.todayCounts ? "Today counts" : streak.current > 0 ? "Study 10 min today to keep it" : "10 min a day starts one"} accent />
				<StatTile testid="progress-best" icon={TrophyIcon} label="Best streak" value={plural(streak.best, "day")} hint="Days with 10+ min in a row" />
				<StatTile testid="progress-today" icon={ClockIcon} label="Today" value={formatStudyTime(progress.todaySeconds)}
					hint={todayLeft > 0 ? `${Math.ceil(todayLeft / 60)} min to a streak day` : "A streak day"}
					meter={Math.min(1, progress.todaySeconds / STREAK_DAY_SECONDS)} />
				<StatTile testid="progress-week" icon={CalendarDaysIcon} label="This week" value={formatStudyTime(progress.weekSeconds)} hint={`Since ${formatDay(progress.week.weekStart, { weekday: "short", day: "numeric", month: "short" })}`} />
			</div>
			<div className={cn("grid gap-3", !phone && "grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]")}>
				<Card testid="progress-calendar" title="Last 12 weeks" icon={CalendarDaysIcon}>
					<StudyCalendar weeks={progress.calendar} />
				</Card>
				<WeekSummaryCard week={progress.week} />
			</div>
			<div className={cn("grid gap-3", !phone && "grid-cols-2")}>
				<FlashcardsCard flashcards={progress.flashcards} />
				<TopicsCard topics={progress.topics} />
			</div>
			<CoursesCard courses={progress.courses} finished={progress.lessonsFinishedThisWeek} />
		</div>
	);
}

function Card({ title, icon: Icon, action, children, testid, className }: { title: string; icon: React.ComponentType<{ className?: string }>; action?: React.ReactNode; children: React.ReactNode; testid?: string; className?: string }) {
	return (
		<section data-testid={testid} className={cn("lh-surface rounded-2xl p-4", className)}>
			<div className="mb-3 flex items-center gap-2">
				<Icon className="size-4 shrink-0 text-[var(--lh-accent-ink)]" />
				<h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold tracking-[-0.01em]">{title}</h2>
				{action}
			</div>
			{children}
		</section>
	);
}

function StatTile({ icon: Icon, label, value, hint, meter, accent = false, testid }: { icon: React.ComponentType<{ className?: string }>; label: string; value: string; hint: string; meter?: number; accent?: boolean; testid?: string }) {
	return (
		<div data-testid={testid} className="lh-surface relative overflow-hidden rounded-2xl px-4 py-3.5">
			{accent && <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(90%_120%_at_0%_0%,var(--lh-accent-soft),transparent_70%)]" />}
			<div className="relative flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
				<Icon className={cn("size-3.5", accent && "text-[var(--lh-accent-ink)]")} />{label}
			</div>
			<div className="relative mt-1 font-title text-[26px] leading-tight tracking-tight tabular-nums">{value}</div>
			{meter !== undefined && (
				<div className="relative mt-1.5 h-1 lh-progress-track" role="progressbar" aria-label="Toward a streak day" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(meter * 100)}>
					<div className="lh-progress-fill h-full" style={{ width: `${Math.max(meter * 100, meter > 0 ? 3 : 0)}%` }} />
				</div>
			)}
			<div className="relative mt-1.5 text-[12px] leading-snug text-muted-foreground">{hint}</div>
		</div>
	);
}

// ─── Calendar ────────────────────────────────────────────────────────────────

const LEVEL_FILL = [
	"bg-foreground/[0.07]",
	"bg-[color-mix(in_oklab,var(--lh-accent)_28%,transparent)]",
	"bg-[color-mix(in_oklab,var(--lh-accent)_55%,transparent)]",
	"bg-[color-mix(in_oklab,var(--lh-accent)_78%,transparent)]",
	"bg-[var(--lh-accent)]",
] as const;
const WEEKDAYS = ["Mon", "", "Wed", "", "Fri", "", "Sun"];

export function calendarCellLabel(cell: CalendarDay): string {
	const when = formatDay(cell.day);
	if (cell.future) return when;
	return `${when}: ${formatStudyTime(cell.seconds)}${cell.seconds >= STREAK_DAY_SECONDS ? ", a streak day" : ""}`;
}

export function StudyCalendar({ weeks }: { weeks: CalendarDay[][] }) {
	return (
		<div className="flex flex-col gap-2">
			<div className="flex gap-1.5">
				<div aria-hidden="true" className="grid w-7 shrink-0 grid-rows-[auto_repeat(7,minmax(0,1fr))] gap-[3px] text-[10.5px] leading-none text-muted-foreground">
					<span className="h-3" />
					{WEEKDAYS.map((d, i) => <span key={i} className="flex items-center">{d}</span>)}
				</div>
				<div role="table" aria-label="Study time per day, last 12 weeks" className="grid min-w-0 flex-1 grid-flow-col gap-[3px]" style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` }}>
					{weeks.map((week, w) => {
						const first = week[0]!;
						const monthStart = week.find((c) => c.day.endsWith("-01"));
						const label = w === 0 ? formatDay(first.day, { month: "short" }) : monthStart ? formatDay(monthStart.day, { month: "short" }) : "";
						return (
							<div key={first.day} role="row" className="grid grid-rows-[auto_repeat(7,minmax(0,1fr))] gap-[3px]">
								<span aria-hidden="true" className="h-3 overflow-visible text-[10.5px] leading-none whitespace-nowrap text-muted-foreground">{label}</span>
								{week.map((cell) => (
									<span key={cell.day} role="cell" title={calendarCellLabel(cell)} aria-label={calendarCellLabel(cell)} data-level={cell.future ? undefined : calendarLevel(cell.seconds)}
										className={cn("block aspect-square w-full max-w-6 rounded-[4px]", cell.future ? "border border-dashed border-[var(--lh-hairline)]" : LEVEL_FILL[calendarLevel(cell.seconds)])} />
								))}
							</div>
						);
					})}
				</div>
			</div>
			<div className="flex flex-wrap items-center justify-between gap-2 pl-8 text-[11.5px] text-muted-foreground">
				<span>10+ min makes a streak day</span>
				<span className="flex items-center gap-1" aria-hidden="true">
					Less
					{LEVEL_FILL.map((fill, i) => <span key={i} className={cn("size-2.5 rounded-[3px]", fill)} />)}
					More
				</span>
			</div>
		</div>
	);
}

// ─── Week summary ────────────────────────────────────────────────────────────

export function WeekSummaryCard({ week }: { week: WeeklySummary }) {
	const rows: Array<[string, string]> = [
		["Time studied", formatStudyTime(week.seconds)],
		["Streak", plural(week.streak, "day")],
		["Lessons finished", String(week.lessonsFinished)],
		["Cards reviewed", String(week.cardsReviewed)],
	];
	return (
		<Card testid="progress-week-summary" title="This week" icon={SparklesIcon}
			action={<span className="shrink-0 text-[12px] text-muted-foreground">{formatDay(week.weekStart, { day: "numeric", month: "short" })} – {formatDay(week.weekEnd, { day: "numeric", month: "short" })}</span>}>
			<dl className="grid grid-cols-2 gap-x-4 gap-y-3">
				{rows.map(([k, v]) => (
					<div key={k} className="min-w-0">
						<dt className="text-[12px] text-muted-foreground">{k}</dt>
						<dd className="text-[17px] font-semibold tabular-nums tracking-[-0.01em]">{v}</dd>
					</div>
				))}
			</dl>
			<div className="mt-3 border-t border-[var(--lh-hairline)] pt-3">
				<div className="text-[12px] text-muted-foreground">Topics that grew</div>
				{week.topics.length ? (
					<ul className="mt-1.5 flex flex-wrap gap-1.5">
						{week.topics.slice(0, 3).map((t) => <li key={t.id} className="lh-pill lh-pill-accent max-w-full"><span className="truncate">{t.label}</span></li>)}
					</ul>
				) : <p className="mt-1 text-[13px] text-muted-foreground">None yet this week.</p>}
			</div>
		</Card>
	);
}

// ─── Cards, topics, courses ──────────────────────────────────────────────────

function FlashcardsCard({ flashcards }: { flashcards: ProgressPayload["flashcards"] }) {
	return (
		<Card testid="progress-flashcards" title="Flashcards" icon={LayersIcon}
			action={flashcards && flashcards.due > 0 ? (
				<Link href={FLASHCARDS_HREF} data-testid="progress-review" className="lh-btn-accent flex h-7 shrink-0 items-center gap-1 rounded-lg px-2.5 text-[12.5px] font-medium">Review<ArrowRightIcon className="size-3.5" /></Link>
			) : undefined}>
			{!flashcards ? (
				<p className="text-[13px] text-muted-foreground">Turn on the Flashcards plugin to see your cards here.</p>
			) : (
				<dl className="grid grid-cols-3 gap-3">
					<div>
						<dt className="text-[12px] text-muted-foreground">Due now</dt>
						<dd className="text-[22px] font-semibold tabular-nums">{flashcards.due}</dd>
						{flashcards.due > 0 && <dd className="text-[12px] text-muted-foreground">about {flashcards.dueMinutes} min</dd>}
					</div>
					<div>
						<dt className="text-[12px] text-muted-foreground">Reviewed today</dt>
						<dd className="text-[22px] font-semibold tabular-nums">{flashcards.reviewedToday}</dd>
					</div>
					<div>
						<dt className="text-[12px] text-muted-foreground">This week</dt>
						<dd className="text-[22px] font-semibold tabular-nums">{flashcards.reviewedThisWeek}</dd>
					</div>
				</dl>
			)}
		</Card>
	);
}

function TopicsCard({ topics }: { topics: ProgressTopic[] }) {
	const max = Math.max(1, ...topics.map((t) => t.added));
	return (
		<Card testid="progress-topics" title="Topics that grew this week" icon={NetworkIcon}>
			{topics.length === 0 ? (
				<p className="text-[13px] text-muted-foreground">New ideas from your sessions and notes show up here.</p>
			) : (
				<ul className="space-y-2">
					{topics.map((t) => (
						<li key={t.id} className="text-[13px]">
							<div className="flex items-baseline gap-2">
								<span className="min-w-0 flex-1 truncate">{t.label}</span>
								<span className="shrink-0 font-mono text-[12px] tabular-nums text-muted-foreground">+{t.added}</span>
							</div>
							<div aria-hidden="true" className="mt-1 h-1 lh-progress-track"><div className="lh-progress-fill h-full" style={{ width: `${(t.added / max) * 100}%` }} /></div>
						</li>
					))}
				</ul>
			)}
		</Card>
	);
}

function CoursesCard({ courses, finished }: { courses: ProgressPayload["courses"]; finished: number }) {
	return (
		<Card testid="progress-courses" title="Courses" icon={LibraryIcon}
			action={<span className="shrink-0 text-[12px] text-muted-foreground">{plural(finished, "lesson")} finished this week</span>}>
			{courses.length === 0 ? (
				<p className="text-[13px] text-muted-foreground">Start a course to follow its progress here.</p>
			) : (
				<ul className="divide-y divide-[var(--lh-hairline)]">
					{courses.map((c) => {
						const pct = Math.round((c.lessonsDone / c.lessonsTotal) * 100);
						return (
							<li key={c.id}>
								<Link href={`/courses/${c.id}`} data-testid="progress-course" className="group/pc flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
									<span className="min-w-0 flex-1">
										<span className="flex items-baseline gap-2">
											<span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{c.title}</span>
											<span className="shrink-0 font-mono text-[12px] tabular-nums text-muted-foreground">{c.lessonsDone}/{c.lessonsTotal}</span>
										</span>
										<span className="mt-1.5 block h-1.5 lh-progress-track"><span className="lh-progress-fill block h-full" style={{ width: `${Math.max(pct, pct > 0 ? 2 : 0)}%` }} /></span>
										<span className="mt-1 flex gap-2 text-[12px] text-muted-foreground">
											<span className="min-w-0 flex-1 truncate">{c.next ? `Up next: ${c.next.title}` : c.status === "finished" ? "All lessons done" : ""}</span>
											{c.doneThisWeek > 0 && <span className="shrink-0">+{c.doneThisWeek} this week</span>}
										</span>
									</span>
									<ArrowRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-hover/pc:translate-x-0.5" />
								</Link>
							</li>
						);
					})}
				</ul>
			)}
		</Card>
	);
}
