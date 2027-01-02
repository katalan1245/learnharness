"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { BookOpenIcon, CalendarIcon, CheckIcon, ClipboardCheckIcon, CopyIcon, FlameIcon, LinkIcon, MessageSquareIcon, PlayIcon, SettingsIcon, ShareIcon, Trash2Icon, UsersIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { lessonMap, paceFor, type ExamSummary, type GroupMemberView, type GroupShow, type GroupView, type Pace } from "@/src/core";
import { usePhone } from "@/components/phone/use-phone";
import { ExamShell } from "@/components/exams/exam-shell";
import { copyText } from "@/components/share/share-client";
import {
	changeGroup, copyCourseAgain, dayLabel, deleteGroup, deleteNote, formatWeek, leaveGroup, newJoinLink, postExam, postNote,
	removeExam, removeMember, setShow, takeExam, useGroup,
} from "./group-client";
import { ShowChoices } from "./show-choices";

type Run = (fn: () => Promise<unknown>, after?: () => void) => Promise<void>;

const PACE_TEXT = (pace: Pace): string => {
	switch (pace.kind) {
		case "done": return "Finished";
		case "past": return "Past the date";
		case "ahead": return `${pace.lessons} ahead`;
		case "behind": return `${-pace.lessons} behind`;
		default: return "On track";
	}
};

/** /groups/<id>: a study group (docs/study-together.md). */
export function GroupPage({ id }: { id: string }) {
	const phone = usePhone();
	const router = useRouter();
	const { group, today, error, reload } = useGroup(id);
	const [busy, setBusy] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);
	const [settings, setSettings] = useState(false);

	const run: Run = async (fn, after) => {
		if (busy) return;
		setBusy(true); setActionError(null);
		try { await fn(); after?.(); reload(); }
		catch (e) { setActionError(e instanceof Error ? e.message : "Something went wrong."); }
		finally { setBusy(false); }
	};

	const me = group?.members.find((m) => m.you);
	const right = group ? (
		<button type="button" aria-label="Group settings" data-testid="group-settings-toggle" onClick={() => setSettings((v) => !v)}
			className={cn("flex size-9 items-center justify-center rounded-full", settings ? "bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]" : "active:bg-accent hover:bg-foreground/[0.05]")}>
			<SettingsIcon className="size-[18px]" />
		</button>
	) : undefined;

	return (
		<ExamShell phone={phone} title={group?.name ?? "Study group"} onBack={() => router.push("/groups")} right={right} testid="group-page">
			<div className={cn("font-sans", phone ? "px-4 pt-4 pb-[calc(24px+env(safe-area-inset-bottom))]" : "px-8 pt-14 pb-12")}>
				{error && !group && <p role="alert" className="text-sm text-destructive">{error}</p>}
				{!group && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
				{group && me && (
					<>
						<header>
							{!phone && <div className="lh-caption mb-2 flex items-center gap-1.5"><UsersIcon className="size-3.5" />Study group</div>}
							{!phone && <h1 className="font-title text-[32px] leading-tight" data-testid="group-name">{group.name}</h1>}
							<p className={cn("text-[14px] text-muted-foreground", !phone && "mt-1")}>
								{group.course.title} · {group.members.length} {group.members.length === 1 ? "person" : "people"}
								{group.targetDate ? ` · aiming to finish by ${new Date(`${group.targetDate}T12:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}` : ""}
							</p>
							<div className="mt-4 flex flex-wrap gap-2">
								{group.yourCourseId && me.snapshot?.hasCourse !== false ? (
									<button type="button" data-testid="group-open-course" onClick={() => router.push(`/courses/${encodeURIComponent(group.yourCourseId!)}`)}
										className="lh-btn-accent flex h-10 items-center gap-2 rounded-lg px-4 text-[14px] font-medium">
										<PlayIcon className="size-3.5 fill-current" /> {me.snapshot?.progress?.next ? `Continue · ${me.snapshot.progress.next.title}` : "Open your course"}
									</button>
								) : (
									<button type="button" data-testid="group-copy-course" disabled={busy} onClick={() => void run(() => copyCourseAgain(group.id))}
										className="lh-btn-accent flex h-10 items-center gap-2 rounded-lg px-4 text-[14px] font-medium disabled:opacity-50">
										<BookOpenIcon className="size-4" /> Copy the course into your account
									</button>
								)}
								{group.joinUrl && <InviteButton url={group.joinUrl} name={group.name} />}
							</div>
							{actionError && <p role="alert" className="mt-3 text-sm text-destructive">{actionError}</p>}
						</header>

						{settings && <GroupSettings group={group} me={me} busy={busy} run={run} onLeft={() => router.push("/groups")} />}

						<Members group={group} today={today} busy={busy} run={run} />
						<LessonMap group={group} />
						<Exams group={group} busy={busy} run={run} onOpen={(examId) => router.push(`/exams/${encodeURIComponent(examId)}`)} />
						<Notes group={group} today={today} busy={busy} run={run} />
					</>
				)}
			</div>
		</ExamShell>
	);
}

function Section({ title, icon, children, testid, aside }: { title: string; icon: React.ReactNode; children: React.ReactNode; testid?: string; aside?: React.ReactNode }) {
	return (
		<section className="mt-8" data-testid={testid}>
			<div className="mb-2.5 flex items-center gap-2 px-1">
				<h2 className="flex flex-1 items-center gap-2 text-[15px] font-semibold tracking-[-0.01em]"><span className="text-[var(--lh-accent-ink)]">{icon}</span>{title}</h2>
				{aside}
			</div>
			{children}
		</section>
	);
}

function InviteButton({ url, name }: { url: string; name: string }) {
	const [copied, setCopied] = useState(false);
	const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
	const act = async () => {
		if (canShare) { try { await navigator.share({ title: name, text: `Join "${name}" on LearnHarness`, url }); } catch { /* dismissed */ } return; }
		if (await copyText(url)) { setCopied(true); setTimeout(() => setCopied(false), 1800); }
	};
	return (
		<button type="button" data-testid="group-invite" onClick={() => void act()} className="lh-btn-quiet flex h-10 items-center gap-2 rounded-lg px-3.5 text-[14px] font-medium">
			{copied ? <CheckIcon className="size-4" /> : canShare ? <ShareIcon className="size-4 text-muted-foreground" /> : <LinkIcon className="size-4 text-muted-foreground" />}
			{copied ? "Link copied" : "Invite friends"}
		</button>
	);
}

// ─── Members ─────────────────────────────────────────────────────────────────

function Members({ group, today, busy, run }: { group: GroupView; today: string; busy: boolean; run: Run }) {
	return (
		<Section title="How everyone is doing" icon={<UsersIcon className="size-4" />} testid="group-members">
			<ul className="divide-y divide-[var(--lh-hairline)] overflow-hidden rounded-2xl lh-surface">
				{group.members.map((m) => <MemberRow key={m.id} m={m} group={group} today={today} busy={busy} run={run} />)}
			</ul>
		</Section>
	);
}

function MemberRow({ m, group, today, busy, run }: { m: GroupMemberView; group: GroupView; today: string; busy: boolean; run: Run }) {
	const p = m.snapshot?.progress;
	const s = m.snapshot?.study;
	const pct = p && p.total > 0 ? Math.round((p.done / p.total) * 100) : 0;
	const pace = p && group.targetDate && today ? paceFor(p.done, p.total, group.createdAt, group.targetDate, today) : null;
	const hidden = !m.you && !m.show.progress && !m.show.study;
	return (
		<li data-testid="group-member" className="px-4 py-3.5">
			<div className="flex items-center gap-3">
				<Avatar name={m.username} />
				<div className="min-w-0 flex-1">
					<div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
						<span className="text-[14.5px] font-medium">{m.username}</span>
						{m.you && <span className="text-[12px] text-muted-foreground">you</span>}
						{m.organizer && <span className="rounded-full bg-foreground/[0.06] px-2 py-px text-[11px] text-muted-foreground">organizer</span>}
						{pace && <span data-testid="member-pace" className={cn("rounded-full px-2 py-px text-[11px] font-medium", pace.kind === "behind" ? "lh-pill-warning border" : "bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]")}>{PACE_TEXT(pace)}</span>}
					</div>
					{p ? (
						<p className="truncate text-[12.5px] text-muted-foreground">{p.done} of {p.total} lessons{p.next ? ` · on ${p.next.title}` : p.done >= p.total && p.total > 0 ? " · finished" : ""}</p>
					) : m.snapshot?.hasCourse === false ? (
						<p className="text-[12.5px] text-muted-foreground">Hasn't got the course in their account</p>
					) : hidden ? (
						<p className="text-[12.5px] text-muted-foreground">Keeps their progress private</p>
					) : !m.show.progress ? (
						<p className="text-[12.5px] text-muted-foreground">{m.you ? "You hide your progress from the group" : "Keeps lessons private"}</p>
					) : (
						<p className="text-[12.5px] text-muted-foreground">No progress seen yet</p>
					)}
				</div>
				{group.organizer && !m.you && (
					<button type="button" aria-label={`Remove ${m.username}`} data-testid="member-remove" disabled={busy}
						onClick={() => { if (window.confirm(`Remove ${m.username} from the group? Their own copy of the course stays in their account.`)) void run(() => removeMember(group.id, m.id)); }}
						className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/[0.05] disabled:opacity-50">
						<Trash2Icon className="size-3.5" />
					</button>
				)}
			</div>
			{p && p.total > 0 && (
				<div className="mt-2 h-1.5 overflow-hidden rounded-full bg-foreground/[0.07]" aria-hidden="true">
					<div className="h-full rounded-full bg-[var(--lh-accent)]" style={{ width: `${pct}%` }} />
				</div>
			)}
			{s && (
				<p data-testid="member-study" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-muted-foreground">
					<span>{formatWeek(s.weekSeconds)} this week</span>
					{s.streak > 0 && <span className="flex items-center gap-1"><FlameIcon className="size-3" />{s.streak}-day streak</span>}
					{s.lastStudied && today && <span>last studied {dayLabel(s.lastStudied, today)}</span>}
				</p>
			)}
		</li>
	);
}

function Avatar({ name, small }: { name: string; small?: boolean }) {
	// A stable hue per name, so the same friend always looks the same.
	let hash = 0;
	for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
	return (
		<span title={name} aria-hidden="true" className={cn("flex shrink-0 items-center justify-center rounded-full font-semibold uppercase text-white", small ? "size-5 text-[10px] ring-2 ring-background" : "size-9 text-[14px]")}
			style={{ backgroundColor: `hsl(${hash % 360} 45% 48%)` }}>
			{name.slice(0, 1)}
		</span>
	);
}

// ─── Lesson map ──────────────────────────────────────────────────────────────

function LessonMap({ group }: { group: GroupView }) {
	const map = useMemo(() => lessonMap(group.course, group.members), [group]);
	const [open, setOpen] = useState<string | null>(null);
	const visible = group.members.some((m) => m.snapshot?.progress);
	return (
		<Section title="Who finished what" icon={<BookOpenIcon className="size-4" />} testid="group-lesson-map">
			{!visible && <p className="px-1 pb-2 text-[13px] text-muted-foreground">Nobody's progress is showing yet. It appears here as people study.</p>}
			<div className="space-y-4">
				{group.course.modules.map((mod, mi) => (
					<div key={mod.id} className="overflow-hidden rounded-2xl lh-surface">
						<div className="border-b border-[var(--lh-hairline)] px-4 py-2.5">
							<span className="font-mono text-[11.5px] text-muted-foreground">{String(mi + 1).padStart(2, "0")}</span>
							<span className="ml-2 text-[14px] font-medium">{mod.title}</span>
						</div>
						<ul className="divide-y divide-[var(--lh-hairline)]">
							{mod.lessons.map((l) => {
								const who = map.get(l.id) ?? { done: [], here: [] };
								const notes = group.notes.filter((n) => n.lessonId === l.id).length;
								return (
									<li key={l.id}>
										<button type="button" data-testid="map-lesson" onClick={() => setOpen(open === l.id ? null : l.id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-foreground/[0.02]">
											<span className="min-w-0 flex-1">
												<span className="block truncate text-[13.5px]">{l.title}</span>
												{(who.here.length > 0 || notes > 0) && (
													<span className="block truncate text-[12px] text-muted-foreground">
														{who.here.length > 0 ? `${who.here.join(", ")} ${who.here.length === 1 ? "is" : "are"} here` : ""}
														{who.here.length > 0 && notes > 0 ? " · " : ""}
														{notes > 0 ? `${notes} note${notes === 1 ? "" : "s"}` : ""}
													</span>
												)}
											</span>
											<span className="flex shrink-0 -space-x-1.5" aria-label={who.done.length ? `Finished by ${who.done.join(", ")}` : "Nobody has finished it yet"}>
												{who.done.slice(0, 5).map((name) => <Avatar key={name} name={name} small />)}
												{who.done.length > 5 && <span className="flex size-5 items-center justify-center rounded-full bg-foreground/[0.1] text-[10px] ring-2 ring-background">+{who.done.length - 5}</span>}
											</span>
										</button>
										{open === l.id && (
											<div className="space-y-1 px-4 pb-3 text-[12.5px] text-muted-foreground">
												<p>{l.goal}</p>
												<p>{who.done.length ? `Finished by ${who.done.join(", ")}. Ask them if you get stuck.` : "Nobody has finished it yet."}</p>
											</div>
										)}
									</li>
								);
							})}
						</ul>
					</div>
				))}
			</div>
		</Section>
	);
}

// ─── Exams ───────────────────────────────────────────────────────────────────

function Exams({ group, busy, run, onOpen }: { group: GroupView; busy: boolean; run: Run; onOpen: (examId: string) => void }) {
	const router = useRouter();
	const [mine, setMine] = useState<ExamSummary[] | null>(null);
	const [posting, setPosting] = useState(false);
	const [choice, setChoice] = useState("");
	const posted = new Set(group.exams.map((e) => e.yourExamId).filter(Boolean));

	useEffect(() => {
		if (!posting || !group.yourCourseId) return;
		fetch("/api/exams", { cache: "no-store" }).then((r) => r.json()).then((body: { exams?: ExamSummary[] }) => {
			const list = (body.exams ?? []).filter((e) => e.source.kind === "course" && e.source.courseId === group.yourCourseId && e.status !== "failed" && !posted.has(e.id));
			setMine(list);
			setChoice((c) => c || list[0]?.id || "");
		}, () => setMine([]));
	}, [posting, group.yourCourseId]);

	const take = (examId: string) => run(async () => { onOpen((await takeExam(group.id, examId)).examId); });

	return (
		<Section title="Group exams" icon={<ClipboardCheckIcon className="size-4" />} testid="group-exams"
			aside={group.yourCourseId && !posting ? <button type="button" data-testid="group-exam-post" onClick={() => setPosting(true)} className="lh-btn-quiet h-8 rounded-lg px-3 text-[13px] font-medium">Post an exam</button> : undefined}>
			{posting && (
				<div className="lh-surface mb-3 space-y-3 rounded-2xl p-4">
					<p className="text-[13.5px]">Post one of your exams on this course. Everyone takes the same questions, marked by their own tutor, and the scores show here side by side. Nobody sees the answers until they hand in.</p>
					{mine === null ? <p className="text-sm text-muted-foreground">Loading your exams…</p> : mine.length === 0 ? (
						<p className="text-[13px] text-muted-foreground">You have no exam on your copy of this course yet.</p>
					) : (
						<select data-testid="group-exam-choice" value={choice} onChange={(e) => setChoice(e.target.value)} className="h-10 w-full rounded-lg border border-[var(--lh-hairline)] bg-background px-3 text-[14px]">
							{mine.map((e) => <option key={e.id} value={e.id}>{e.source.title} · {e.questionCount} questions · {new Date(e.createdAt).toLocaleDateString()}</option>)}
						</select>
					)}
					<div className="flex flex-wrap gap-2">
						{mine && mine.length > 0 && <button type="button" data-testid="group-exam-confirm" disabled={busy || !choice} onClick={() => void run(() => postExam(group.id, choice), () => setPosting(false))} className="lh-btn-accent h-9 rounded-lg px-3.5 text-[13.5px] font-medium disabled:opacity-50">Post it</button>}
						<button type="button" onClick={() => router.push(`/exams?course=${encodeURIComponent(group.yourCourseId!)}`)} className="lh-btn-quiet h-9 rounded-lg px-3.5 text-[13.5px] font-medium">Write a new exam</button>
						<button type="button" onClick={() => setPosting(false)} className="lh-btn-quiet h-9 rounded-lg px-3.5 text-[13.5px] font-medium">Cancel</button>
					</div>
				</div>
			)}
			{group.exams.length === 0 ? (
				<p className="px-1 text-[13px] text-muted-foreground">No group exams yet. Write an exam on your copy of the course, then post it here for everyone.</p>
			) : (
				<ul className="space-y-3">
					{group.exams.map((e) => (
						<li key={e.id} data-testid="group-exam" className="lh-surface rounded-2xl p-4">
							<div className="flex items-start gap-3">
								<div className="min-w-0 flex-1">
									<p className="text-[14.5px] font-medium">{e.title}</p>
									<p className="text-[12.5px] text-muted-foreground">{e.pending ? "Being written" : `${e.questionCount} questions · ${e.minutes} min`} · posted by {e.byYou ? "you" : e.by}</p>
								</div>
								{(e.byYou || group.organizer) && (
									<button type="button" aria-label="Remove from the group" disabled={busy} onClick={() => { if (window.confirm("Remove this exam from the group? Everyone keeps their own copy.")) void run(() => removeExam(group.id, e.id)); }}
										className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/[0.05]"><Trash2Icon className="size-3.5" /></button>
								)}
							</div>
							{e.scores.length > 0 && (
								<ol data-testid="group-exam-scores" className="mt-3 space-y-1">
									{e.scores.map((s, i) => (
										<li key={s.username} className="flex items-center gap-2 text-[13px]">
											<span className="w-5 font-mono text-[11.5px] text-muted-foreground">{i + 1}</span>
											<span className={cn("flex-1", s.you && "font-medium")}>{s.username}{s.you ? " (you)" : ""}</span>
											<span className="font-mono">{s.score}</span>
										</li>
									))}
								</ol>
							)}
							<div className="mt-3">
								{e.yourExamId ? (
									<button type="button" data-testid="group-exam-open" onClick={() => onOpen(e.yourExamId!)} className="lh-btn-quiet h-9 rounded-lg px-3.5 text-[13.5px] font-medium">Open your exam</button>
								) : (
									<button type="button" data-testid="group-exam-take" disabled={busy || e.pending} onClick={() => void take(e.id)} className="lh-btn-accent h-9 rounded-lg px-3.5 text-[13.5px] font-medium disabled:opacity-50">Take this exam</button>
								)}
							</div>
						</li>
					))}
				</ul>
			)}
		</Section>
	);
}

// ─── Notes ───────────────────────────────────────────────────────────────────

function Notes({ group, today, busy, run }: { group: GroupView; today: string; busy: boolean; run: Run }) {
	const [text, setText] = useState("");
	const [lessonId, setLessonId] = useState("");
	const lessons = group.course.modules.flatMap((m) => m.lessons);
	const titleOf = (id: string) => lessons.find((l) => l.id === id)?.title;
	return (
		<Section title="Notes" icon={<MessageSquareIcon className="size-4" />} testid="group-notes">
			<form className="lh-surface space-y-2 rounded-2xl p-3" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void run(() => postNote(group.id, text, lessonId || undefined), () => { setText(""); setLessonId(""); }); }}>
				<textarea data-testid="note-text" value={text} maxLength={1000} rows={2} onChange={(e) => setText(e.target.value)} placeholder="A tip, a question, a link that helped…"
					className="block w-full resize-y rounded-lg bg-transparent px-2 py-1.5 text-[14px] outline-none" />
				<div className="flex flex-wrap items-center gap-2">
					<select data-testid="note-lesson" value={lessonId} onChange={(e) => setLessonId(e.target.value)} className="h-9 min-w-0 flex-1 rounded-lg border border-[var(--lh-hairline)] bg-background px-2 text-[13px]">
						<option value="">About the whole course</option>
						{lessons.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
					</select>
					<button type="submit" data-testid="note-post" disabled={busy || !text.trim()} className="lh-btn-accent h-9 shrink-0 rounded-lg px-3.5 text-[13.5px] font-medium disabled:opacity-50">Post</button>
				</div>
			</form>
			<ul className="mt-3 space-y-2">
				{group.notes.map((n) => (
					<li key={n.id} data-testid="group-note" className="flex gap-3 rounded-2xl px-2 py-2">
						<Avatar name={n.by} />
						<div className="min-w-0 flex-1">
							<p className="text-[12.5px] text-muted-foreground">
								<span className="font-medium text-foreground">{n.byYou ? "You" : n.by}</span> · {today ? dayLabel(n.at.slice(0, 10), today) : ""}
								{n.lessonId && titleOf(n.lessonId) ? ` · ${titleOf(n.lessonId)}` : ""}
							</p>
							<p className="whitespace-pre-wrap break-words text-[14px]">{n.text}</p>
						</div>
						{(n.byYou || group.organizer) && (
							<button type="button" aria-label="Remove note" disabled={busy} onClick={() => void run(() => deleteNote(group.id, n.id))}
								className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/[0.05]"><Trash2Icon className="size-3.5" /></button>
						)}
					</li>
				))}
			</ul>
		</Section>
	);
}

// ─── Settings ────────────────────────────────────────────────────────────────

function GroupSettings({ group, me, busy, run, onLeft }: { group: GroupView; me: GroupMemberView; busy: boolean; run: Run; onLeft: () => void }) {
	const [show, setShowState] = useState<GroupShow>(me.show);
	const [name, setName] = useState(group.name);
	const [date, setDate] = useState(group.targetDate ?? "");
	const [copied, setCopied] = useState(false);
	const changed = show.progress !== me.show.progress || show.study !== me.show.study || show.exams !== me.show.exams;
	return (
		<div data-testid="group-settings" className="lh-surface mt-6 space-y-5 rounded-2xl p-5">
			<div className="space-y-3">
				<ShowChoices show={show} onChange={setShowState} disabled={busy} />
				{changed && <button type="button" data-testid="show-save" disabled={busy} onClick={() => void run(() => setShow(group.id, show))} className="lh-btn-accent h-9 rounded-lg px-3.5 text-[13.5px] font-medium disabled:opacity-50">Save</button>}
			</div>
			{group.organizer && (
				<div className="space-y-3 border-t border-[var(--lh-hairline)] pt-4">
					<p className="text-[13px] font-medium">Organizer</p>
					<div className="flex flex-wrap items-end gap-2">
						<label className="min-w-0 flex-1 text-[12.5px] text-muted-foreground">Name
							<input data-testid="group-rename" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className="mt-1 block h-9 w-full rounded-lg border border-[var(--lh-hairline)] bg-background px-3 text-[14px] text-foreground" />
						</label>
						<label className="text-[12.5px] text-muted-foreground"><span className="flex items-center gap-1"><CalendarIcon className="size-3" />Finish by (optional)</span>
							<input type="date" data-testid="group-date" value={date} onChange={(e) => setDate(e.target.value)} className="mt-1 block h-9 rounded-lg border border-[var(--lh-hairline)] bg-background px-3 text-[14px] text-foreground" />
						</label>
						<button type="button" data-testid="group-save" disabled={busy || (name === group.name && date === (group.targetDate ?? ""))}
							onClick={() => void run(() => changeGroup(group.id, { ...(name !== group.name ? { name } : {}), targetDate: date || null }))}
							className="lh-btn-accent h-9 rounded-lg px-3.5 text-[13.5px] font-medium disabled:opacity-50">Save</button>
					</div>
					{group.joinUrl && (
						<div className="space-y-2">
							<p className="text-[12.5px] text-muted-foreground">Join link. Anyone with an account on this server who has it can join. Make a new one to stop the old one.</p>
							<div className="flex items-center gap-2 rounded-xl border border-[var(--lh-hairline)] px-3 py-2">
								<input readOnly data-testid="group-join-url" value={group.joinUrl} onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1 bg-transparent font-mono text-[12px] outline-none" />
								<button type="button" aria-label="Copy link" onClick={() => void copyText(group.joinUrl!).then((ok) => { if (ok) { setCopied(true); setTimeout(() => setCopied(false), 1500); } })}>{copied ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4 text-muted-foreground" />}</button>
							</div>
							<button type="button" data-testid="group-new-link" disabled={busy} onClick={() => void run(() => newJoinLink(group.id))} className="lh-btn-quiet h-9 rounded-lg px-3.5 text-[13.5px] font-medium">New link</button>
						</div>
					)}
				</div>
			)}
			<div className="flex flex-wrap gap-2 border-t border-[var(--lh-hairline)] pt-4">
				<button type="button" data-testid="group-leave" disabled={busy}
					onClick={() => { if (window.confirm(`Leave "${group.name}"? Your copy of the course stays in your account.`)) void run(() => leaveGroup(group.id), onLeft); }}
					className="lh-btn-quiet h-9 rounded-lg px-3.5 text-[13.5px] font-medium text-destructive">Leave the group</button>
				{group.organizer && (
					<button type="button" data-testid="group-delete" disabled={busy}
						onClick={() => { if (window.confirm(`Delete "${group.name}" for everyone? Everyone keeps their own copy of the course and their exams.`)) void run(() => deleteGroup(group.id), onLeft); }}
						className="lh-btn-quiet h-9 rounded-lg px-3.5 text-[13.5px] font-medium text-destructive">Delete the group</button>
				)}
			</div>
		</div>
	);
}
