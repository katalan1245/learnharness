"use client";

import type { GroupShow } from "@/src/core";

const CHOICES: Array<{ key: keyof GroupShow; label: string; detail: string }> = [
	{ key: "progress", label: "My progress", detail: "Lessons finished and the lesson I'm on." },
	{ key: "study", label: "My study time", detail: "Time this week, streak and the last day I studied." },
	{ key: "exams", label: "My exam scores", detail: "Scores on the group's exams." },
];

/** What a member lets the group see. Anything unticked is never sent to the group. */
export function ShowChoices({ show, onChange, disabled }: { show: GroupShow; onChange: (show: GroupShow) => void; disabled?: boolean }) {
	return (
		<fieldset data-testid="show-choices" className="space-y-2" disabled={disabled}>
			<legend className="mb-1.5 text-[13px] font-medium">What the group sees about you</legend>
			{CHOICES.map((c) => (
				<label key={c.key} className="flex cursor-pointer items-start gap-2.5 rounded-lg px-1 py-1">
					<input type="checkbox" data-testid={`show-${c.key}`} checked={show[c.key]} onChange={(e) => onChange({ ...show, [c.key]: e.target.checked })}
						className="mt-0.5 size-4 shrink-0 accent-[var(--lh-accent)]" />
					<span className="min-w-0">
						<span className="block text-[14px]">{c.label}</span>
						<span className="block text-[12.5px] text-muted-foreground">{c.detail}</span>
					</span>
				</label>
			))}
			<p className="px-1 text-[12px] text-muted-foreground">You can change this any time in the group. Your chats and notes to the tutor are never shared.</p>
		</fieldset>
	);
}
