"use client";

import { useCallback, useEffect, useState } from "react";
import type { GroupListItem, GroupPreview, GroupShow, GroupView } from "@/src/core";

/** Client side of /api/groups, answered by the accounts front door (docs/study-together.md). */

async function json<T>(res: Response): Promise<T> {
	const body = await res.json().catch(() => ({})) as T & { error?: string; code?: string };
	if (!res.ok) throw Object.assign(new Error(body.error || `Request failed (${res.status})`), { code: body.code });
	return body;
}

const send = (method: string, path: string, body?: unknown) => fetch(`/api/groups${path}`, {
	method, cache: "no-store",
	...(body !== undefined || method === "POST" || method === "PUT" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) } : {}),
});

const g = (id: string) => `/${encodeURIComponent(id)}`;

export const listGroups = async () => (await json<{ groups: GroupListItem[] }>(await send("GET", ""))).groups;
export const fetchGroup = async (id: string) => json<{ group: GroupView; today: string }>(await send("GET", g(id)));
export const createGroup = async (courseId: string, name: string, show: GroupShow) => (await json<{ group: GroupView }>(await send("POST", "", { courseId, name, show }))).group;
export const previewJoin = async (token: string) => (await json<{ preview: GroupPreview }>(await send("POST", "/join", { token }))).preview;
export const joinGroup = async (token: string, show: GroupShow) => json<{ groupId: string; courseId?: string }>(await send("POST", "/join", { token, join: true, show }));
export const changeGroup = async (id: string, change: { name?: string; targetDate?: string | null }) => json(await send("PUT", g(id), change));
export const deleteGroup = async (id: string) => json(await send("DELETE", g(id)));
export const newJoinLink = async (id: string) => (await json<{ joinUrl: string }>(await send("POST", `${g(id)}/link`))).joinUrl;
export const setShow = async (id: string, show: GroupShow) => json(await send("PUT", `${g(id)}/me`, { show }));
export const leaveGroup = async (id: string) => json(await send("POST", `${g(id)}/leave`));
export const copyCourseAgain = async (id: string) => json<{ courseId: string }>(await send("POST", `${g(id)}/copy-course`));
export const removeMember = async (id: string, memberId: string) => json(await send("DELETE", `${g(id)}/members/${encodeURIComponent(memberId)}`));
export const postNote = async (id: string, text: string, lessonId?: string) => json(await send("POST", `${g(id)}/notes`, { text, ...(lessonId ? { lessonId } : {}) }));
export const deleteNote = async (id: string, noteId: string) => json(await send("DELETE", `${g(id)}/notes/${encodeURIComponent(noteId)}`));
export const postExam = async (id: string, examId: string) => json<{ examId: string; pending: boolean }>(await send("POST", `${g(id)}/exams`, { examId }));
export const takeExam = async (id: string, examId: string) => json<{ examId: string }>(await send("POST", `${g(id)}/exams/${encodeURIComponent(examId)}/take`));
export const removeExam = async (id: string, examId: string) => json(await send("DELETE", `${g(id)}/exams/${encodeURIComponent(examId)}`));

/** Study groups need accounts (the front door); the layout marks the page when they're on. */
export function useAccountsOn(): boolean | null {
	const [on, setOn] = useState<boolean | null>(null);
	useEffect(() => { setOn(!!document.documentElement.dataset.lhAccount); }, []);
	return on;
}

export function useGroups(enabled = true): { groups: GroupListItem[] | null; error: string | null; reload: () => void } {
	const [groups, setGroups] = useState<GroupListItem[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const reload = useCallback(() => {
		if (!enabled) return;
		listGroups().then((list) => { setGroups(list); setError(null); }, (e: unknown) => setError(e instanceof Error ? e.message : "Couldn't load your groups."));
	}, [enabled]);
	useEffect(() => { reload(); }, [reload]);
	return { groups, error, reload };
}

export function useGroup(id: string): { group: GroupView | null; today: string; error: string | null; reload: () => void } {
	const [state, setState] = useState<{ group: GroupView | null; today: string }>({ group: null, today: "" });
	const [error, setError] = useState<string | null>(null);
	const reload = useCallback(() => {
		fetchGroup(id).then((r) => { setState(r); setError(null); }, (e: unknown) => setError(e instanceof Error ? e.message : "Couldn't load the group."));
	}, [id]);
	useEffect(() => {
		reload();
		// Friends' progress comes in as they study: look again every minute while the page is open.
		const timer = setInterval(() => { if (document.visibilityState === "visible") reload(); }, 60_000);
		return () => clearInterval(timer);
	}, [reload]);
	return { ...state, error, reload };
}

export function formatWeek(seconds: number): string {
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes} min`;
	const h = Math.floor(minutes / 60), m = minutes % 60;
	return m ? `${h} h ${m} min` : `${h} h`;
}

export function dayLabel(day: string, today: string): string {
	if (day === today) return "today";
	const diff = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
	if (diff === 1) return "yesterday";
	if (diff > 1 && diff < 7) return `${diff} days ago`;
	const d = new Date(`${day}T12:00:00Z`);
	return Number.isNaN(d.getTime()) ? day : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
