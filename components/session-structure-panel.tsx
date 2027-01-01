"use client";

import { useMemo, useState } from "react";
import { CircleHelpIcon, CornerDownRightIcon, DumbbellIcon, HashIcon, MonitorPlayIcon, TextIcon, UserIcon, type LucideIcon } from "lucide-react";
import type { LhViewMessage, Phase3 } from "@/src/core";
import { cn } from "@/lib/utils";
import { buildSessionStructure, filterStructure, STRUCTURE_KINDS, type StructureKind, type StructureQuestionStatus, type StructureTarget } from "./session-structure-model";
import { readStructureFilters, structureStorage, writeStructureFilters } from "./session-structure-filters";

const PHASE_LABEL: Record<Phase3, string> = { probe: "Probing", plan: "Planning", teach: "Teaching" };
const KIND: Record<StructureKind, { label: string; icon: LucideIcon }> = {
	heading: { label: "Headings", icon: HashIcon },
	subheading: { label: "Subheadings", icon: CornerDownRightIcon },
	learner: { label: "You", icon: UserIcon },
	prose: { label: "Tutor", icon: TextIcon },
	question: { label: "Questions", icon: CircleHelpIcon },
	demo: { label: "Demos", icon: MonitorPlayIcon },
	problem: { label: "Problems", icon: DumbbellIcon },
};
const STATUS: Record<StructureQuestionStatus, { label: string; tone: string }> = {
	correct: { label: "Right", tone: "lh-pill-success" },
	incorrect: { label: "Wrong", tone: "lh-pill-warning" },
	"did not know": { label: "Didn't know", tone: "lh-pill-muted" },
	answered: { label: "Answered", tone: "lh-pill-muted" },
	dismissed: { label: "Skipped", tone: "lh-pill-muted" },
	pending: { label: "Open", tone: "lh-pill-accent" },
};

/** The session in order — phases, headings, questions, demos, problems and
 * the learner's messages — each a link to its place in the transcript. The
 * footer filters what shows, remembered for each session on this device. */
export function SessionStructurePanel({ sessionId, messages, phases, practice, onJump }: {
	sessionId: string; messages: readonly LhViewMessage[]; phases: readonly Phase3[]; practice: boolean;
	onJump(target: StructureTarget): void;
}) {
	const [shown, setShown] = useState(() => readStructureFilters(structureStorage(), sessionId));
	const [forSession, setForSession] = useState(sessionId);
	if (forSession !== sessionId) { setForSession(sessionId); setShown(readStructureFilters(structureStorage(), sessionId)); }
	const outline = useMemo(() => buildSessionStructure(messages, practice ? undefined : phases), [messages, phases, practice]);
	const visible = useMemo(() => filterStructure(outline, shown), [outline, shown]);
	const present = useMemo(() => new Set(outline.flatMap(phase => phase.items.map(item => item.kind))), [outline]);
	const toggle = (kind: StructureKind) => {
		const next = new Set(shown);
		if (next.has(kind)) next.delete(kind); else next.add(kind);
		setShown(next);
		writeStructureFilters(structureStorage(), sessionId, next);
	};
	const count = visible.reduce((sum, phase) => sum + phase.items.length, 0);
	return <div data-testid="session-structure" className="flex min-h-0 flex-1 flex-col bg-background font-ui">
		<nav aria-label="Session structure" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2 [-webkit-overflow-scrolling:touch]">
			{visible.map((phase, index) => <section key={`${phase.phase ?? "session"}-${index}`} className="mb-2">
				{phase.phase && <button type="button" data-structure-phase={phase.phase} onClick={() => onJump(phase.target)}
					className="sticky top-0 z-[1] flex w-full items-center gap-2 bg-background px-2 pt-2 pb-1 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground hover:text-foreground">
					<span className="h-px w-3 bg-[var(--lh-hairline)]" aria-hidden="true" />{PHASE_LABEL[phase.phase]}<span className="h-px flex-1 bg-[var(--lh-hairline)]" aria-hidden="true" />
				</button>}
				<ol className="flex flex-col">
					{phase.items.map((item, at) => {
						const { icon: Icon, label } = KIND[item.kind];
						return <li key={`${item.target.key}-${item.target.heading ?? "x"}-${item.kind}-${at}`}>
							<button type="button" data-structure-item={item.kind} onClick={() => onJump(item.target)} title={item.text}
								className={cn("group flex w-full min-w-0 items-start gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] leading-snug transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none",
									item.kind === "heading" ? "font-medium text-foreground" : item.kind === "subheading" ? "pl-6 text-foreground" : "text-muted-foreground hover:text-foreground",
									item.kind === "learner" && "text-[var(--lh-accent-ink)] hover:text-[var(--lh-accent-ink)]")}>
								<Icon className="mt-[3px] size-3.5 shrink-0 opacity-80" aria-hidden="true" />
								<span className="sr-only">{label}: </span>
								<span className="line-clamp-2 min-w-0 flex-1 break-words">{item.text}</span>
								{item.status && <span className={cn("lh-pill shrink-0", STATUS[item.status].tone)}>{STATUS[item.status].label}</span>}
							</button>
						</li>;
					})}
				</ol>
			</section>)}
			{count === 0 && <p className="px-3 py-6 text-center text-[13px] text-muted-foreground">
				{outline.some(phase => phase.items.length) ? "Nothing matches the filters below." : "The session's outline appears here as it grows."}
			</p>}
		</nav>
		<div role="group" aria-label="Show in the structure" className="flex shrink-0 flex-wrap gap-1.5 border-t border-border px-3 py-2.5">
			{STRUCTURE_KINDS.filter(kind => present.has(kind) || shown.has(kind)).map(kind => {
				const { icon: Icon, label } = KIND[kind];
				const on = shown.has(kind);
				return <button key={kind} type="button" aria-pressed={on} data-structure-filter={kind} onClick={() => toggle(kind)}
					className={cn("flex h-7 items-center gap-1 rounded-full border px-2.5 text-[12px] font-medium transition-colors",
						on ? "border-[var(--lh-accent-line)] bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]" : "border-border text-muted-foreground hover:text-foreground")}>
					<Icon className="size-3" aria-hidden="true" />{label}
				</button>;
			})}
		</div>
	</div>;
}
