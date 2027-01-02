"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDownIcon, ChevronLeftIcon, CopyIcon, LayersIcon, LibraryIcon, Share2Icon, UploadIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { SidebarToggle } from "@/components/sidebar";
import { usePhone } from "@/components/phone/use-phone";
import type { ShareKind } from "@/src/core";
import { copyText, fetchShareOverview, importedHref, importSharePackageFile, shareUrl, stopShareLink, type ImportedShare, type ShareOverview } from "./share-client";
import { SharePanel } from "./share-panel";
import { ShareKindIcon } from "./share-preview";

/**
 * /share (docs/sharing.md): share a course or card deck with a friend, see
 * and stop your share links, and import a share file. /share?course=<id>
 * (the course page's Share button) opens that course's panel.
 */
export function SharingScreen() {
	const router = useRouter();
	const phone = usePhone();
	const search = useSearchParams();
	const courseParam = search?.get("course") ?? null;
	const [overview, setOverview] = useState<ShareOverview | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [open, setOpen] = useState<string | null>(courseParam ? `course:${courseParam}` : null);
	const [notice, setNotice] = useState<string | null>(null);

	const load = useCallback(() => { fetchShareOverview().then(setOverview, (e: Error) => setError(e.message)); }, []);
	useEffect(load, [load]);

	const back = () => router.push(courseParam ? `/courses/${courseParam}` : phone ? "/?tab=courses" : "/courses");
	const toggle = (key: string) => setOpen((k) => (k === key ? null : key));

	const stop = async (code: string) => {
		try { await stopShareLink(code); load(); setNotice("Link stopped. It no longer opens for anyone."); }
		catch (e) { setError(e instanceof Error ? e.message : "Couldn't stop the link."); }
	};
	const copy = async (code: string) => { if (await copyText(shareUrl(code))) setNotice("Link copied."); };

	return (
		<PageShell phone={phone} title="Sharing" onBack={back}>
			<div data-testid="sharing-screen" className={cn("font-sans", phone ? "px-4 pb-[calc(24px+env(safe-area-inset-bottom))]" : "px-8 pb-12")}>
				{!phone && (
					<div className="mt-12">
						<div className="lh-caption mb-2 flex items-center gap-1.5"><Share2Icon className="size-3.5" />Library</div>
						<h1 className="font-title text-[34px] leading-tight">Sharing</h1>
					</div>
				)}
				<p className={cn("text-[14px] leading-relaxed text-muted-foreground", phone ? "mt-4" : "mt-1.5")}>
					Send a friend a course or card deck. They copy it into their own account and learn with it on their own.
				</p>
				{notice && <p role="status" className="mt-3 rounded-xl border border-[var(--lh-hairline)] bg-card px-3.5 py-2.5 text-[13.5px]">{notice}</p>}
				{error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}

				{overview && overview.links.length > 0 && (
					<Section title="Your share links">
						<ul className="divide-y divide-[var(--lh-hairline)]">
							{overview.links.map((l) => (
								<li key={l.code} data-testid="share-link-row" className="flex items-center gap-3 px-4 py-3">
									<ShareKindIcon kind={l.kind} className="size-4 shrink-0 text-muted-foreground" />
									<span className="min-w-0 flex-1">
										<span className="block truncate text-[14px] font-medium">{l.title}</span>
										<span className="block text-[12px] text-muted-foreground">{l.kind === "course" ? "Course" : "Deck"} · made {new Date(l.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}{l.live ? "" : " · no longer opens"}</span>
									</span>
									{l.live && (
										<button type="button" aria-label={`Copy link to ${l.title}`} onClick={() => void copy(l.code)} className="flex size-9 shrink-0 items-center justify-center rounded-lg hover:bg-foreground/[0.05] active:bg-foreground/[0.08]">
											<CopyIcon className="size-4 text-muted-foreground" />
										</button>
									)}
									<button type="button" data-testid="share-stop" onClick={() => void stop(l.code)} className="h-9 shrink-0 rounded-lg px-3 text-[13px] font-medium text-destructive hover:bg-destructive/10">Stop</button>
								</li>
							))}
						</ul>
					</Section>
				)}

				{overview && (
					<Section title="Courses" icon={<LibraryIcon className="size-3.5" />}>
						{overview.courses.length === 0 && <p className="px-4 py-3 text-[13.5px] text-muted-foreground">No courses yet.</p>}
						<ul className="divide-y divide-[var(--lh-hairline)]">
							{overview.courses.map((c) => (
								<ShareRow key={c.id} kind="course" id={c.id} title={c.title} detail={c.shareable ? `${c.lessons} lessons` : "Still planning"} disabled={!c.shareable}
									open={open === `course:${c.id}`} onToggle={() => toggle(`course:${c.id}`)} onCreated={load} autoScroll={courseParam === c.id} />
							))}
						</ul>
					</Section>
				)}

				{overview && (
					<Section title="Card decks" icon={<LayersIcon className="size-3.5" />}>
						{overview.decks === null && <p className="px-4 py-3 text-[13.5px] text-muted-foreground">Turn on the Flashcards plugin to share card decks.</p>}
						{overview.decks?.length === 0 && <p className="px-4 py-3 text-[13.5px] text-muted-foreground">No decks yet.</p>}
						<ul className="divide-y divide-[var(--lh-hairline)]">
							{overview.decks?.map((d) => (
								<ShareRow key={d.id} kind="deck" id={d.id} title={d.name} detail={`${d.cards} card${d.cards === 1 ? "" : "s"}`} disabled={d.cards === 0}
									open={open === `deck:${d.id}`} onToggle={() => toggle(`deck:${d.id}`)} onCreated={load} />
							))}
						</ul>
					</Section>
				)}

				{overview && <ImportFile />}
				{!overview && !error && <p className="mt-6 text-sm text-muted-foreground">Loading…</p>}
			</div>
		</PageShell>
	);
}

function Section({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
	return (
		<section className="mt-7">
			<h2 className="lh-caption mb-2 flex items-center gap-1.5 px-1">{icon}{title}</h2>
			<div className="lh-surface overflow-hidden rounded-2xl">{children}</div>
		</section>
	);
}

function ShareRow({ kind, id, title, detail, disabled, open, onToggle, onCreated, autoScroll }: {
	kind: ShareKind; id: string; title: string; detail: string; disabled: boolean; open: boolean; onToggle: () => void; onCreated: () => void; autoScroll?: boolean;
}) {
	const ref = useRef<HTMLLIElement>(null);
	useEffect(() => { if (autoScroll) ref.current?.scrollIntoView({ block: "start", behavior: "smooth" }); }, [autoScroll]);
	return (
		<li ref={ref} data-testid="share-row">
			<button type="button" disabled={disabled} onClick={onToggle} aria-expanded={open}
				className="flex w-full items-center gap-3 px-4 py-3 text-left disabled:opacity-60 hover:bg-foreground/[0.03]">
				<span className="min-w-0 flex-1">
					<span className="block truncate text-[14.5px] font-medium">{title}</span>
					<span className="block text-[12px] text-muted-foreground">{detail}</span>
				</span>
				{!disabled && (
					<span className="flex shrink-0 items-center gap-1 text-[13px] font-medium text-[var(--lh-accent-ink)]">
						Share <ChevronDownIcon className={cn("size-4 transition-transform", open && "rotate-180")} />
					</span>
				)}
			</button>
			{open && <div className="border-t border-[var(--lh-hairline)] bg-foreground/[0.015] px-4 py-4"><SharePanel kind={kind} id={id} onCreated={onCreated} /></div>}
		</li>
	);
}

/** Import a share file a friend sent (works without share links). */
function ImportFile() {
	const router = useRouter();
	const input = useRef<HTMLInputElement>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [done, setDone] = useState<ImportedShare | null>(null);

	const pick = async (file: File | undefined) => {
		if (!file) return;
		setBusy(true); setError(null); setDone(null);
		try {
			if (file.size > 2_000_000) throw new Error("That file is too big to be a share file.");
			let parsed: unknown;
			try { parsed = JSON.parse(await file.text()); } catch { throw new Error("This isn't a LearnHarness share file."); }
			setDone(await importSharePackageFile(parsed));
		} catch (e) { setError(e instanceof Error ? e.message : "Couldn't import the file."); }
		finally { setBusy(false); if (input.current) input.current.value = ""; }
	};

	return (
		<Section title="Import a share file">
			<div className="space-y-3 px-4 py-4">
				<p className="text-[13.5px] leading-relaxed text-muted-foreground">Got a <span className="font-mono text-[12.5px]">.learnharness.json</span> file from a friend? Import it to get your own copy.</p>
				<input ref={input} type="file" accept=".json,application/json" className="hidden" data-testid="share-import-input" onChange={(e) => void pick(e.target.files?.[0])} />
				<button type="button" disabled={busy} onClick={() => input.current?.click()} className="lh-btn-quiet flex h-10 items-center gap-2 rounded-lg px-3.5 text-[14px] font-medium disabled:opacity-50">
					<UploadIcon className="size-4 text-muted-foreground" /> {busy ? "Importing…" : "Choose file"}
				</button>
				{done && (
					<p role="status" className="text-[13.5px]">
						Added {done.kind === "course" ? `the course "${done.title}"` : `the deck "${done.deckName}" (${done.cards} cards)`}.{" "}
						<button type="button" onClick={() => router.push(importedHref(done))} className="font-medium text-[var(--lh-accent-ink)] underline-offset-2 hover:underline">Open it</button>
					</p>
				)}
				{error && <p role="alert" className="text-sm text-destructive">{error}</p>}
			</div>
		</Section>
	);
}

/** Page frame: on the phone a pushed screen with a back arrow. */
export function PageShell({ phone, title, onBack, children }: { phone: boolean; title: string; onBack: () => void; children: React.ReactNode }) {
	return (
		<div className="relative flex h-dvh min-w-0 flex-1 flex-col bg-background">
			{!phone && <div className="absolute left-3 top-2 z-10"><SidebarToggle /></div>}
			{phone && (
				<div className="flex h-12 shrink-0 items-center gap-1 border-b border-[var(--lh-hairline)] px-1.5 pt-[env(safe-area-inset-top)] phone-land:pl-[max(env(safe-area-inset-left),6px)]">
					<button type="button" aria-label="Back" data-testid="share-back" onClick={onBack} className="flex size-10 items-center justify-center rounded-full active:bg-accent">
						<ChevronLeftIcon className="size-6" />
					</button>
					<span className="min-w-0 truncate font-title text-[17px]">{title}</span>
				</div>
			)}
			<div className="min-h-0 flex-1 overflow-y-auto">
				<div className={cn(!phone && "mx-auto w-full max-w-[46rem]", phone && "phone-land:mx-auto phone-land:max-w-[40rem]")}>{children}</div>
			</div>
		</div>
	);
}
