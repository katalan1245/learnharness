"use client";

import { useCallback, useEffect, useState } from "react";
import type { Exam, ExamSource, ExamSummary, WeakSpot } from "@/src/core";
import { useServerEvent } from "@/components/server-events";

/** Client side of /api/exams (docs/exams.md). */

export interface ExamSources {
	courses: Array<{ id: string; title: string; modules: Array<{ id: string; title: string }> }>;
	papers: Array<{ path: string; name: string }>;
}
export interface ExamList { exams: ExamSummary[]; weakSpots: WeakSpot[]; sources: ExamSources }

async function json<T>(res: Response): Promise<T> {
	const body = await res.json().catch(() => ({})) as T & { error?: string };
	if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
	return body;
}

export async function fetchExams(): Promise<ExamList> {
	return json<ExamList>(await fetch("/api/exams", { cache: "no-store" }));
}

export async function createExam(source: Omit<ExamSource, "title"> & { title?: string }, questionCount: number, minutes: number): Promise<Exam> {
	return (await json<{ exam: Exam }>(await fetch("/api/exams", {
		method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source, questionCount, minutes }),
	}))).exam;
}

export async function fetchExam(id: string): Promise<{ exam: Exam; weakSpots: WeakSpot[] }> {
	return json(await fetch(`/api/exams/${encodeURIComponent(id)}`, { cache: "no-store" }));
}

export type ExamChange =
	| { action: "start" | "submit" | "retry" | "cards" | "delete" }
	| { action: "answer"; questionId: string; choice?: number | null; text?: string; flagged?: boolean }
	| { action: "resolve-spot"; spotId: string; reopen?: boolean };

export async function changeExam(id: string, change: ExamChange): Promise<{ exam?: Exam; weakSpots?: WeakSpot[]; added?: number }> {
	return json(await fetch(`/api/exams/${encodeURIComponent(id)}`, {
		method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change),
	}));
}

/** The exam list, weak spots and sources, kept fresh. */
export function useExams(): { list: ExamList | null; error: string | null; reload: () => void } {
	const [list, setList] = useState<ExamList | null>(null);
	const [error, setError] = useState<string | null>(null);
	const reload = useCallback(() => {
		fetchExams().then((l) => { setList(l); setError(null); }, (e: unknown) => setError(e instanceof Error ? e.message : "Couldn't load exams."));
	}, []);
	useEffect(() => { reload(); }, [reload]);
	useServerEvent("exams-changed", reload);
	return { list, error, reload };
}

export const sourceLabel = (s: ExamSource) => (s.kind === "course" ? (s.moduleId ? "Module" : "Course") : "Paper");
