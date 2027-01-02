"use client";

import { useProgress } from "./progress-client";
import { ProgressView } from "./progress-view";
import { ExamsLink } from "@/components/exams/exams-link";
import { TogetherLink } from "@/components/groups/together-link";

/** The Progress payload with its loading and error states. */
export function ProgressSection({ phone = false }: { phone?: boolean }) {
	const { progress, error, reload } = useProgress();
	if (error && !progress) return <p role="alert" className="px-1 py-4 font-sans text-sm text-destructive">{error}</p>;
	if (!progress) return <p className="px-1 py-4 font-sans text-sm text-muted-foreground">Loading your progress…</p>;
	return <><ProgressView progress={progress} phone={phone} onChanged={reload} /><ExamsLink /><TogetherLink /></>;
}
