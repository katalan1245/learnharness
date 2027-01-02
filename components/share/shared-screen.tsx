"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightIcon, CheckIcon, CopyPlusIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { usePhone } from "@/components/phone/use-phone";
import type { SharePackage, ShareSummary } from "@/src/core";
import { fetchShared, importedHref, importShareCode, type ImportedShare } from "./share-client";
import { SharePreview, ShareKindIcon, shareCountsLine } from "./share-preview";
import { PageShell } from "./sharing-screen";

/**
 * /shared/<code> (docs/sharing.md): what a friend shared, and Copy to my
 * account, which makes an independent copy in the signed-in account.
 */
export function SharedScreen({ code }: { code: string }) {
	const router = useRouter();
	const phone = usePhone();
	const [shared, setShared] = useState<{ package: SharePackage; summary: ShareSummary; mine: boolean } | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [done, setDone] = useState<ImportedShare | null>(null);

	useEffect(() => { fetchShared(code).then(setShared, (e: Error) => setError(e.message)); }, [code]);

	const copy = async () => {
		if (busy) return;
		setBusy(true); setError(null);
		try { setDone(await importShareCode(code)); }
		catch (e) { setError(e instanceof Error ? e.message : "Couldn't copy it."); }
		finally { setBusy(false); }
	};

	const s = shared?.summary;
	return (
		<PageShell phone={phone} title={s?.title ?? "Shared with you"} onBack={() => router.push("/")}>
			<div data-testid="shared-screen" className={cn("font-sans", phone ? "px-4 pb-[calc(24px+env(safe-area-inset-bottom))]" : "px-8 pb-12")}>
				{!shared && !error && <p className="mt-6 text-sm text-muted-foreground">Loading…</p>}
				{!shared && error && <p role="alert" className="mt-6 text-sm text-destructive">{error}</p>}
				{shared && s && (
					<>
						<div className={cn("relative overflow-hidden rounded-2xl lh-surface shadow-[var(--lh-shadow-md)]", phone ? "mt-4 p-4" : "mt-10 p-6")}>
							<div aria-hidden="true" className="lh-aurora pointer-events-none absolute inset-0 opacity-90" />
							<div className="relative">
								<div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
									<span className="lh-pill lh-pill-accent"><ShareKindIcon kind={s.kind} className="size-3" />{s.kind === "course" ? "Shared course" : "Shared deck"}</span>
									<span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">{shareCountsLine(s)}</span>
								</div>
								<h1 className={cn("mt-3 font-title leading-[1.15]", phone ? "text-[26px]" : "text-[32px]")}>{s.title}</h1>
								<p className="mt-1 text-[13.5px] text-muted-foreground">
									{s.from ? <>From <span className="font-medium text-foreground">{s.from}</span> · </> : null}
									shared {new Date(s.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}
								</p>
								{done ? (
									<div data-testid="shared-done" className="mt-5 flex flex-wrap items-center gap-3">
										<span className="flex items-center gap-2 text-[14px] font-medium"><CheckIcon className="size-4 text-[var(--lh-success)]" /> {done.kind === "course" ? "The course is in your Courses." : `Added ${done.cards} cards to the deck "${done.deckName}".`}</span>
										<button type="button" data-testid="shared-open" onClick={() => router.push(importedHref(done))} className="lh-btn-accent flex h-10 items-center gap-2 rounded-lg px-4 text-[14px] font-medium">
											{done.kind === "course" ? "Open course" : "Open Flashcards"} <ArrowRightIcon className="size-4" />
										</button>
									</div>
								) : (
									<div className="mt-5 space-y-2">
										<button type="button" data-testid="shared-copy" disabled={busy} onClick={() => void copy()} className="lh-btn-accent flex h-10 items-center gap-2 rounded-lg px-4 text-[14px] font-medium disabled:opacity-50">
											<CopyPlusIcon className="size-4" /> {busy ? "Copying…" : "Copy to my account"}
										</button>
										<p className="text-[12.5px] leading-relaxed text-muted-foreground">
											{s.kind === "course"
												? "You get your own copy of the plan, ready to start, with your own planner to change it. Your lessons and progress stay private."
												: "You get your own copy of the cards with a fresh review schedule. Your reviews stay private."}
											{shared.mine ? " This is your own link." : ""}
										</p>
									</div>
								)}
								{error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
							</div>
						</div>
						<div className="mt-6"><SharePreview pkg={shared.package} cardLimit={20} /></div>
					</>
				)}
			</div>
		</PageShell>
	);
}
