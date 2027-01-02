"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRightIcon, PlusIcon, UsersIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { DEFAULT_SHOW, type GroupShow } from "@/src/core";
import { usePhone } from "@/components/phone/use-phone";
import { ExamShell } from "@/components/exams/exam-shell";
import { createGroup, useAccountsOn, useGroups } from "./group-client";
import { ShowChoices } from "./show-choices";

interface CourseOption { id: string; title: string; lessons: number }

async function fetchCourses(): Promise<CourseOption[]> {
	const res = await fetch("/api/share", { cache: "no-store" });
	const body = await res.json().catch(() => ({})) as { courses?: Array<{ id: string; title: string; lessons: number; shareable: boolean }> };
	return (body.courses ?? []).filter((c) => c.shareable).map((c) => ({ id: c.id, title: c.title, lessons: c.lessons }));
}

/** /groups: your study groups, and a new one from one of your courses (docs/study-together.md). */
export function GroupsScreen() {
	const phone = usePhone();
	const router = useRouter();
	const search = useSearchParams();
	const preset = search?.get("course") ?? null;
	const accountsOn = useAccountsOn();
	const { groups, error } = useGroups(accountsOn === true);
	const [creating, setCreating] = useState(!!preset);
	const back = () => router.push(phone ? "/?tab=courses" : "/courses");

	return (
		<ExamShell phone={phone} title="Study together" onBack={back} testid="groups-screen">
			<div className={cn("font-sans", phone ? "px-4 pt-4 pb-[calc(24px+env(safe-area-inset-bottom))]" : "px-8 pt-14 pb-12")}>
				<div className="flex items-end justify-between gap-4">
					<div className="min-w-0">
						{!phone && <div className="lh-caption mb-2 flex items-center gap-1.5"><UsersIcon className="size-3.5" />Courses</div>}
						{!phone && <h1 className="font-title text-[34px] leading-tight">Study together</h1>}
						<p className={cn("text-[14px] text-muted-foreground", !phone && "mt-1.5")}>Learn a course with friends on this server: see how everyone is doing, take the same exams, and leave each other notes.</p>
					</div>
					{accountsOn && !creating && (
						<button type="button" data-testid="new-group" onClick={() => setCreating(true)}
							className={cn("lh-btn-accent mb-1 flex shrink-0 items-center gap-1.5 font-medium active:scale-95", phone ? "h-9 rounded-full px-3.5 text-[14px]" : "h-9 rounded-lg px-3.5 text-[13px]")}>
							<PlusIcon className="size-4" strokeWidth={2.25} /> New group
						</button>
					)}
				</div>

				{accountsOn === false && (
					<p className="mt-6 rounded-2xl border border-dashed border-[var(--lh-hairline)] px-5 py-6 text-[14px] text-muted-foreground">
						Study groups work on a server with accounts for friends (docs/accounts.md). To learn with someone elsewhere, share the course with them instead.
					</p>
				)}
				{accountsOn && creating && <NewGroupForm presetCourse={preset} onCancel={() => setCreating(false)} onCreated={(id) => router.push(`/groups/${id}`)} />}
				{error && <p role="alert" className="py-4 text-sm text-destructive">{error}</p>}
				{accountsOn && !groups && !error && <p className="py-4 text-sm text-muted-foreground">Loading…</p>}

				{groups && (
					<section className="mt-7">
						<h2 className="mb-2.5 px-1 text-[15px] font-semibold tracking-[-0.01em]">Your groups</h2>
						{groups.length === 0 ? (
							<div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-[var(--lh-hairline)] px-8 py-12 text-center text-muted-foreground">
								<span className="flex size-11 items-center justify-center rounded-xl bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]"><UsersIcon className="size-5" /></span>
								<p className="text-[16px] font-semibold text-foreground">No groups yet</p>
								<p className="max-w-sm text-[13.5px]">Make a group from one of your courses and send the link to friends. If a friend sent you a link, open it to join.</p>
							</div>
						) : (
							<ul className="divide-y divide-[var(--lh-hairline)] overflow-hidden rounded-2xl lh-surface">
								{groups.map((item) => (
									<li key={item.id}>
										<button type="button" data-testid="group-row" onClick={() => router.push(`/groups/${item.id}`)}
											className="group/row flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-foreground/[0.03] active:bg-foreground/[0.05]">
											<span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]"><UsersIcon className="size-4" /></span>
											<span className="min-w-0 flex-1">
												<span className="block truncate text-[14.5px] font-medium">{item.name}</span>
												<span className="block truncate text-[12.5px] text-muted-foreground">
													{item.members} {item.members === 1 ? "person" : "people"}
													{item.name !== item.courseTitle ? ` · ${item.courseTitle}` : ""}
													{item.yourProgress ? ` · you: ${item.yourProgress.done} of ${item.yourProgress.total} lessons` : ""}
												</span>
											</span>
											<ArrowRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-hover/row:translate-x-0.5" />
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

function NewGroupForm({ presetCourse, onCancel, onCreated }: { presetCourse: string | null; onCancel: () => void; onCreated: (id: string) => void }) {
	const [courses, setCourses] = useState<CourseOption[] | null>(null);
	const [courseId, setCourseId] = useState(presetCourse ?? "");
	const [name, setName] = useState("");
	const [show, setShowState] = useState<GroupShow>(DEFAULT_SHOW);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		fetchCourses().then((list) => {
			setCourses(list);
			setCourseId((current) => (current && list.some((c) => c.id === current) ? current : list[0]?.id ?? ""));
		}, () => setCourses([]));
	}, []);
	const course = courses?.find((c) => c.id === courseId);

	const create = async () => {
		if (busy || !courseId) return;
		setBusy(true); setError(null);
		try { onCreated((await createGroup(courseId, name.trim() || course?.title || "", show)).id); }
		catch (e) { setError(e instanceof Error ? e.message : "Couldn't make the group."); setBusy(false); }
	};

	return (
		<form data-testid="new-group-form" className="lh-surface mt-5 space-y-4 rounded-2xl p-5 shadow-[var(--lh-shadow-md)]" onSubmit={(e) => { e.preventDefault(); void create(); }}>
			<div>
				<label htmlFor="group-course" className="block text-[15px] font-semibold tracking-[-0.01em]">Which course will you learn together?</label>
				{courses === null ? <p className="mt-2 text-sm text-muted-foreground">Loading your courses…</p>
					: courses.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Plan a course first. A group is built around one course, and everyone gets their own copy of it.</p>
					: (
						<select id="group-course" data-testid="group-course" value={courseId} onChange={(e) => setCourseId(e.target.value)}
							className="mt-2 h-10 w-full rounded-lg border border-[var(--lh-hairline)] bg-background px-3 text-[14px]">
							{courses.map((c) => <option key={c.id} value={c.id}>{c.title} ({c.lessons} lessons)</option>)}
						</select>
					)}
			</div>
			<div>
				<label htmlFor="group-name" className="block text-[13px] font-medium">Group name</label>
				<input id="group-name" data-testid="group-name" value={name} maxLength={80} placeholder={course?.title ?? ""} onChange={(e) => setName(e.target.value)}
					className="mt-1.5 h-10 w-full rounded-lg border border-[var(--lh-hairline)] bg-background px-3 text-[14px]" />
			</div>
			<ShowChoices show={show} onChange={setShowState} />
			<p className="text-[12.5px] leading-relaxed text-muted-foreground">Friends who join get a copy of the course plan as it is now, with none of your chats, recaps or progress. You'll get a link to send them.</p>
			{error && <p role="alert" className="text-sm text-destructive">{error}</p>}
			<div className="flex gap-2">
				<button type="submit" data-testid="group-create" disabled={busy || !courseId} className="lh-btn-accent flex h-10 items-center gap-2 rounded-lg px-4 text-[14px] font-medium disabled:opacity-50">{busy ? "Making the group…" : "Make the group"}</button>
				<button type="button" onClick={onCancel} className="lh-btn-quiet flex h-10 items-center rounded-lg px-3.5 text-[14px] font-medium">Cancel</button>
			</div>
		</form>
	);
}
