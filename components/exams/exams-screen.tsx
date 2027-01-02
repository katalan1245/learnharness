"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRightIcon, CheckIcon, ClipboardCheckIcon, PlusIcon, TargetIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { DEFAULT_EXAM_MINUTES, DEFAULT_EXAM_QUESTIONS, EXAM_MINUTES, EXAM_QUESTION_COUNTS, type ExamSummary, type WeakSpot } from "@/src/core";
import { usePhone } from "@/components/phone/use-phone";
import { changeExam, createExam, sourceLabel, useExams, type ExamSources } from "./exam-client";
import { ExamShell } from "./exam-shell";

/** The place a weak spot sends you to review it: its lesson, else its exam. */
export function weakSpotHref(spot: WeakSpot): string {
	if (spot.courseId && spot.lessonIds?.length) return `/courses/${encodeURIComponent(spot.courseId)}?lesson=${encodeURIComponent(spot.lessonIds[0]!)}`;
	return `/exams/${encodeURIComponent(spot.examId)}`;
}

const STATUS: Record<ExamSummary["status"], string> = {
	generating: "Writing…", ready: "Not started", in_progress: "In progress", grading: "Marking…", graded: "Marked", failed: "Needs a retry",
};

function day(iso: string): string {
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** /exams: new exam, open weak spots, past exams (docs/exams.md). */
export function ExamsScreen() {
	const phone = usePhone();
	const router = useRouter();
	const search = useSearchParams();
	const { list, error } = useExams();
	const preset = search?.get("course") ?? null;
	const [creating, setCreating] = useState(!!preset);
	const open = list?.weakSpots.filter((s) => !s.resolvedAt) ?? [];
	const back = () => router.push(phone ? "/?tab=activity" : "/progress");

	return (
		<ExamShell phone={phone} title="Exams" onBack={back} testid="exams-screen">
			<div className={cn("font-sans", phone ? "px-4 pt-4 pb-[calc(24px+env(safe-area-inset-bottom))]" : "px-8 pt-14 pb-12")}>
				<div className="flex items-end justify-between gap-4">
					<div className="min-w-0">
						{!phone && <div className="lh-caption mb-2 flex items-center gap-1.5"><ClipboardCheckIcon className="size-3.5" />Study</div>}
						{!phone && <h1 className="font-title text-[34px] leading-tight">Exams</h1>}
						<p className={cn("text-[14px] text-muted-foreground", !phone && "mt-1.5")}>A timed test on a course or a paper, marked by your tutor, with the weak spots it finds.</p>
					</div>
					{!creating && (
						<button type="button" data-testid="new-exam" onClick={() => setCreating(true)}
							className={cn("lh-btn-accent mb-1 flex shrink-0 items-center gap-1.5 font-medium active:scale-95", phone ? "h-9 rounded-full px-3.5 text-[14px]" : "h-9 rounded-lg px-3.5 text-[13px]")}>
							<PlusIcon className="size-4" strokeWidth={2.25} /> New exam
						</button>
					)}
				</div>

				{creating && list && <NewExamForm sources={list.sources} presetCourse={preset} onCancel={() => setCreating(false)} onCreated={(id) => router.push(`/exams/${id}`)} />}
				{error && <p role="alert" className="py-4 text-sm text-destructive">{error}</p>}
				{!list && !error && <p className="py-4 text-sm text-muted-foreground">Loading…</p>}

				{open.length > 0 && (
					<section className="mt-7" data-testid="weak-spots">
						<h2 className="mb-2.5 flex items-center gap-2 px-1 text-[15px] font-semibold tracking-[-0.01em]"><TargetIcon className="size-4 text-[var(--lh-accent-ink)]" />Weak spots to review <span className="font-mono text-[12px] font-normal text-muted-foreground">{open.length}</span></h2>
						<WeakSpotList spots={open} onOpen={(href) => router.push(href)} />
					</section>
				)}

				{list && (
					<section className="mt-7">
						<h2 className="mb-2.5 px-1 text-[15px] font-semibold tracking-[-0.01em]">Your exams</h2>
						{list.exams.length === 0 ? (
							<div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-[var(--lh-hairline)] px-8 py-12 text-center text-muted-foreground">
								<span className="flex size-11 items-center justify-center rounded-xl bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]"><ClipboardCheckIcon className="size-5" /></span>
								<p className="text-[16px] font-semibold text-foreground">No exams yet</p>
								<p className="max-w-sm text-[13.5px]">{list.sources.courses.length || list.sources.papers.length ? "Start one on a course you're taking or a paper you've read." : "Plan a course or read a paper first, then test yourself on it here."}</p>
							</div>
						) : (
							<ul className="divide-y divide-[var(--lh-hairline)] overflow-hidden rounded-2xl lh-surface">
								{list.exams.map((e) => (
									<li key={e.id}>
										<button type="button" data-testid="exam-row" onClick={() => router.push(`/exams/${e.id}`)}
											className="group/exam flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-foreground/[0.03] active:bg-foreground/[0.05]">
											<ScoreBadge summary={e} />
											<span className="min-w-0 flex-1">
												<span className="block truncate text-[14px] font-medium">{e.source.title}</span>
												<span className="block truncate text-[12px] text-muted-foreground">{sourceLabel(e.source)} · {day(e.createdAt)} · {e.questionCount} questions · {e.minutes} min{e.weakSpots ? ` · ${e.weakSpots} weak spot${e.weakSpots === 1 ? "" : "s"}` : ""}</span>
											</span>
											<span className={cn("lh-pill shrink-0", e.status === "graded" ? "lh-pill-success" : e.status === "failed" ? "lh-pill-muted" : "lh-pill-accent")}>{STATUS[e.status]}</span>
											<ArrowRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-hover/exam:translate-x-0.5" />
										</button>
									</li>
								))}
							</ul>
						)}
					</section>
				)}
			</div>
		</ExamShell>
	);
}

function ScoreBadge({ summary }: { summary: ExamSummary }) {
	const s = summary.score;
	return (
		<span className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl border border-[var(--lh-hairline)] font-mono text-[13px] font-semibold tabular-nums",
			s === undefined ? "text-muted-foreground" : s >= 80 ? "bg-[color-mix(in_oklab,var(--lh-success)_14%,transparent)] text-[var(--lh-success)]" : s >= 50 ? "bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]" : "bg-[color-mix(in_oklab,var(--destructive)_12%,transparent)] text-destructive")}>
			{s === undefined ? "–" : `${s}`}
		</span>
	);
}

/** Open weak spots: what's missing, a way to review it, and Got it. */
export function WeakSpotList({ spots, onOpen, showResolved = false }: { spots: WeakSpot[]; onOpen: (href: string) => void; showResolved?: boolean }) {
	const [busy, setBusy] = useState<string | null>(null);
	const toggle = async (s: WeakSpot) => {
		setBusy(s.id);
		try { await changeExam(s.examId, { action: "resolve-spot", spotId: s.id, ...(s.resolvedAt ? { reopen: true } : {}) }); } catch { /* the list refetches */ } finally { setBusy(null); }
	};
	return (
		<ul className="space-y-2">
			{spots.map((s) => (
				<li key={s.id} data-testid="weak-spot" data-resolved={s.resolvedAt ? "true" : undefined} className={cn("lh-surface rounded-2xl px-4 py-3", s.resolvedAt && "opacity-70")}>
					<p className={cn("text-[14px] font-semibold", s.resolvedAt && "line-through decoration-muted-foreground/60")}>{s.title}</p>
					<p className="mt-0.5 text-[13.5px] leading-relaxed text-muted-foreground">{s.detail}</p>
					<div className="mt-2.5 flex flex-wrap gap-2">
						{s.courseId && s.lessonIds?.length ? (
							<button type="button" onClick={() => onOpen(weakSpotHref(s))} className="lh-btn-accent h-8 rounded-lg px-3 text-[12.5px] font-medium">Review the lesson</button>
						) : !showResolved ? (
							<button type="button" onClick={() => onOpen(weakSpotHref(s))} className="lh-btn-quiet h-8 rounded-lg px-3 text-[12.5px] font-medium">See the exam</button>
						) : null}
						<button type="button" data-testid="weak-spot-resolve" disabled={busy === s.id} onClick={() => void toggle(s)}
							className="lh-btn-quiet flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium disabled:opacity-50">
							{s.resolvedAt ? "Not yet" : <><CheckIcon className="size-3.5" />Got it</>}
						</button>
					</div>
				</li>
			))}
		</ul>
	);
}

function Segmented<T extends number>({ label, values, value, onChange, format }: { label: string; values: readonly T[]; value: T; onChange: (v: T) => void; format: (v: T) => string }) {
	return (
		<div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
			{values.map((v) => (
				<button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onChange(v)}
					className={cn("h-9 min-w-[3.25rem] rounded-lg border px-3 text-[13px] font-medium tabular-nums transition-colors",
						v === value ? "border-[var(--lh-accent-line)] bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]" : "border-[var(--lh-hairline)] text-muted-foreground hover:text-foreground")}>
					{format(v)}
				</button>
			))}
		</div>
	);
}

/** "course:<id>", "module:<courseId>:<moduleId>" or "paper:<path>". */
type SourceKey = string;

function NewExamForm({ sources, presetCourse, onCancel, onCreated }: { sources: ExamSources; presetCourse: string | null; onCancel: () => void; onCreated: (id: string) => void }) {
	const options = useMemo(() => {
		const out: Array<{ key: SourceKey; label: string; group: string }> = [];
		for (const c of sources.courses) {
			out.push({ key: `course:${c.id}`, label: `${c.title} (whole course)`, group: "Courses" });
			c.modules.forEach((m, i) => out.push({ key: `module:${c.id}:${m.id}`, label: `${c.title} · ${i + 1}. ${m.title}`, group: "Courses" }));
		}
		for (const p of sources.papers) out.push({ key: `paper:${p.path}`, label: p.name.replace(/\.pdf$/i, ""), group: "Papers" });
		return out;
	}, [sources]);
	const initial = presetCourse && options.some((o) => o.key === `course:${presetCourse}`) ? `course:${presetCourse}` : options[0]?.key ?? "";
	const [key, setKey] = useState<SourceKey>(initial);
	useEffect(() => { if (!key && options[0]) setKey(options[0].key); }, [key, options]);
	const [count, setCount] = useState<number>(DEFAULT_EXAM_QUESTIONS);
	const [minutes, setMinutes] = useState<number>(DEFAULT_EXAM_MINUTES);
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState<string | null>(null);

	const submit = async () => {
		if (!key || busy) return;
		setBusy(true); setErr(null);
		const [kind, ...rest] = key.split(":");
		const source = kind === "paper" ? { kind: "paper" as const, path: rest.join(":") }
			: kind === "module" ? { kind: "course" as const, courseId: rest[0]!, moduleId: rest.slice(1).join(":") }
			: { kind: "course" as const, courseId: rest.join(":") };
		try { onCreated((await createExam(source, count, minutes)).id); }
		catch (e) { setErr(e instanceof Error ? e.message : "Couldn't start the exam."); setBusy(false); }
	};

	const groups = [...new Set(options.map((o) => o.group))];
	return (
		<form data-testid="new-exam-form" className="lh-surface mt-5 space-y-4 rounded-2xl p-5 shadow-[var(--lh-shadow-md)]" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
			<div className="space-y-1.5">
				<label htmlFor="exam-source" className="block text-[15px] font-semibold tracking-[-0.01em]">What's it on?</label>
				{options.length ? (
					<select id="exam-source" data-testid="new-exam-source" value={key} onChange={(e) => setKey(e.target.value)}
						className="h-11 w-full rounded-xl border border-[var(--lh-hairline)] bg-background px-3 text-base outline-none focus:border-[var(--lh-accent-line)] focus:ring-4 focus:ring-[var(--lh-accent-soft)]">
						{groups.map((g) => <optgroup key={g} label={g}>{options.filter((o) => o.group === g).map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</optgroup>)}
					</select>
				) : <p className="text-[13.5px] text-muted-foreground">Nothing to test yet. Plan a course, or attach a paper to a lesson, first.</p>}
				<p className="text-[12.5px] text-muted-foreground">On a course, it asks about the lessons you've done or started.</p>
			</div>
			<div className="space-y-1.5">
				<p className="text-[13px] font-medium">Questions</p>
				<Segmented label="Questions" values={EXAM_QUESTION_COUNTS} value={count as (typeof EXAM_QUESTION_COUNTS)[number]} onChange={setCount} format={String} />
			</div>
			<div className="space-y-1.5">
				<p className="text-[13px] font-medium">Time</p>
				<Segmented label="Time" values={EXAM_MINUTES} value={minutes as (typeof EXAM_MINUTES)[number]} onChange={setMinutes} format={(m) => `${m} min`} />
			</div>
			{err && <p role="alert" className="text-sm text-destructive">{err}</p>}
			<div className="flex justify-end gap-2 pt-1">
				<button type="button" onClick={onCancel} className="h-9 rounded-lg px-3.5 text-[13px] font-medium text-muted-foreground hover:bg-foreground/[0.05]">Cancel</button>
				<button type="submit" data-testid="new-exam-create" disabled={!key || busy} className="lh-btn-accent h-9 rounded-lg px-4 text-[13px] font-medium disabled:opacity-50">{busy ? "Starting…" : "Write the exam"}</button>
			</div>
		</form>
	);
}
