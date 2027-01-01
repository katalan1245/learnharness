"use client";

import { useCallback, useEffect, useState } from "react";
import type { Course, CourseLesson, CourseSummary } from "@/src/core";
import { useServerEvent } from "@/components/server-events";

/** Client side of /api/courses (docs/archive/courses-plan.md). */

async function json<T>(res: Response): Promise<T> {
	const body = await res.json().catch(() => ({})) as T & { error?: string };
	if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
	return body;
}

export async function fetchCourses(): Promise<CourseSummary[]> {
	return (await json<{ courses: CourseSummary[] }>(await fetch("/api/courses", { cache: "no-store" }))).courses;
}

export async function fetchCourse(id: string): Promise<Course> {
	return (await json<{ course: Course }>(await fetch(`/api/courses/${encodeURIComponent(id)}`, { cache: "no-store" }))).course;
}

export async function createCourse(subject: string): Promise<{ course: Course; chatId: string }> {
	return json(await fetch("/api/courses", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subject }) }));
}

export type CoursePageChange =
	| { action: "start" }
	| { action: "lesson-done"; lessonId: string; recap?: string; gaps?: string }
	| { action: "lesson-reopen"; lessonId: string }
	| { action: "set-pace"; hoursPerWeek: number | null }
	| { action: "proposal-apply"; proposalId: string }
	| { action: "proposal-dismiss"; proposalId: string }
	| { action: "move-on"; lessonId: string };

export async function changeCourse(id: string, change: CoursePageChange): Promise<Course> {
	return (await json<{ course: Course }>(await fetch(`/api/courses/${encodeURIComponent(id)}`, {
		method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change),
	}))).course;
}

/** The lesson's chat (created on first open). */
export async function openCourseLesson(id: string, lessonId: string): Promise<{ chatId: string; created: boolean }> {
	return json(await fetch(`/api/courses/${encodeURIComponent(id)}/lessons/${encodeURIComponent(lessonId)}/open`, { method: "POST" }));
}

/** The opening message a new course's planning chat sends. */
export function courseOpeningPrompt(subject: string): string {
	return `I want to learn ${subject.trim()}. Build me a course.`;
}

/** The opening message a new lesson chat sends. Checkpoints and capstone
 *  exams open as practice sessions. */
export function lessonOpeningPrompt(title: string, lesson?: Pick<CourseLesson, "kind" | "capstoneMode" | "attempts">): string {
	const retest = (lesson?.attempts?.length ?? 0) > 0;
	if (lesson?.kind === "checkpoint") return `${retest ? "Retest" : "Start the checkpoint"}: ${title}`;
	if (lesson?.kind === "capstone" && lesson.capstoneMode === "exam") return `${retest ? "Retest" : "Start the final exam"}: ${title}`;
	return `Let's start the lesson: ${title}`;
}

/** One course, kept fresh across devices (courses-changed). */
export function useCourse(id: string | null): { course: Course | null; error: string | null; reload: () => void; setCourse: (c: Course) => void } {
	const [course, setCourse] = useState<Course | null>(null);
	const [error, setError] = useState<string | null>(null);
	const reload = useCallback(() => {
		if (!id) return;
		fetchCourse(id).then((c) => { setCourse(c); setError(null); }, (e: unknown) => setError(e instanceof Error ? e.message : "Couldn't load the course."));
	}, [id]);
	useEffect(() => { reload(); }, [reload]);
	useServerEvent("courses-changed", (e) => { if (e.courseId === id) reload(); });
	return { course, error, reload, setCourse };
}

/** The course list, kept fresh. */
export function useCourses(): { courses: CourseSummary[] | null; error: string | null } {
	const [courses, setCourses] = useState<CourseSummary[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const reload = useCallback(() => {
		fetchCourses().then((c) => { setCourses(c); setError(null); }, (e: unknown) => setError(e instanceof Error ? e.message : "Couldn't load courses."));
	}, []);
	useEffect(() => { reload(); }, [reload]);
	useServerEvent("courses-changed", reload);
	return { courses, error };
}
