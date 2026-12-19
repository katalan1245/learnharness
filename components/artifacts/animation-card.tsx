"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { DownloadIcon, MaximizeIcon } from "lucide-react";
import { downloadFile, slugFilename } from "@/components/artifacts/download";
import { DispatchCard, showsToolDispatch } from "@/components/artifacts/dispatch-card";
import { buildDemoSrcDoc, INITIAL_DEMO_BRIDGE_STATE, reduceDemoBridgeState, type DemoBridgeState } from "@/components/artifacts/demo-card";
import { PhoneSheet } from "@/components/phone/sheet";
import { buildAnimationDocument, type AnimationResult, type ArtifactPartProps } from "@/src/core";

/**
 * Teacher animations (docs/animations-plan.md). The tool part shows the
 * live dispatch card; the delivered steer renders AnimationOutputCard: the
 * scene inside the player runtime (src/core/animation-runtime.ts) in a
 * sandboxed iframe (allow-scripts only). The card tells the frame the app's
 * light/dark theme and whether it is on screen (it pauses when not).
 * 3D scenes get the bundled three.js inlined, fetched once per page.
 */

export function AnimationCard({ part }: ArtifactPartProps) {
	if (!showsToolDispatch(part)) return null;
	return <DispatchCard toolCallId={part.toolCallId} kind="animation" />;
}

let threeRequest: Promise<string> | null = null;
function loadThree(): Promise<string> {
	threeRequest ??= fetch("/api/animation/three").then((response) => {
		if (!response.ok) throw new Error(`three.js failed to load (${response.status})`);
		return response.text();
	});
	threeRequest.catch(() => { threeRequest = null; });
	return threeRequest;
}

type Scheme = "dark" | "light";
function currentScheme(): Scheme {
	return typeof document !== "undefined" && document.documentElement.classList.contains("dark") ? "dark" : "light";
}

const noSubscribe = () => () => {};

/** False during the server render and hydration, true after: the player
 *  document carries the theme, which only the client knows. */
function useMounted(): boolean {
	return useSyncExternalStore(noSubscribe, () => true, () => false);
}

/** Follow the app theme (the root's `dark` class). */
function useScheme(): Scheme {
	const [scheme, setScheme] = useState<Scheme>(currentScheme);
	useEffect(() => {
		const observer = new MutationObserver(() => setScheme(currentScheme()));
		observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
		return () => observer.disconnect();
	}, []);
	return scheme;
}

export function AnimationOutputCard({ output }: { output: unknown }) {
	const result = output as AnimationResult | undefined;
	if (!result || typeof result.scene !== "string" || typeof result.title !== "string") {
		return <div className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">Animation completed, but the result could not be displayed.</div>;
	}
	if (result.scene.length === 0) {
		return (
			<div className="rounded-2xl lh-surface p-4 text-card-foreground shadow-[var(--lh-shadow-md)]" data-testid="animation-card-failed">
				<div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
					Animation
					<span className="rounded bg-error/15 px-1.5 py-0.5 text-error">failed</span>
				</div>
				<p className="mt-2 text-sm text-muted-foreground">{result.notes ?? "The animation could not be built."}</p>
			</div>
		);
	}
	return <AnimationPlayer result={result} />;
}

function AnimationPlayer({ result }: { result: AnimationResult }) {
	const mode = result.mode === "3d" ? "3d" : "2d";
	const scheme = useScheme();
	// The document is built once with the theme at mount; later theme changes
	// go in as messages so playback position survives.
	const [initialScheme] = useState(scheme);
	const mounted = useMounted();
	const [three, setThree] = useState<string | null>(null);
	const [threeError, setThreeError] = useState<string | null>(null);
	useEffect(() => {
		if (mode !== "3d") return;
		let live = true;
		loadThree().then((source) => { if (live) setThree(source); }, (error: Error) => { if (live) setThreeError(error.message); });
		return () => { live = false; };
	}, [mode]);
	const html = useMemo(() => {
		if (!mounted || (mode === "3d" && !three)) return null;
		return buildAnimationDocument({ scene: result.scene, mode, scheme: initialScheme, threeSource: three ?? undefined });
	}, [result.scene, mode, initialScheme, three, mounted]);
	const srcDoc = useMemo(() => (html ? buildDemoSrcDoc(html) : null), [html]);
	const [expanded, setExpanded] = useState(false);
	const aspect = result.aspect && result.aspect > 0 ? result.aspect : 16 / 9;

	return (
		<div className="rounded-2xl lh-surface p-4 text-card-foreground shadow-[var(--lh-shadow-md)]" data-testid="animation-card" data-mode={mode}>
			<div className="flex items-center justify-between gap-2">
				<div className="flex min-w-0 items-center gap-2.5">
					<span className="lh-pill lh-pill-accent shrink-0">
						{mode === "3d" ? "3D" : "2D"} animation
					</span>
					<span className="truncate text-[13.5px] font-semibold tracking-[-0.01em] text-foreground">{result.title}</span>
				</div>
				<div className="flex shrink-0 items-center gap-1">
					<button type="button" aria-label="Open animation full screen" title="Full screen" onClick={() => setExpanded(true)} disabled={!srcDoc}
						data-testid="animation-expand"
						className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40 max-md:p-2.5">
						<MaximizeIcon className="size-3.5" />
					</button>
					<button type="button" aria-label="Download animation as HTML" title="Download as HTML" disabled={!html}
						onClick={() => html && downloadFile(`${slugFilename(result.title)}.html`, buildAnimationDocument({ scene: result.scene, mode, scheme, threeSource: three ?? undefined, autoplay: true }), "text/html")}
						data-testid="animation-download"
						className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40 max-md:p-2.5">
						<DownloadIcon className="size-3.5" />
					</button>
				</div>
			</div>
			{threeError ? (
				<p className="mt-2 text-sm text-error">{threeError}</p>
			) : srcDoc ? (
				<AnimationFrame title={result.title} srcDoc={srcDoc} scheme={scheme} testid="animation-iframe" className="mt-2" />
			) : (
				<div className="mt-2 flex items-center justify-center rounded-lg border text-xs text-muted-foreground" style={{ aspectRatio: aspect }}>{mode === "3d" ? "Loading 3D…" : null}</div>
			)}
			<PhoneSheet open={expanded} onClose={() => setExpanded(false)} title={result.title} full testid="animation-fullscreen"
				className="md:h-dvh md:w-screen md:max-w-none md:rounded-none md:pr-[env(safe-area-inset-right)] md:pl-[env(safe-area-inset-left)]">
				{expanded && srcDoc && (
					<div className="flex min-h-0 flex-1 items-start justify-center overflow-auto overscroll-contain px-2 pb-2" data-testid="animation-fullscreen-body">
						{/* Fit the stage to the screen: its height is the width / aspect plus ~110px of caption and controls. */}
						<div style={{ width: `min(100%, calc((100dvh - 170px) * ${aspect}))` }}>
							<AnimationFrame title={result.title} srcDoc={srcDoc} scheme={scheme} testid="animation-fullscreen-iframe" />
						</div>
					</div>
				)}
			</PhoneSheet>
		</div>
	);
}

function AnimationFrame({ title, srcDoc, scheme, testid, className = "" }: { title: string; srcDoc: string; scheme: Scheme; testid: string; className?: string }) {
	const ref = useRef<HTMLIFrameElement | null>(null);
	const [bridge, setBridge] = useState<DemoBridgeState>(INITIAL_DEMO_BRIDGE_STATE);
	const visible = useRef(false);
	const post = (message: object) => ref.current?.contentWindow?.postMessage({ type: "lh-anim", ...message }, "*");

	useEffect(() => {
		const onMessage = (event: MessageEvent) => {
			if (!ref.current || event.source !== ref.current.contentWindow) return;
			setBridge((prev) => reduceDemoBridgeState(prev, event.data));
		};
		window.addEventListener("message", onMessage);
		return () => window.removeEventListener("message", onMessage);
	}, []);
	useEffect(() => {
		const node = ref.current;
		if (!node || typeof IntersectionObserver === "undefined") return;
		const observer = new IntersectionObserver(([entry]) => {
			visible.current = Boolean(entry?.isIntersecting && entry.intersectionRatio >= 0.4);
			post({ visible: visible.current });
		}, { threshold: [0, 0.4, 0.8] });
		observer.observe(node);
		return () => observer.disconnect();
	}, []);
	useEffect(() => { post({ scheme }); }, [scheme]);

	return (
		<iframe
			ref={ref}
			title={title}
			sandbox="allow-scripts"
			srcDoc={srcDoc}
			scrolling="no"
			onLoad={() => post({ scheme, visible: visible.current })}
			className={`block w-full rounded-lg border ${className}`}
			style={{ height: bridge.height ?? 360, boxSizing: "content-box" }}
			data-testid={testid}
		/>
	);
}
