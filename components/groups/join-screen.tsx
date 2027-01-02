"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { UsersIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { DEFAULT_SHOW, type GroupPreview, type GroupShow } from "@/src/core";
import { usePhone } from "@/components/phone/use-phone";
import { ExamShell } from "@/components/exams/exam-shell";
import { joinGroup, previewJoin } from "./group-client";
import { ShowChoices } from "./show-choices";

/** /groups/join#<token>: who's in the group and what it learns, then Join. */
export function JoinScreen() {
	const phone = usePhone();
	const router = useRouter();
	const [token, setToken] = useState<string | null>(null);
	const [preview, setPreview] = useState<GroupPreview | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [show, setShowState] = useState<GroupShow>(DEFAULT_SHOW);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		const value = window.location.hash.slice(1);
		setToken(value);
		if (!value) { setError("This link is missing its code. Ask for the link again."); return; }
		previewJoin(value).then(setPreview, (e: Error) => setError(e.message));
	}, []);

	const join = async () => {
		if (!token || busy) return;
		setBusy(true); setError(null);
		try { router.push(`/groups/${(await joinGroup(token, show)).groupId}`); }
		catch (e) { setError(e instanceof Error ? e.message : "Couldn't join."); setBusy(false); }
	};

	return (
		<ExamShell phone={phone} title="Join a study group" onBack={() => router.push("/groups")} testid="group-join">
			<div className={cn("font-sans", phone ? "px-4 pt-5 pb-[calc(24px+env(safe-area-inset-bottom))]" : "px-8 pt-14 pb-12")}>
				{!preview && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
				{error && <p role="alert" className="text-sm text-destructive">{error}</p>}
				{preview && (
					<div className="lh-surface space-y-4 rounded-2xl p-5">
						<div className="flex items-start gap-3">
							<span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]"><UsersIcon className="size-5" /></span>
							<div className="min-w-0">
								<h1 className="font-title text-[24px] leading-tight" data-testid="join-name">{preview.name}</h1>
								<p className="mt-1 text-[14px] text-muted-foreground">{preview.courseTitle} · {preview.lessons} lessons · organized by {preview.organizer}</p>
								<p className="mt-1 text-[13px] text-muted-foreground">In the group: {preview.members.join(", ")}</p>
							</div>
						</div>
						{preview.alreadyMember ? (
							<button type="button" data-testid="join-open" onClick={() => router.push(`/groups/${preview.groupId}`)} className="lh-btn-accent flex h-10 items-center rounded-lg px-4 text-[14px] font-medium">You're in this group. Open it</button>
						) : (
							<>
								<p className="text-[13.5px] leading-relaxed">Joining copies the course into your account, so you learn it with your own tutor and your own AI key, at your own pace. The group sees only what you choose below.</p>
								<ShowChoices show={show} onChange={setShowState} disabled={busy} />
								<button type="button" data-testid="join-confirm" disabled={busy} onClick={() => void join()} className="lh-btn-accent flex h-10 items-center rounded-lg px-4 text-[14px] font-medium disabled:opacity-50">{busy ? "Copying the course…" : "Join and copy the course"}</button>
							</>
						)}
					</div>
				)}
			</div>
		</ExamShell>
	);
}
