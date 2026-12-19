"use client";

import { useState } from "react";
import { CheckIcon, GaugeIcon, SparklesIcon, XIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { checkpointUnitTitle, coursePace, describePlanOp, type Course, type CourseLesson, type PlanProposal } from "@/src/core";

/**
 * Course round 2 on the course page (docs/round2-plan.md): suggested plan
 * changes, the optional weekly pace, and a checkpoint's latest result.
 */

const SOURCE_LABEL: Record<PlanProposal["source"], string> = {
	teacher: "From a lesson",
	checkpoint: "Checkpoint fix",
	planner: "From the planner",
};

/** Pending plan changes, each applied or dismissed by the learner. */
export function SuggestedChanges({ course, busy, onApply, onDismiss }: {
	course: Course; busy: boolean; onApply: (id: string) => void; onDismiss: (id: string) => void;
}) {
	const pending = (course.proposals ?? []).filter((p) => p.status === "pending");
	if (pending.length === 0) return null;
	return (
		<section data-testid="course-proposals" className="mt-5 rounded-2xl lh-surface border-[var(--lh-accent-line)]! bg-[linear-gradient(180deg,var(--lh-accent-soft),transparent_60%)] px-4 py-3.5">
			<h2 className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
				<SparklesIcon className="size-3.5 text-[var(--lh-accent-ink)]" /> Suggested changes
			</h2>
			<ul className="mt-2 space-y-3">
				{pending.map((p) => (
					<li key={p.id} data-testid="course-proposal" className="text-sm">
						<p className="text-xs text-muted-foreground">{SOURCE_LABEL[p.source]}</p>
						<p className="mt-0.5 leading-relaxed">{p.reason}</p>
						<ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
							{p.ops.map((op, i) => <li key={i}>{describePlanOp(course, op)}</li>)}
						</ul>
						<div className="mt-2 flex gap-2">
							<button type="button" data-testid="course-proposal-apply" disabled={busy} onClick={() => onApply(p.id)}
								className="h-8 rounded-lg lh-btn-accent px-3.5 text-[13px] font-medium disabled:opacity-50">
								{p.checkpoint ? "Add fix lessons and retest" : "Apply"}
							</button>
							<button type="button" data-testid="course-proposal-dismiss" disabled={busy} onClick={() => onDismiss(p.id)}
								className="h-8 rounded-lg lh-btn-quiet px-3.5 text-[13px] font-medium disabled:opacity-50">Dismiss</button>
						</div>
					</li>
				))}
			</ul>
		</section>
	);
}

const formatDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Optional pace: hours per week (set, change or clear), and with it the
 *  estimated finish and ahead or behind. Nothing about dates without it. */
export function PaceLine({ course, busy, onSet }: { course: Course; busy: boolean; onSet: (hoursPerWeek: number | null) => void }) {
	const hours = course.intake?.hoursPerWeek;
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState(hours ? String(hours) : "");
	const pace = coursePace(course);
	const started = course.status === "active" || course.status === "finished";
	if (!course.plan) return null;
	const save = () => {
		const value = Number(draft);
		if (!(value > 0 && value <= 80)) return;
		onSet(value);
		setEditing(false);
	};
	if (editing) {
		return (
			<form data-testid="course-pace" className="mt-3 flex flex-wrap items-center gap-2 text-sm" onSubmit={(e) => { e.preventDefault(); save(); }}>
				<label htmlFor="course-pace-input" className="text-muted-foreground">Hours per week</label>
				<input id="course-pace-input" data-testid="course-pace-input" type="number" inputMode="decimal" min={0.5} max={80} step={0.5} autoFocus
					value={draft} onChange={(e) => setDraft(e.target.value)}
					className="h-8 w-20 rounded-lg border border-border bg-background px-2 text-base tabular-nums outline-none focus:border-primary md:text-sm" />
				<button type="submit" data-testid="course-pace-save" disabled={busy || !(Number(draft) > 0 && Number(draft) <= 80)}
					className="h-8 rounded-lg lh-btn-accent px-3.5 text-[13px] font-medium disabled:opacity-50">Save</button>
				{hours && <button type="button" data-testid="course-pace-clear" disabled={busy} onClick={() => { onSet(null); setEditing(false); setDraft(""); }}
					className="h-8 rounded-lg lh-btn-quiet px-3.5 text-[13px] font-medium">No pace</button>}
				<button type="button" onClick={() => setEditing(false)} aria-label="Cancel" className="flex size-8 items-center justify-center rounded-full text-muted-foreground active:bg-accent"><XIcon className="size-4" /></button>
			</form>
		);
	}
	return (
		<div data-testid="course-pace" className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
			{hours ? (
				<>
					<span className="flex items-center gap-1.5"><GaugeIcon className="size-4" /> {hours} h a week</span>
					{pace && course.status !== "finished" && (
						<>
							<span data-testid="course-pace-finish">Finish around {formatDate(pace.finish)}</span>
							<span data-testid="course-pace-state" data-state={pace.state} className={cn(pace.state === "behind" && "text-foreground")}>
								{pace.state === "on_track" ? "On track" : pace.state === "ahead" ? `${Math.abs(pace.deltaHours)} h ahead` : `${Math.abs(pace.deltaHours)} h behind`}
							</span>
						</>
					)}
					{!started && <span>Dates start when you start the course.</span>}
					<button type="button" data-testid="course-pace-edit" onClick={() => { setDraft(String(hours)); setEditing(true); }} className="text-[var(--lh-accent-ink)] font-medium underline-offset-2 hover:underline">Change</button>
				</>
			) : (
				<button type="button" data-testid="course-pace-edit" onClick={() => setEditing(true)} className="flex items-center gap-1.5 text-[var(--lh-accent-ink)] font-medium underline-offset-2 hover:underline">
					<GaugeIcon className="size-4" /> Set a weekly pace (optional)
				</button>
			)}
		</div>
	);
}

/** A checkpoint's (or capstone exam's) latest result in the lesson detail. */
export function CheckpointStatus({ course, lesson, busy, onApply, onMoveOn }: {
	course: Course; lesson: CourseLesson; busy: boolean; onApply: (proposalId: string) => void; onMoveOn: () => void;
}) {
	const attempts = lesson.attempts ?? [];
	const last = attempts.at(-1);
	if (!last) return null;
	const result = last.result;
	const proposal = result?.proposalId ? course.proposals?.find((p) => p.id === result.proposalId) : undefined;
	return (
		<div data-testid="checkpoint-status" className="rounded-xl border border-border px-3 py-2.5">
			<p className="text-xs text-muted-foreground">
				{attempts.length > 1 ? `Attempt ${attempts.length}` : "Attempt 1"}
				{lesson.retest?.length && !result ? " · retest of the lessons that fell short" : ""}
			</p>
			{!result ? (
				<p className="mt-0.5">In progress.</p>
			) : (
				<>
					<p className="mt-0.5 font-medium">{result.passed ? "Passed" : lesson.movedOn ? "Missed · moved on" : "Missed"}</p>
					<UnitResults course={course} units={result.units} />
					{!result.passed && !lesson.movedOn && lesson.status !== "done" && (
						<div className="mt-2 flex flex-wrap gap-2">
							{proposal?.status === "pending" && (
								<button type="button" data-testid="checkpoint-apply-fix" disabled={busy} onClick={() => onApply(proposal.id)}
									className="h-8 rounded-lg lh-btn-accent px-3.5 text-[13px] font-medium disabled:opacity-50">Add fix lessons and retest</button>
							)}
							<button type="button" data-testid="checkpoint-move-on" disabled={busy} onClick={onMoveOn}
								className="h-8 rounded-lg lh-btn-quiet px-3.5 text-[13px] font-medium disabled:opacity-50">Move on anyway</button>
						</div>
					)}
				</>
			)}
		</div>
	);
}

export function UnitResults({ course, units }: { course: Course; units: Array<{ unitId: string; shown: boolean; reason: string }> }) {
	return (
		<ul className="mt-1.5 space-y-1">
			{units.map((u) => (
				<li key={u.unitId} data-testid="checkpoint-unit" data-shown={u.shown ? "yes" : "no"} className="flex gap-2 text-sm">
					{u.shown ? <CheckIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-label="Shown" /> : <XIcon className="mt-0.5 size-4 shrink-0 text-destructive" aria-label="Fell short" />}
					<span className="min-w-0"><span className="font-medium">{checkpointUnitTitle(course, u.unitId)}</span><span className="text-muted-foreground">: {u.reason}</span></span>
				</li>
			))}
		</ul>
	);
}
