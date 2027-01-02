"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { MenuShell } from "@/components/menu-shell";
import { DeleteFolderDialog, DeleteSessionDialog, folderDeleteCopy, type DeleteDialogCopy } from "@/components/delete-session-dialog";
import { clearOpeningPrompt } from "@/components/opening-prompt";
import type { ChatDeleteMode, ThemeMode } from "@/src/core";
import { ActivityIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, ClipboardCheckIcon, DumbbellIcon, FileTextIcon, FolderIcon, FolderPlusIcon, GraduationCapIcon, LibraryIcon, NetworkIcon, PanelLeftCloseIcon, PanelLeftOpenIcon, PlusIcon, SearchIcon, SettingsIcon, TrendingUpIcon } from "lucide-react";
import { phoneTabOf, usePhone } from "@/components/phone/use-phone";
import { usePhoneKeyboard } from "@/components/phone/keyboard";
import { PhoneBackButton, useTrackInAppNavigation } from "@/components/phone/back-button";
import { PhoneTabBar } from "@/components/phone/tab-bar";
import { PhoneActivityScreen } from "@/components/phone/activity-screen";
import { PhoneLongPressArea, PhoneSessionSwipe, usePhoneLongPress, PhoneMoveSheet, orderedFolders } from "@/components/phone/session-actions";
import { PhoneSheet, SheetRow } from "@/components/phone/sheet";
import { ActivitySection, toBlobs, useActivity } from "@/components/activity-dock";
import { CoursesScreen } from "@/components/courses/courses-screen";
import { CoverageMenuBlock } from "@/components/extraction-coverage";
import { LhMark } from "@/components/lh-mark";
import { BrailleSpinner } from "@/components/braille-spinner";
import { KeyboardShortcuts } from "@/components/keyboard-shortcuts";
import { StudyClock } from "@/components/study-clock";
import { SettingsDialogProvider, useSettingsDialog } from "@/components/settings/settings-dialog.tsx";
import { PapersList, usePapersAvailable } from "@/components/papers/papers-list";
import { Hint } from "@/components/ui/hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { buildSessionTree, flattenSessionTree, folderDeletionScope, placementOf, type FolderDeletionScope, type SessionTreeNode } from "@/src/core";
import { useSourceDirectory } from "@/components/source-directory";
import { NewFolderRow, SidebarFolderRow, SidebarFolderRule, SIDEBAR_COMPACT_ROW, sidebarNameFont, sidebarRail, sidebarRowBox, useOpenFolders, useSidebarDrop } from "@/components/sidebar-folders";
import { useAppearance } from "@/components/settings/appearance";
import { SourceDragRow } from "@/components/source-folder-tree";
import { OverlayScrollArea } from "@/components/overlay-scroll";
import { useServerEvent, useServerResync } from "@/components/server-events";
import type { ChatListItem } from "@/src/core";
import { bindingForAction, formatBinding, kbdEventForAction, type KeyAction } from "@/src/core";
import { notifySettingsSaved } from "@/components/settings-signal";
import { PluginWidgets } from "@/components/plugins";
import { PluginSidebarActions } from "@/components/plugin-chrome";
import { HostContentRootContext, HostRouteLifetimeProvider } from "@/components/host-content-root";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import { InteractionLayersProvider, useInteractionLayers, useOptionalInteractionLayers } from "@/components/interaction-layers";
import { StartupMessage, type StartupMessageOffer } from "@/components/startup-message";

/**
 * Toggleable sidebar — NOT a modal drawer: no backdrop, no focus theft. It
 * sits inline next to the content and can stay open while working in a
 * session. Open state persists across pages (provider lives in the root
 * layout) and across reloads (localStorage).
 */

const STORAGE_KEY = "lh:sidebar-open";

/*
 * Narrow-window behavior (owner, 2026-09-17): below SIDEBAR_AUTOCLOSE the
 * sidebar would squeeze the page below the 640px window floor (the two
 * numbers compose: 640 + 288 sidebar = 928), so it auto-closes — and
 * auto-RESTORES when the window widens again (owner choice: the sidebar
 * pops back, not a manual re-open). The whole behavior is one expression:
 * rendered = pref && !narrow, where pref is the persisted user choice.
 * Manual closes persist and stay closed; auto-close does not touch the
 * preference. Opening the sidebar while narrow asks the Electron shell to
 * widen the window to the threshold (window.lh.expandWindow, IPC in
 * electron/main.cjs) — the resize listener flips `narrow` and the sidebar
 * appears. In the plain browser there is no window to widen and no
 * suppression — a narrow tab opens the sidebar if the user says so.
 *
 * Mirrors SIDEBAR_AUTOCLOSE in electron/main.cjs — keep in sync.
 */
import type { ChatGPTControlBridge, NativeSubscriptionControlBridge } from "@/src/core";
import type { UpdateState } from "@/components/settings/update-settings.tsx";
import { FilePathDropZone } from "@/components/file-path-drop-zone";
import type { DesktopUIPreferences } from "@/components/ui-preferences";
export const SIDEBAR_AUTOCLOSE = 928;

// Module scope, guarded for SSR (the server has no navigator).
const IS_ELECTRON = typeof navigator !== "undefined" && navigator.userAgent.includes("Electron");

declare global {
	interface Window {
		/** Preload bridge (electron/preload.cjs) — Electron only, absent in the browser. */
		lh?: {
			/** Read-only host OS; determines the native-control gutter. */
			platform?: string;
			/** Resolve an OS-backed File without copying/uploading its contents. */
			getPathForFile?: (file: File) => string;
			/** Choose one original directory path, without reading its contents. */
			chooseAttachmentFolder?: () => Promise<string | null>;
			/** Open only the app-owned community plugins directory. */
			openPluginsFolder?: () => Promise<void>;
			/** Host-owned device UI preferences. Not a plugin API. */
			uiPreferences?: DesktopUIPreferences;
			/** External Next desktop-dev uses the server's web connections. */
			subscriptionTransport?: "desktop" | "web";
			openSubscriptionBrowser?: (action: string) => Promise<void>;
			chatgpt?: ChatGPTControlBridge;
			subscriptions?: NativeSubscriptionControlBridge;
			/** Optional minimum viewport width in CSS pixels; no argument keeps the sidebar behavior. */
			expandWindow: (minimumCssWidth?: number) => void;
			/** Native chrome follows the active theme (theme wave): main sets
			 *  themeSource and repaints the window background / overlay. */
			setAppearance?: (a: { mode: ThemeMode; background: string }) => void;
			/** The zoom truth (owner round 7): subscribes to "lh:zoom" pushes; returns unsubscribe. */
			onZoom?: (cb: (factor: number) => void) => () => void;
			getZoom?: () => Promise<number>;
			/** Observational update events and a snapshot for late subscribers. */
			onUpdateStatus?: (cb: (status: UpdateState) => void) => () => void;
			getUpdateState?: () => Promise<UpdateState>;
			/** Explicit manual check also downloads and stages available updates (Mac: check only). */
			checkForUpdates?: () => Promise<void>;
			/** Restart to install; on the unsigned Mac build, open the release page. */
			installUpdate?: () => void;
			onOpenSettings?: (cb: (section: string) => void) => () => void;
			takeStartupMessage?: () => Promise<StartupMessageOffer | null>;
			dismissStartupMessage?: (id: string) => Promise<boolean>;
		};
	}
}

const SidebarContext = createContext<{ open: boolean; requestedOpen: boolean; toggle: () => void }>({
	open: false,
	requestedOpen: false,
	toggle: () => {},
});

export function useSidebar() {
	return useContext(SidebarContext);
}

export function SidebarProvider({ children }: { children: React.ReactNode }) {
	useEffect(() => {
		const bridge = window.lh?.chatgpt;
		if (!bridge) return;
		const off = bridge.onChange((notifyCatalogReaders) => {
			if (notifyCatalogReaders !== false) notifySettingsSaved("keys");
		});
		notifySettingsSaved("keys"); // cover changes missed before this root-lifetime subscription
		return off;
	}, []);
	// Start closed so server and client first-render agree (no hydration
	// mismatch); the stored value is applied after mount.
	const [open, setOpen] = useState(false);
	const [narrow, setNarrow] = useState(false);
	// Phone layout (Phase 6): the sidebar never shows; Sessions is a tab.
	const phone = usePhone();
	const pathname = usePathname();
	const [mounted, setMounted] = useState(false);

	useEffect(() => {
		// Electron shell detection (merged chrome, 2026-09-17): keys the
		// .lh-electron CSS (app/globals.css) that turns the header bands
		// into the window's drag surface. Post-mount only — server HTML
		// and first client render must agree (no hydration mismatch),
		// and in the plain browser the class never appears.
		if (IS_ELECTRON) {
			document.documentElement.classList.add("lh-electron");
			document.documentElement.dataset.lhPlatform = window.lh?.platform ?? "";
		}

		// THE ZOOM TRUTH (owner round 7, 2026-10-05): ⌘±/⌘0 zoom the UI
		// (Electron zoomFactor) while the native traffic lights stay
		// physical-fixed — the CSS gutter lengths divide by this factor so
		// their RENDERED size never moves. getZoom covers the first-paint
		// race; every later change arrives as an lh:zoom push.
		const setZoomVar = (factor: number) =>
			document.documentElement.style.setProperty("--lh-zoom", String(factor));
		const off = window.lh?.onZoom?.(setZoomVar);
		void window.lh?.getZoom?.().then(setZoomVar);

		const stored = localStorage.getItem(STORAGE_KEY);
		// Default: open (first run introduces the sidebar).
		setOpen(stored === null ? true : stored === "1");
		setMounted(true);
		return () => off?.();
	}, []);

	// Narrow-window auto-close/auto-restore (see SIDEBAR_AUTOCLOSE note):
	// fires only on actual resizes — a boolean compare, no layout work.
	// Both this and the mount effect land before the first paint, so a
	// narrow window never flashes the open sidebar on load.
	useEffect(() => {
		if (!IS_ELECTRON) return; // plain-browser tabs open freely
		const onResize = () => setNarrow(window.innerWidth < SIDEBAR_AUTOCLOSE);
		onResize();
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);

	const toggle = useCallback(() => {
		// Opening while narrow (auto-closed, or the user's own closed-at-
		// narrow): ask the shell to widen to the threshold — the resize
		// listener flips `narrow` and the sidebar appears. The preference
		// persists like any other open, so a restart at a narrow width
		// still auto-restores when widened.
		if (narrow && !open) {
			localStorage.setItem(STORAGE_KEY, "0");
			setOpen(true);
			window.lh?.expandWindow();
			return;
		}
		setOpen((v) => {
			localStorage.setItem(STORAGE_KEY, v ? "0" : "1");
			return !v;
		});
	}, [narrow, open]);

	// ⌘B: the global shortcut dispatches kbdEventForAction("toggle-sidebar")
	// and the context answers on exactly that name — the shared spelling
	// is the fix for the interlude bug (the listener sat on the pre-
	// convention name "lh:toggle-sidebar" while the dispatcher sent
	// "lh:kbd-toggle-sidebar", so ⌘B silently did nothing; owner
	// 2026-09-25).
	useEffect(() => {
		const event = kbdEventForAction("toggle-sidebar");
		const onToggle = () => toggle();
		window.addEventListener(event, onToggle);
		return () => window.removeEventListener(event, onToggle);
	}, [toggle]);

	return (
		<SidebarContext.Provider value={{ open: open && !narrow && !phone, requestedOpen: open, toggle }}>
			{/* transitions gated on mount: no slide-in flash on page load */}
			<div data-app-frame="" data-sidebar-closed={!(open && !narrow && !phone) ? "" : undefined} data-phone-tabs={phone && pathname === "/" ? "" : undefined} className={cn("flex h-dvh", mounted && "[&_.sidebar-motion]:transition-[width,margin,opacity]")}>{children}</div>
		</SidebarContext.Provider>
	);
}

const sidebarToggleFootprint = (open: boolean) => cn("sidebar-motion h-9 shrink-0 duration-200",
	open ? "w-0 -mr-3" : "w-9 mr-0 lh-closed-toggle");

/** Reserve the toggle's animated width and native traffic-light gutter
 * in a separate paint layer without adding a second control or drag mask. */
export function SidebarToggleSpacer() {
	const { open } = useSidebar();
	return <span aria-hidden="true" className={sidebarToggleFootprint(open)} />;
}

/** Hamburger for page headers — only visible when the sidebar is closed.
 *
 *  Owner, round 6c: the toggle is ALWAYS MOUNTED, owning a slot whose
 *  width+margin animate in LOCKSTEP with the sidebar's own width
 *  transition (same duration-200, same easing, both gated on mount) —
 *  before, it mounted/unmounted in one frame, so its 48px footprint
 *  (button + gap) popped and dragged the title and chips sideways while
 *  the sidebar was still mid-slide. When open the slot is exactly zero
 *  (w-0 -mr-3: width 0, the negative margin cancels the header's gap-3),
 *  so resting layouts are pixel-identical to the old conditional render.
 *  The icon fades with the slot and is clipped by it as it collapses —
 *  no popping in either direction. */
export function SidebarToggle() {
	// Phone layout: the top bar's leading control is the back arrow.
	return usePhone() ? <PhoneBackButton /> : <DesktopSidebarToggle />;
}

function DesktopSidebarToggle() {
	const { open, toggle } = useSidebar();
	return (
		<span className={cn(sidebarToggleFootprint(open), "lh-no-drag relative flex overflow-hidden")}>
			<Hint label="Open sidebar" action="toggle-sidebar">
			<Button
				variant="ghost"
				size="icon"
				aria-label="Open sidebar"
				aria-hidden={open}
				tabIndex={open ? -1 : 0}
				onClick={toggle}
				className={cn("sidebar-motion duration-200", open ? "pointer-events-none opacity-0" : "opacity-100")}
			>
				{/* Owner, round 6: size-4, SAME as the close glyph — the toggle
				    must not grow when the sidebar is closed (it did: size-5 here).
				    The small look is the standard, both directions. */}
				<PanelLeftOpenIcon className="size-4" />
			</Button>
			</Hint>
		</span>
	);
}

/**
 * The row's status indicator (owner, minimal-color round): the braille
 * spinner, ONLY while a teach turn is in flight — monochrome motion, the
 * terminal's own glyph, existing exactly as long as the work does and
 * vanishing the moment it ends. Every other state renders NOTHING:
 * phases only advance (all sessions end in Teaching — phase-as-signal was
 * decoration, now retired app-wide), and question-pending is the dominant
 * RESTING state of real sessions — a resting state has no scan value, so
 * the meta line's "Waiting for input" text carries it. Idle is the
 * absence of a signal, by design.
 */
function SessionStatus({ busy }: { busy: boolean }) {
	if (!busy) return null;
	return <BrailleSpinner />;
}

/** Compact "how long ago": "just now", "5m ago", "3h ago", "2d ago",
 *  then a plain date. How long a session has been WAITING matters more
 *  than an absolute timestamp. Beyond a week the date renders ISO
 *  (YYYY-MM-DD, zero-padded) — the international standard: unambiguous
 *  in any locale and it sorts (owner, typography round 5; the old
 *  M/D/YYYY was the US convention. A user-locale setting can come later
 *  — trivial, a format function swap). Pure — exported for tests. */
export function timeAgo(iso: string, now = new Date()): string {
	const ms = now.getTime() - new Date(iso).getTime();
	if (ms < 60_000) return "just now";
	const min = Math.floor(ms / 60_000);
	if (min < 60) return `${min}m ago`;
	const h = Math.floor(min / 60);
	if (h < 24) return `${h}h ago`;
	const d = Math.floor(h / 24);
	if (d < 7) return `${d}d ago`;
	const date = new Date(iso);
	const mm = String(date.getMonth() + 1).padStart(2, "0");
	const dd = String(date.getDate()).padStart(2, "0");
	return `${date.getFullYear()}-${mm}-${dd}`;
}

/** The row's second line: the state when a state exists (waiting/working),
 *  otherwise just how long ago. The message count is DROPPED (owner,
 *  typography round 5): it informed no decision — clutter. messageCount
 *  still rides the API payload, so this is a one-line flip back if it's
 *  ever wanted. */
function sessionMeta(chat: ChatListItem): string {
	if (chat.compacting) return `Compacting context · ${timeAgo(chat.updatedAt)}`;
	if (chat.pendingQuestion) return `Waiting for input · ${timeAgo(chat.updatedAt)}`;
	if ((chat.kind ?? "teach") === "practice" && chat.pendingProblem) {
		return `Problem waiting · ${timeAgo(chat.updatedAt)}`;
	}
	if (chat.busy) return "Working…";
	return timeAgo(chat.updatedAt);
}

/**
 * One session row: the status spinner (only while working), then title +
 * state-aware meta. Exported for render tests — pure function of the
 * list item.
 */
/** Desktop sidebar width: the learner drags its right edge (220–480px,
 *  remembered per device); double-clicking the edge resets to 288px. */
export const SIDEBAR_WIDTH = { min: 220, max: 480, default: 288 } as const;
const WIDTH_KEY = "lh:sidebar-width";
export const clampSidebarWidth = (px: number) => Math.round(Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, px)));

function useSidebarWidth() {
	const [width, setWidth] = useState<number>(SIDEBAR_WIDTH.default);
	const [resizing, setResizing] = useState(false);
	useEffect(() => {
		const stored = Number(localStorage.getItem(WIDTH_KEY));
		if (Number.isFinite(stored) && stored > 0) setWidth(clampSidebarWidth(stored));
	}, []);
	const save = (px: number) => { const next = clampSidebarWidth(px); setWidth(next); localStorage.setItem(WIDTH_KEY, String(next)); };
	const handleProps = {
		onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
			if (event.button !== 0) return;
			event.preventDefault();
			const target = event.currentTarget;
			target.setPointerCapture(event.pointerId);
			const startX = event.clientX, startWidth = width;
			setResizing(true);
			const move = (e: PointerEvent) => setWidth(clampSidebarWidth(startWidth + e.clientX - startX));
			const end = (e: PointerEvent) => {
				target.removeEventListener("pointermove", move);
				target.removeEventListener("pointerup", end);
				target.removeEventListener("pointercancel", end);
				setResizing(false);
				save(startWidth + e.clientX - startX);
			};
			target.addEventListener("pointermove", move);
			target.addEventListener("pointerup", end);
			target.addEventListener("pointercancel", end);
		},
		onDoubleClick() { save(SIDEBAR_WIDTH.default); },
		onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
			const step = event.shiftKey ? 40 : 10;
			if (event.key === "ArrowLeft") { event.preventDefault(); save(width - step); }
			else if (event.key === "ArrowRight") { event.preventDefault(); save(width + step); }
			else if (event.key === "Home") { event.preventDefault(); save(SIDEBAR_WIDTH.min); }
			else if (event.key === "End") { event.preventDefault(); save(SIDEBAR_WIDTH.max); }
		},
	};
	return { width, resizing, handleProps };
}

export function SessionRow(props: Parameters<typeof SessionRowView>[0]) {
	const longPress = usePhoneLongPress(props.phone ? props.onLongPress : undefined);
	return <SessionRowView {...props} longPress={longPress} />;
}

function SessionRowView({
	chat,
	active,
	onOpen,
	kbdSelected = false,
	onContextMenu,
	depth = 0,
	compact = false,
	phone = false,
	onLongPress: _onLongPress,
	longPress,
}: {
	chat: ChatListItem;
	/** Phone layout: taller rows, larger type, long-press opens the menu. */
	phone?: boolean;
	onLongPress?: (anchor: HTMLElement) => void;
	longPress?: ReturnType<typeof usePhoneLongPress>;
	compact?: boolean;
	active: boolean;
	onOpen: () => void;
	/** Folder depth in the sidebar tree (0 = unfiled). */
	depth?: number;
	/** Keyboard-cycle highlight (shortcut wave A: Alt+↑/↓ + Alt+Enter) —
	 *  visually distinct from the active session, which stays filled. */
	kbdSelected?: boolean;
	/** Right-click opens the context menu (wave 6: Rename / Delete). */
	onContextMenu?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
	const practice = (chat.kind ?? "teach") === "practice";
	const status = sessionStatus(chat);
	const KindIcon = practice ? DumbbellIcon : GraduationCapIcon;
	return (
		<button
			type="button"
			onClick={(e) => { if (longPress?.consumeClick()) { e.preventDefault(); return; } onOpen(); }}
			onContextMenu={onContextMenu}
			{...longPress?.handlers}
			data-testid={kbdSelected ? "session-row-kbd" : "session-row"}
			data-session-id={chat.id}
			data-active={active ? "" : undefined}
			className={cn(
				"group/row relative flex w-full items-center text-left transition-colors",
				phone
					? "min-h-16 gap-3 py-2.5 pr-4 active:bg-foreground/[0.06] [-webkit-touch-callout:none] select-none"
					: cn("gap-2.5 rounded-lg pr-2.5 hover:bg-foreground/[0.045]", compact ? SIDEBAR_COMPACT_ROW : "min-h-9 py-1.5"),
				active && "bg-foreground/[0.07] shadow-[inset_0_0_0_1px_var(--lh-hairline)] hover:bg-foreground/[0.07]",
				kbdSelected && !active && "bg-[var(--lh-accent-soft)] shadow-[inset_0_0_0_1px_var(--lh-accent-line)]",
			)}
			style={{ paddingLeft: phone ? sidebarRowBox(depth).paddingLeft : Math.max(8, sidebarRowBox(depth).paddingLeft - 4) }}
		>
			{/* Kind tile: the session's mode at a glance — teaching cap or
			    practice dumbbell — lit in the accent while the row is open. */}
			<span aria-hidden="true" className={cn(
				"relative flex shrink-0 items-center justify-center rounded-md border transition-colors",
				phone ? "size-9 rounded-[10px]" : compact ? "size-5" : "size-6",
				active
					? "border-[var(--lh-accent-line)] bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]"
					: "border-[var(--lh-hairline)] bg-foreground/[0.03] text-muted-foreground group-hover/row:text-foreground",
			)}>
				{chat.busy || chat.compacting ? <SessionStatus busy /> : <KindIcon className={phone ? "size-4" : compact ? "size-3" : "size-3.5"} />}
			</span>
			<span className="min-w-0 flex-1">
				<span className="flex items-baseline gap-2">
					<span className={cn("min-w-0 flex-1 truncate", phone ? "text-[16px] font-medium leading-snug tracking-[-0.01em]" : "text-[13.5px] font-medium leading-5 tracking-[-0.006em]", !active && !phone && "text-foreground/90")}>{chat.title}</span>
					{(phone || !compact) && <time className={cn("shrink-0 font-mono text-muted-foreground/80", phone ? "text-[12px]" : "text-[11px]")}>{shortAgo(chat.updatedAt)}</time>}
				</span>
				{(phone || !compact) && status && (
					<span className={cn("mt-1 flex items-center gap-1.5 text-muted-foreground", phone ? "text-[13px]" : "text-[12px] leading-4")}>
						<span className={cn("lh-pill", status.tone)}>{status.dot && <span className="lh-pill-dot" />}{status.label}</span>
					</span>
				)}
				{phone && !status && <span className="mt-0.5 block text-[13px] text-muted-foreground">{practice ? "Practice" : "Teaching"}</span>}
			</span>
		</button>
	);
}

/** The row's state pill (sleek): only states worth scanning for get one. */
export function sessionStatus(chat: ChatListItem): { label: string; tone: string; dot?: boolean } | null {
	if (chat.compacting) return { label: "Compacting", tone: "lh-pill-muted" };
	if (chat.busy) return { label: "Working", tone: "lh-pill-accent", dot: true };
	if (chat.pendingQuestion) return { label: "Your turn", tone: "lh-pill-warning", dot: true };
	if ((chat.kind ?? "teach") === "practice" && chat.pendingProblem) return { label: "Problem waiting", tone: "lh-pill-warning", dot: true };
	return null;
}

/** "now", "5m", "3h", "2d", "Oct 10" — the right-aligned row time. */
export function shortAgo(iso: string, now = new Date()): string {
	const ms = now.getTime() - new Date(iso).getTime();
	const min = Math.floor(ms / 60_000);
	if (min < 1) return "now";
	if (min < 60) return `${min}m`;
	const h = Math.floor(min / 60);
	if (h < 24) return `${h}h`;
	const d = Math.floor(h / 24);
	if (d < 7) return `${d}d`;
	const date = new Date(iso);
	return date.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(date.getFullYear() !== now.getFullYear() ? { year: "2-digit" } : {}) });
}

/** Sleek root order outside search: folders first, then loose sessions,
 *  each keeping its own order. */
export function foldersFirst<T extends { type: string }>(nodes: T[]): T[] {
	return [...nodes.filter((n) => n.type === "folder"), ...nodes.filter((n) => n.type !== "folder")];
}

/** The time bucket a root-level session is listed under. */
export function recencyGroup(iso: string, now = new Date()): string {
	const d = new Date(iso);
	const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
	const diff = Math.round((day(now) - day(d)) / 86_400_000);
	if (diff <= 0) return "Today";
	if (diff === 1) return "Yesterday";
	if (diff < 7) return "Previous 7 days";
	if (diff < 30) return "Previous 30 days";
	return d.getFullYear() === now.getFullYear()
		? d.toLocaleDateString("en-US", { month: "long" })
		: d.toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

/** A keyboard-hint chip showing an action's LIVE binding (client only:
 *  user rebinds live in localStorage). */
export function KbdHint({ action, className }: { action: KeyAction; className?: string }) {
	const [text, setText] = useState("");
	useEffect(() => { setText(formatBinding(bindingForAction(action))); }, [action]);
	if (!text) return null;
	return <span className={cn("flex items-center", className)} aria-hidden="true"><kbd className="lh-kbd tracking-[0.12em]">{text}</kbd></span>;
}

/** A sidebar place (Graph, Courses, Papers, Progress): icon + label, a lit
 *  accent tick on the active one, the shortcut on hover. */
function SidebarNavItem({ icon: Icon, label, active, onClick, action, testid }: {
	icon: React.ComponentType<{ className?: string }>;
	label: string;
	active: boolean;
	onClick: () => void;
	action?: KeyAction;
	testid?: string;
}) {
	return (
		<button
			type="button"
			data-testid={testid}
			title={label}
			aria-current={active ? "page" : undefined}
			onClick={onClick}
			className={cn(
				"group/nav relative flex h-8 min-w-0 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors",
				active ? "bg-foreground/[0.07] text-foreground shadow-[inset_0_0_0_1px_var(--lh-hairline)]" : "text-muted-foreground hover:bg-foreground/[0.045] hover:text-foreground",
			)}
		>
			{active && <span aria-hidden="true" className="absolute top-2 bottom-2 -left-3 w-[3px] rounded-r-full bg-[var(--lh-accent)] shadow-[0_0_10px_var(--lh-accent)]" />}
			<Icon className={cn("size-4 shrink-0", active ? "text-[var(--lh-accent-ink)]" : "")} />
			<span className="min-w-0 flex-1 truncate text-left">{label}</span>
			{action && <KbdHint action={action} className="opacity-0 transition-opacity group-hover/nav:opacity-100" />}
		</button>
	);
}

/** The inline-rename row (wave 6): same geometry as SessionRow, but the
 *  title line becomes a text input — select-all on entry (the click means
 *  "replace", the header rename's rule), Enter/blur commits, Esc discards.
 *  The row retains the list's density mid-edit. */
export function RenameRow({ chat, onCommit, onCancel, depth = 0, compact = false }: { chat: ChatListItem; onCommit: (next: string) => void; onCancel: () => void; depth?: number; compact?: boolean }) {
	const [draft, setDraft] = useState(chat.title);
	const interactions = useOptionalInteractionLayers();
	const inputRef = useRef<HTMLInputElement | null>(null);
	useEffect(() => {
		const el = inputRef.current;
		if (el) {
			el.focus();
			el.select();
		}
	}, []);
	return (
		<div
			data-testid="session-rename-row"
			className={cn("relative flex w-full items-center bg-accent pr-3", compact ? SIDEBAR_COMPACT_ROW : "py-2")}
			style={{ paddingLeft: sidebarRowBox(depth).paddingLeft }}
		>
			{/* NOTHING MOVES (owner, polish round): an idle row renders no
			    status spacer (SessionStatus is null when not busy), so the
			    title starts at the row's own px-3 — 12px in. The old rename
			    row always carried a 14px spacer + gap + the input's border
			    and padding, landing the text ~41px in (and the meta with
			    it). The input here is borderless and padding-free at the
			    exact title x; the underline is the only editing cue. */}
			<span className="flex min-w-0 w-full flex-col">
				<input
					ref={inputRef}
					value={draft}
					spellCheck={false}
					onChange={(e) => setDraft(e.target.value)}
					onBlur={() => onCommit(draft)}
					onKeyDown={(e) => {
						if (e.key === "Enter") e.currentTarget.blur();
						if (e.key === "Escape") {
							if (interactions && !interactions.isElementEligible(e.currentTarget)) return;
							interactions?.claimEscape(e);
							e.stopPropagation(); // discard, not also the sidebar/chat chains
							onCancel();
						}
					}}
					aria-label="Rename session"
					data-testid="session-rename-input"
					className={cn("w-full min-w-0 truncate border-0 border-b border-border bg-transparent px-0 text-foreground outline-none", compact ? sidebarNameFont(true) : "lh-input")}
				/>
				{!compact && <span className="block truncate text-xs text-muted-foreground">{sessionMeta(chat)}</span>}
			</span>
		</div>
	);
}

/** The three-way kind filter (practice sessions, owner 2026-10-04):
 *  Teaching / All / Practice — a client-side filter over the same
 *  snapshot, persisted in localStorage, defaulting to All. */
export type SessionKindFilter = "teach" | "all" | "practice";
const KIND_FILTER_KEY = "lh:session-kind-filter";

function SessionsSidebar({ phone = false }: { phone?: boolean }) {
	const { appearance: { compactSessionList } } = useAppearance();
	const interactions = useInteractionLayers();
	const { open: sidebarOpen, toggle } = useSidebar();
	const sidebarWidth = useSidebarWidth();
	// Phone layout (Phase 6): this list IS the Sessions tab — always open.
	const open = phone || sidebarOpen;
	const [chats, setChats] = useState<ChatListItem[] | null>(null);
	const [query, setQuery] = useState("");
	const [kindFilter, setKindFilter] = useState<SessionKindFilter>("all");
	useEffect(() => {
		const stored = window.localStorage.getItem(KIND_FILTER_KEY);
		if (stored === "teach" || stored === "all" || stored === "practice") setKindFilter(stored);
	}, []);
	// The Papers list (paper reader, cloud only): a fourth choice beside the
	// session filters; picking a filter goes back to the sessions.
	const papersAvailable = usePapersAvailable();
	const [papersView, setPapersView] = useState(false);
	const setFilter = useCallback((f: SessionKindFilter) => {
		setKindFilter(f);
		setPapersView(false);
		window.localStorage.setItem(KIND_FILTER_KEY, f);
	}, []);
	const pathname = usePathname();
	const router = useRouter();
	const { open: openSettings } = useSettingsDialog();
	// The papers list under the search is the phone's Papers chip; on the PC
	// the sidebar's Papers button opens the /papers page instead.
	// Going to a place (Graph, Courses or Progress) closes the papers list, so only
	// that place reads as selected. The clicks close it too, for a click
	// on the page you are already on.
	useEffect(() => {
		if (pathname === "/" || pathname.startsWith("/courses") || pathname.startsWith("/papers") || pathname.startsWith("/progress") || pathname.startsWith("/exams")) setPapersView(false);
	}, [pathname]);

	/* New session (owner, 2026-09-13): NO POST — the button opens the
	   sessionless draft view; the session is created only when the first
	   message is sent (and that message becomes its title). Search: a
	   client-side filter over the poll snapshot — no server round trip. */
	const newSession = useCallback(() => {
		router.push("/chat/new");
	}, [router]);

	/* FUZZY (owner round 8, 2026-10-05): subsequence match ranked by
	 * fuzzyScore — prefix beats word-boundary beats scattered. FOLDERS
	 * (approved plan): the list is the shared source organization's tree;
	 * the type filter still narrows sessions first, search keeps matching
	 * titles only, and each tree level ranks by match while searching.
	 * Outside search every level orders by recent activity. Any active
	 * filter or search hides folders without matches. */
	const { directory, failure: folderFailure, clearFailure: clearFolderFailure, reportFailure: reportFolderFailure, change: changeFolders } = useSourceDirectory(open);
	const organization = directory?.organization;
	const { openFolders, setOpen: setFolderOpen } = useOpenFolders();
	const searching = query.trim() !== "";
	// Search shows every folder open; collapsing one there affects only that
	// search, never the remembered open/closed state.
	const [searchFolds, setSearchFolds] = useState<{ query: string; ids: ReadonlySet<string> }>({ query: "", ids: new Set() });
	const searchFolded = useCallback((id: string) => searchFolds.query === query && searchFolds.ids.has(id), [searchFolds, query]);
	const isFolderOpen = useCallback((id: string) => searching ? !searchFolded(id) : openFolders.has(id), [searching, searchFolded, openFolders]);
	const toggleFolder = useCallback((id: string) => {
		if (searching) {
			setSearchFolds((previous) => {
				const ids = new Set(previous.query === query ? previous.ids : []);
				if (ids.has(id)) ids.delete(id); else ids.add(id);
				return { query, ids };
			});
			return;
		}
		setFolderOpen(id, !openFolders.has(id));
	}, [searching, query, openFolders, setFolderOpen]);
	const tree = useMemo(() => {
		if (!chats) return null;
		// Course chats (planning and lessons) live on their course page; they
		// show here only while searching (docs/archive/courses-plan.md).
		const searchingNow = query.trim() !== "";
		const include = (c: ChatListItem) => (searchingNow || !c.course) && (kindFilter === "all" || (c.kind ?? "teach") === kindFilter);
		const built = buildSessionTree(chats, organization, { query, include });
		// Sleek: outside search, the root lists folders first, then the loose
		// sessions under recency captions (Today, Yesterday, …). Reordering
		// the tree itself keeps the keyboard walk in visual order.
		return searchingNow ? built : foldersFirst(built);
	}, [chats, kindFilter, organization, query]);
	const rows = useMemo(() => tree && flattenSessionTree(tree, isFolderOpen), [tree, isFolderOpen]);
	// The keyboard walk follows the visible session rows in tree order.
	const shown = useMemo(() => rows?.flatMap((r) => r.type === "session" ? [r.session] : []) ?? null, [rows]);

	const refreshInFlightRef = useRef(false);
	const refresh = useCallback(async () => {
		// In-flight coalesce (S6): event bursts may land several refresh
		// calls at once — one fetch serves them all; anything newer arrives
		// with the next event's fetch.
		if (refreshInFlightRef.current) return;
		refreshInFlightRef.current = true;
		try {
			const res = await fetch("/api/chats", { cache: "no-store" });
			const d = (await res.json()) as { chats: ChatListItem[] };
			setChats(d.chats);
		} catch {
			// a transient failure keeps the last snapshot
			setChats((prev) => prev ?? []);
		} finally {
			refreshInFlightRef.current = false;
		}
	}, []);

	/* Instant rename propagation (2026-09-17): the chat header's rename
	   commits dispatch lh:chat-renamed; patch the snapshot in place instead
	   of waiting for the 2.5s poll. */
	useEffect(() => {
		const onRenamed = (e: Event) => {
			const { id, title } = (e as CustomEvent<{ id: string; title: string }>).detail;
			setChats((prev) => (prev ? prev.map((c) => (c.id === id ? { ...c, title } : c)) : prev));
		};
		window.addEventListener("lh:chat-renamed", onRenamed);
		return () => window.removeEventListener("lh:chat-renamed", onRenamed);
	}, []);

	/* INSTANT TURN-STATE (owner, sidebar round 2026-10-02): the open
	   session broadcasts lh:turn-state the instant its turn starts
	   (submitted — the optimistic machine's own flip) and at settle —
	   busy mirrors the server's own definition (isTurnRunning), so the
	   patch is exact: spinner up the moment the action happens, cleared
	   and refetched once at settle (title/order move with turns). The
	   events channel is the backstop for everything only the server
	   knows: other windows, wake turns in unopened sessions. A start on
	   a chat not yet in the snapshot (a brand-new session) = one
	   immediate refresh instead of a patch. */
	const chatsRef = useRef(chats);
	chatsRef.current = chats;
	useEffect(() => {
		const onTurnState = (e: Event) => {
			const { id, running } = (e as CustomEvent<{ id: string; running: boolean }>).detail;
			if (running) {
				if (chatsRef.current?.some((c) => c.id === id)) {
					setChats((prev) => (prev ? prev.map((c) => (c.id === id ? { ...c, busy: true } : c)) : prev));
				} else {
					void refresh(); // the brand-new session: it isn't in the snapshot yet
				}
				return;
			}
			setChats((prev) => (prev ? prev.map((c) => (c.id === id ? { ...c, busy: false } : c)) : prev));
			void refresh(); // settle: the server snapshot is now truthful — land it now
		};
		window.addEventListener("lh:turn-state", onTurnState);
		return () => window.removeEventListener("lh:turn-state", onTurnState);
	}, [refresh]);

	/* PUSH (architecture S6, 2026-10-02): the 2.5s poll is RETIRED — the
	   last standing network poll in the app. List truth arrives as
	   events: chats-changed (create/rename/delete — the list-SHAPE
	   writes), and turn-started/turn-settled for EVERY chat (unfiltered:
	   any chat's turn flips busy/order/phase in this list). Announced
	   fetches ride the 250ms trailing debounce (the S4/S5 law); resync
	   (reconnect / dev-restart) is immediate. lh:turn-state +
	   lh:chat-renamed stay for same-tab INSTANTS — local beats any
	   round-trip. */
	const refreshRef = useRef(refresh);
	refreshRef.current = refresh;
	const eventDebounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const scheduleEventRefresh = () => {
		if (eventDebounceRef.current) clearTimeout(eventDebounceRef.current);
		eventDebounceRef.current = setTimeout(() => {
			eventDebounceRef.current = undefined;
			void refreshRef.current();
		}, 250);
	};
	useServerEvent("chats-changed", scheduleEventRefresh);
	useServerEvent("turn-started", scheduleEventRefresh);
	useServerEvent("turn-settled", scheduleEventRefresh);
	useServerEvent("compaction-changed", scheduleEventRefresh);
	useServerResync(() => void refreshRef.current());
	useEffect(
		() => () => {
			if (eventDebounceRef.current) clearTimeout(eventDebounceRef.current);
		},
		[],
	);

	/* ── Keyboard seams (shortcut wave A, 2026-09-17; search-walk round
	   2026-10-10) ── ⌘⇧F focuses the search field — and THE SEARCH OWNS THE
	   WALK: ↑/↓ cycle the filtered list (wrap — "cycle"), Enter opens the
	   walked row, or the FIRST match when nothing is walked (owner,
	   2026-10-10 — the quick-open pattern: ⌘⇧F, type, Enter, done). The
	   Alt+↑/↓/↵ global cycle was RETIRED the same round: barely used,
	   felt laggy. The selection is a row index into `shown`, so the walk
	   follows whatever the query + kind filter leave. Mouse and keyboard
	   coexist: hovering doesn't claim, a click or an open clears the
	   selection. */
	const [kbdIndex, setKbdIndex] = useState<number | null>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLDivElement>(null);

	/* ── Wave 6 chunk A: context menu + inline rename + deletion ──
	   Right-click a session row → MenuShell: the two management actions
	   first (owner ruling), then — below a hairline — the extraction
	   coverage block (owner-locked redesign 2026-09-24, order refined
	   2026-09-24: Rename/Delete on top, the numbers + manual Extract
	   affordance at the bottom). The anchor is the row that was
	   right-clicked — assigned into a ref before the state flip so the
	   shell measures it on its first (hidden) pass. */
	const [ctxChatId, setCtxChatId] = useState<string | null>(null);
	// Desktop menu: "Move to folder…" swaps the menu to the folder list.
	const [ctxMoving, setCtxMoving] = useState(false);
	useEffect(() => { setCtxMoving(false); }, [ctxChatId]);
	const ctxAnchorRef = useRef<HTMLElement | null>(null);
	const [renamingId, setRenamingId] = useState<string | null>(null);
	const [deleting, setDeleting] = useState<ChatListItem | null>(null);

	const openContext = (e: React.MouseEvent<HTMLButtonElement>, chat: ChatListItem) => {
		e.preventDefault(); // suppress the native menu
		openContextAt(e.currentTarget, chat);
	};
	const openContextAt = (anchor: HTMLElement, chat: ChatListItem) => {
		ctxAnchorRef.current = anchor;
		setCtxFolderId(null);
		setCtxChatId(chat.id);
	};
	// Phone: touch has no drag-and-drop, so folders are picked in a sheet.
	const [movingChatId, setMovingChatId] = useState<string | null>(null);

	// The menu contract (agent-section's): any pointerdown outside the menu
	// or its row closes it; Esc is CLAIMED so it never also aborts a turn
	// or folds the sidebar. Right-clicking another row re-anchors: its
	// pointerdown closes this menu, its contextmenu opens the next.
	useEffect(() => {
		if (ctxChatId === null || phone) return; // phone: the sheet owns dismissal
		const onPointerDown = (e: PointerEvent) => {
			if (!interactions.isElementEligible(document.querySelector<HTMLElement>('[data-testid="session-context-menu"]'))) return;
			const target = e.target as Node;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (ctxAnchorRef.current?.contains(target)) return;
			setCtxChatId(null);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [ctxChatId, interactions, phone]);

	// Inline rename (owner ruling, wave 6): the row swaps to a text input;
	// commit rides the SAME plumbing as the header rename — PUT the title,
	// then lh:chat-renamed patches every listener (this sidebar's own
	// listener patches the snapshot instantly; an open chat header hears
	// it too). Esc discards; empty commit discards (the header's rules).
	const commitRename = useCallback(async (id: string, next: string) => {
		setRenamingId(null);
		const t = next.trim();
		if (t === "") return;
		try {
			const res = await fetch(`/api/chats/${id}`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ title: t }),
			});
			if (!res.ok) throw new Error(`rename failed: ${res.status}`);
			window.dispatchEvent(new CustomEvent("lh:chat-renamed", { detail: { id, title: t } }));
		} catch (err) {
			console.error("rename failed:", err); // keep the old title
		}
	}, []);

	// Delete success: patch the list instantly (the poll is the backstop),
	// navigate home if the open session died (the chat view unmounts —
	// drafts die with it, no orphan bubbles), and announce the graph
	// revision so the graph view refetches (deletion is the one writer
	// the status poll can't see — no run ever transitions some→none).
	const onDeleted = useCallback(
		(id: string, _mode: ChatDeleteMode, graphRevision: number) => {
			clearOpeningPrompt(id);
			setDeleting(null);
			setChats((prev) => (prev ? prev.filter((c) => c.id !== id) : prev));
			if (pathname === `/chat/${id}`) router.push("/");
			window.dispatchEvent(new CustomEvent("lh:graph-revision", { detail: { revision: graphRevision } }));
		},
		[pathname, router],
	);

	useEffect(() => {
		const onFocusSearch = () => {
			if (interactions.getActiveModal() || interactions.getTopLayer()?.kind === "popup") return;
			if (!open) toggle();
			// A clipped (overflow-hidden) input still focuses — the sidebar's
			// slide-in doesn't gate the keystroke.
			requestAnimationFrame(() => { if (isInteractionScopeEligible(searchRef.current, interactions)) searchRef.current?.focus(); });
		};
		window.addEventListener("lh:kbd-sessions-search", onFocusSearch);
		return () => window.removeEventListener("lh:kbd-sessions-search", onFocusSearch);
	}, [open, toggle, interactions]);

	// Keep the kbd-selected row in view.
	const kbdId = kbdIndex === null ? null : shown?.[kbdIndex]?.id ?? null;
	useEffect(() => {
		if (kbdId === null) return;
		listRef.current?.querySelector(`[data-session-id="${CSS.escape(kbdId)}"]`)?.scrollIntoView({ block: "nearest" });
	}, [kbdId]);

	useEffect(() => {
		if (!open) return;
		void refresh();
		// Opening + navigation refetch; while open, the events channel owns
		// freshness (S6) — no interval, nothing standing.
	}, [open, pathname, refresh]);

	/* ── Folders (approved plan): drag to move, right-click a folder for
	   Rename / New subfolder / Delete. ── */
	const folderDrop = useSidebarDrop(organization, changeFolders);
	const [creatingFolder, setCreatingFolder] = useState<{ parentId: string | null } | null>(null);
	const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
	const [ctxFolderId, setCtxFolderId] = useState<string | null>(null);
	const [deletingFolder, setDeletingFolder] = useState<{ id: string; name: string; copy: DeleteDialogCopy; scope: FolderDeletionScope } | null>(null);
	const folderAnchorRef = useRef<HTMLElement | null>(null);
	const openFolderContext = (e: React.MouseEvent<HTMLButtonElement>, id: string) => {
		e.preventDefault();
		openFolderContextAt(e.currentTarget, id);
	};
	const openFolderContextAt = (anchor: HTMLElement, id: string) => {
		folderAnchorRef.current = anchor;
		setCtxChatId(null);
		setCtxFolderId(id);
	};
	useEffect(() => {
		if (ctxFolderId === null || phone) return; // phone: the sheet owns dismissal
		const onPointerDown = (e: PointerEvent) => {
			if (!interactions.isElementEligible(document.querySelector<HTMLElement>('[data-testid="folder-context-menu"]'))) return;
			const target = e.target as Node;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (folderAnchorRef.current?.contains(target)) return;
			setCtxFolderId(null);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [ctxFolderId, interactions, phone]);
	// A folder deletion's success: the session Delete's, for every session
	// that went (list patch, home if the open one died, graph refetch).
	const onFolderDeleted = useCallback(({ deletedChatIds, graphRevision }: { deletedChatIds: string[]; graphRevision: number }) => {
		setDeletingFolder(null);
		const gone = new Set(deletedChatIds);
		for (const id of gone) clearOpeningPrompt(id);
		setChats((prev) => (prev ? prev.filter((c) => !gone.has(c.id)) : prev));
		const openId = pathname.startsWith("/chat/") ? pathname.slice("/chat/".length) : null;
		if (openId !== null && gone.has(openId)) router.push("/");
		window.dispatchEvent(new CustomEvent("lh:graph-revision", { detail: { revision: graphRevision } }));
	}, [pathname, router]);
	// The folder Delete (owner, 2026-11-18): the folder, its subfolders and
	// every session inside go — practice sessions hidden by the type filter
	// included — after the session dialog's confirmation; imported notes
	// inside move to the parent. A folder without sessions goes at once.
	const deleteFolder = (id: string) => {
		if (!directory) return;
		const organization = directory.organization;
		const folder = organization.folders.find((f) => f.id === id);
		const scope = folderDeletionScope(directory, id);
		if (!folder || !scope) return;
		setCtxFolderId(null);
		clearFolderFailure();
		if (scope.chatIds.length === 0) {
			void fetch(`/api/graph/sources/folders/${encodeURIComponent(id)}?mode=preserve-graph`, {
				method: "DELETE",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(scope),
			})
				.then(async (res) => { if (!res.ok) reportFolderFailure(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Could not delete the folder (${res.status}).`); })
				.catch(() => reportFolderFailure("Could not delete the folder — network error."));
			return;
		}
		const copy = folderDeleteCopy({
			sessions: scope.chatIds.length,
			subfolders: scope.folderIds.length - 1,
			notes: scope.noteIds.length,
			parentName: folder.parentId === null ? null : organization.folders.find((f) => f.id === folder.parentId)?.name ?? null,
		});
		setDeletingFolder({ id, name: folder.name, copy, scope });
	};

	const rootCaption = (nodes: SessionTreeNode<ChatListItem>[], index: number): string | null => {
		const node = nodes[index]!;
		const prev = nodes[index - 1];
		if (searching) return index === 0 ? "Results" : null;
		if (node.type === "folder") return prev ? null : "Folders";
		const group = recencyGroup(node.session.updatedAt);
		return prev?.type === "session" && recencyGroup(prev.session.updatedAt) === group ? null : group;
	};
	const renderTree = (nodes: SessionTreeNode<ChatListItem>[], depth: number): React.ReactNode => nodes.map((node, index) => {
		const caption = depth === 0 ? rootCaption(nodes, index) : null;
		const captionEl = caption && (
			<div key={`cap-${caption}-${index}`} data-testid="session-group-caption" className={cn("lh-caption flex items-center gap-2 select-none", phone ? "px-5 pt-4 pb-1.5 text-[12.5px]" : "px-3 pt-3 pb-1", index === 0 && (phone ? "pt-1" : "pt-1"))}>
				{caption}
			</div>
		);
		return [captionEl, renderNode(nodes, node, index, depth)];
	});
	const renderNode = (nodes: SessionTreeNode<ChatListItem>[], node: SessionTreeNode<ChatListItem>, index: number, depth: number): React.ReactNode => {
		if (node.type === "session") {
			const c = node.session;
			const placedIn = organization ? placementOf(organization, c.id)?.folderId ?? null : null;
			return (
				<SourceDragRow key={c.id} kind="source" id={c.id} name={c.title} enabled={Boolean(organization) && renamingId !== c.id}
					className="relative" style={{ marginLeft: sidebarRowBox(depth).marginLeft }} {...folderDrop.dropProps(placedIn)}>
					{renamingId === c.id ? (
						<RenameRow
							chat={c}
							depth={depth}
							compact={compactSessionList}
							onCommit={(next) => void commitRename(c.id, next)}
							onCancel={() => setRenamingId(null)}
						/>
					) : (
						phone ? (
							<PhoneSessionSwipe
								onMove={organization ? () => setMovingChatId(c.id) : undefined}
								onDelete={() => setDeleting(c)}
							>
								<SessionRow
									chat={c}
									depth={depth}
									phone
									active={false}
									onOpen={() => router.push(`/chat/${c.id}`)}
									onContextMenu={(e) => openContext(e, c)}
									onLongPress={(anchor) => openContextAt(anchor, c)}
								/>
							</PhoneSessionSwipe>
						) : (
						<SessionRow
							chat={c}
							depth={depth}
							compact={compactSessionList}
							active={pathname === `/chat/${c.id}`}
							kbdSelected={kbdId === c.id}
							onOpen={() => {
								setKbdIndex(null);
								router.push(`/chat/${c.id}`);
							}}
							onContextMenu={(e) => openContext(e, c)}
						/>
						)
					)}
				</SourceDragRow>
			);
		}
		const folder = node.folder;
		const folderOpen = isFolderOpen(folder.id);
		const creatingHere = creatingFolder?.parentId === folder.id;
		const contentsShown = folderOpen && (node.children.length > 0 || creatingHere);
		return (
			<div key={folder.id} data-testid={`sidebar-folder-branch-${folder.id}`} className="relative" {...folderDrop.dropProps(folder.id)}>
				{/* Adjacent folders share one rule. Expanded folders use the
				    same outer rules, with no line under the folder heading. */}
				{nodes[index - 1]?.type !== "folder" && <SidebarFolderRule depth={depth} edge="top" />}
				{/* Keep the guide joined to the bottom rule below the last item. */}
				{contentsShown && (
					<div aria-hidden="true" data-testid={`sidebar-folder-thread-${folder.id}`} className="pointer-events-none absolute top-[23px] bottom-0 w-px bg-border/50"
						style={{ left: sidebarRail(depth) }} />
				)}
				<PhoneLongPressArea enabled={phone} onLongPress={(anchor) => openFolderContextAt(anchor, folder.id)}>
				<SidebarFolderRow
					folder={folder}
					depth={depth}
					open={folderOpen}
					compact={compactSessionList}
					draggable={Boolean(organization)}
					dropActive={folderDrop.dropTarget === folder.id}
					renaming={renamingFolderId === folder.id}
					onToggle={() => toggleFolder(folder.id)}
					onContextMenu={(e) => openFolderContext(e, folder.id)}
					onRename={(name) => changeFolders({ action: "rename-folder", id: folder.id, name })}
					onRenameDone={() => setRenamingFolderId(null)}
				/>
				</PhoneLongPressArea>
				{folderOpen && creatingHere && (
					<NewFolderRow depth={depth + 1} compact={compactSessionList} onDone={() => setCreatingFolder(null)}
						onCreate={(name) => changeFolders({ action: "create-folder", name, parentId: folder.id })} />
				)}
				{folderOpen && renderTree(node.children, depth + 1)}
				<SidebarFolderRule depth={depth} edge="bottom" />
			</div>
		);
	};

	return (
		<aside
			className={cn(phone ? "flex h-full min-w-0 flex-1 flex-col" : "sidebar-motion shrink-0 overflow-hidden duration-200 max-md:hidden", !phone && !open && "w-0", sidebarWidth.resizing && "!transition-none")}
			style={!phone && open ? { width: sidebarWidth.width } : undefined}
			aria-hidden={!open}
			data-testid={phone ? "phone-sessions" : undefined}
			data-sidebar-panel={phone ? undefined : ""}
		>
			<div className={cn("relative flex h-full flex-col", phone ? "w-full bg-background" : "bg-transparent")} style={phone ? undefined : { width: sidebarWidth.width }}>
				{!phone && open && (
					<div role="separator" aria-orientation="vertical" aria-label="Resize sidebar" tabIndex={0}
						aria-valuemin={SIDEBAR_WIDTH.min} aria-valuemax={SIDEBAR_WIDTH.max} aria-valuenow={sidebarWidth.width}
						data-testid="sidebar-resize" title="Drag to resize · double-click to reset"
						{...sidebarWidth.handleProps}
						className={cn("lh-no-drag absolute inset-y-0 -right-px z-20 w-1.5 cursor-col-resize touch-none transition-colors hover:bg-primary/40 focus-visible:bg-primary/40 focus-visible:outline-none", sidebarWidth.resizing && "bg-primary/40")} />
				)}
				{phone && (
					<div className="flex items-end justify-between px-5 pt-4 pb-3">
						<h1 className="font-title text-[30px] leading-tight">Sessions</h1>
						<div className="flex items-center gap-1">
						<PhoneActivityButton />
						{organization && (
							<button type="button" aria-label="Add folder" data-testid="sidebar-add-folder"
								onClick={() => setCreatingFolder({ parentId: null })}
								className="mb-1 flex size-10 items-center justify-center rounded-full border border-[var(--lh-hairline)] bg-card text-muted-foreground shadow-[var(--lh-shadow-sm)] active:bg-accent">
								<FolderPlusIcon className="size-[18px]" />
							</button>
						)}
						</div>
					</div>
				)}
				{!phone && (<>
				{/* Brand band: the mark + wordmark is the home link; the close
				    toggle sits at the edge. In Electron this band is the drag
				    surface and starts after the traffic lights. */}
				<div className="lh-drag lh-lights-gutter flex h-15 shrink-0 items-center justify-between px-3">
					<Hint label="Home" action="jump-graph" side="right">
						<Link
							href="/"
							aria-label="Home"
							onClick={() => setPapersView(false)}
							className="lh-no-drag flex h-8 min-w-0 items-center gap-2 rounded-lg pr-2 pl-1 transition-colors hover:bg-foreground/[0.05]"
						>
							<span className="flex size-6 shrink-0 items-center justify-center rounded-[7px] bg-[linear-gradient(135deg,var(--lh-accent),color-mix(in_oklab,var(--lh-accent)_55%,#38bdf8))] text-white shadow-[0_0_0_1px_rgb(0_0_0/0.2),0_4px_12px_-2px_color-mix(in_oklab,var(--lh-accent)_60%,transparent),inset_0_1px_0_rgb(255_255_255/0.3)]">
								<LhMark className="size-4 [--lh-line-strong:white]" />
							</span>
							<span className="truncate text-[14px] font-semibold tracking-[-0.015em]">LearnHarness</span>
						</Link>
					</Hint>
					<Hint label="Close sidebar" action="toggle-sidebar">
						<Button variant="ghost" size="icon" aria-label="Close sidebar" onClick={toggle} className="lh-no-drag size-8 text-muted-foreground hover:text-foreground">
							<PanelLeftCloseIcon className="size-4" />
						</Button>
					</Hint>
				</div>
				</>)}
				{/* Create + navigate. One primary action (New session, ⌘N), its
				    practice twin beside it, then the places: Graph, Courses,
				    Papers. Papers moved here from the old filter tabs — it is a
				    library, not a kind of session. */}
				<PluginSidebarActions>
					{!phone && <>
					<div className="flex gap-1.5 pb-2">
						<button
							type="button"
							data-testid="new-session"
							title="Teaching"
							onClick={() => void newSession()}
							className="lh-btn-accent flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg pr-1.5 pl-2.5 text-[13px] font-medium"
						>
							<PlusIcon className="size-4 shrink-0" strokeWidth={2.25} />
							<span className="min-w-0 flex-1 truncate text-left">New session</span>
							<span className="sr-only">create a new teaching session</span>
							<KbdHint action="new-session" className="[&_kbd]:border-white/25 [&_kbd]:bg-white/15 [&_kbd]:text-white/90" />
						</button>
						<Hint label="New practice session" side="bottom">
							<button
								type="button"
								data-testid="new-session-practice"
								title="Practice"
								onClick={() => router.push("/chat/new?mode=practice")}
								className="lh-btn-quiet flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground"
							>
								<DumbbellIcon className="size-4" />
								<span className="sr-only">Practice — create a new practice session</span>
							</button>
						</Hint>
					</div>
					<SidebarNavItem icon={NetworkIcon} label="Knowledge graph" active={pathname === "/" && !papersView} onClick={() => { setPapersView(false); router.push("/"); }} action="jump-graph" />
					<SidebarNavItem testid="sidebar-courses" icon={LibraryIcon} label="Courses" active={pathname.startsWith("/courses") && !papersView} onClick={() => { setPapersView(false); router.push("/courses"); }} />
					{papersAvailable && (
						<SidebarNavItem testid="sidebar-papers" icon={FileTextIcon} label="Papers" active={pathname.startsWith("/papers") && !papersView} onClick={() => { setPapersView(false); router.push("/papers"); }} />
					)}
					<SidebarNavItem testid="sidebar-progress" icon={TrendingUpIcon} label="Progress" active={pathname.startsWith("/progress") && !papersView} onClick={() => { setPapersView(false); router.push("/progress"); }} />
					<SidebarNavItem testid="sidebar-exams" icon={ClipboardCheckIcon} label="Exams" active={pathname.startsWith("/exams") && !papersView} onClick={() => { setPapersView(false); router.push("/exams"); }} />
					</>}
				</PluginSidebarActions>

				{/* Search: a command-style field with its shortcut. */}
				<div className={cn("flex items-center gap-2", phone ? "mx-4 mb-3" : "mx-3 mb-3")}>
					<Hint label="Search sessions" action="sessions-search" side="bottom">
					<span className="group/search relative flex-1">
						<Input
							ref={searchRef}
							data-testid="session-search"
							value={query}
							onChange={(e) => {
								setQuery(e.target.value);
								setKbdIndex(null);
							}}
							onKeyDown={(e) => {
								if (e.key === "Escape") {
									if (!interactions.isElementEligible(e.currentTarget)) return;
									interactions.claimEscape(e);
									e.stopPropagation();
									e.currentTarget.blur();
									return;
								}
								if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
								const n = shown?.length ?? 0;
								if (n === 0) return;
								if (e.key === "ArrowDown" || e.key === "ArrowUp") {
									e.preventDefault();
									const dir = e.key === "ArrowDown" ? 1 : -1;
									setKbdIndex((i) =>
										i === null || i >= n ? (dir === 1 ? 0 : n - 1) : (i + dir + n) % n,
										);
									return;
								}
								if (e.key === "Enter") {
									const target = shown![kbdIndex !== null && kbdIndex < n ? kbdIndex : 0];
									if (!target) return;
									e.preventDefault();
									router.push(`/chat/${target.id}`);
									setKbdIndex(null);
									e.currentTarget.blur();
								}
							}}
							placeholder={phone ? "Search sessions" : "Search sessions…"}
							aria-label="Search sessions"
							className={phone
								? "h-10 rounded-xl border-[var(--lh-hairline)] bg-card pl-9 text-[16px] shadow-[var(--lh-shadow-sm)] placeholder:text-muted-foreground/80"
								: "h-8 rounded-lg border-[var(--lh-hairline)] bg-foreground/[0.035] pr-16 pl-8 text-[13px] shadow-none transition-colors placeholder:text-muted-foreground/80 hover:border-border focus-visible:border-[var(--lh-accent-line)] focus-visible:bg-background focus-visible:ring-[3px] focus-visible:ring-[var(--lh-accent-soft)]"}
						/>
						<SearchIcon className={cn("pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground/80", phone ? "left-3 size-4" : "left-2.5 size-3.5")} />
						{!phone && <KbdHint action="sessions-search" className="pointer-events-none absolute top-1/2 right-1.5 -translate-y-1/2 group-focus-within/search:opacity-0" />}
					</span>
					</Hint>
				</div>

				{/* The list header: one caption, the type filter as a quiet
				    segmented control, and the folder action — all on one line,
				    scoped to the list below. (Phone: chips under the search.) */}
				<div data-testid="session-kind-filter-band" className={cn("flex items-center gap-2", phone ? "mx-4 mb-2" : "mx-3 mb-1.5 pl-1")}>
					{!phone && <span className="lh-caption flex-1">{papersView ? "Papers" : "Sessions"}</span>}
					<div className={cn("flex items-center", phone ? "flex-1 gap-1.5 overflow-x-auto" : "gap-px rounded-md border border-[var(--lh-hairline)] bg-foreground/[0.03] p-px")} data-testid="session-kind-filter">
						{(["all", "teach", "practice"] as const).map((f) => {
							const on = !papersView && kindFilter === f;
							return (
								<button
									key={f}
									type="button"
									data-testid={`kind-filter-${f}`}
									aria-pressed={on}
									onClick={() => setFilter(f)}
									className={cn(
										"flex items-center gap-1 transition-colors",
										phone
											? cn("h-8 shrink-0 rounded-full border px-3.5 text-[14px] font-medium", on ? "border-[var(--lh-accent-line)] bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]" : "border-[var(--lh-hairline)] bg-card text-muted-foreground")
											: cn("h-5 rounded-[5px] px-1.5 text-[11px] font-medium", on ? "bg-card text-foreground shadow-[var(--lh-shadow-sm)]" : "text-muted-foreground hover:text-foreground"),
									)}
								>
									{f === "teach" ? "Teaching" : f === "all" ? "All" : "Practice"}
								</button>
							);
						})}
						{phone && papersAvailable && (<>
							<span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-border" />
							<button
								type="button"
								data-testid="kind-filter-papers"
								aria-pressed={papersView}
								onClick={() => setPapersView(true)}
								className={cn("flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[14px] font-medium transition-colors", papersView ? "border-[var(--lh-accent-line)] bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]" : "border-[var(--lh-hairline)] bg-card text-muted-foreground")}
							>
								<FileTextIcon className="size-3.5" />Papers
							</button>
						</>)}
					</div>
					{organization && !phone && (
						<Hint label="Add folder" side="bottom">
							<button
								type="button"
								aria-label="Add folder"
								data-testid="sidebar-add-folder"
								onClick={() => setCreatingFolder({ parentId: null })}
								className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
							>
								<FolderPlusIcon className="size-3.5" />
							</button>
						</Hint>
					)}
				</div>

				{folderFailure && (
					<div role="alert" data-testid="sidebar-folder-error" className="mx-3 mt-2 flex items-start gap-2 text-xs text-error">
						<span className="min-w-0 flex-1">{folderFailure}</span>
						<button type="button" onClick={clearFolderFailure} className="shrink-0 text-muted-foreground hover:text-foreground">Dismiss</button>
					</div>
				)}

				{/* The bar overlays the rows (owner polish round): rules and
				    highlights run to the edge; it shows while scrolling/hovering. */}
				{papersView ? (
					<div data-testid="papers-scroll" className="min-h-0 flex-1 overflow-y-auto">
						<PapersList phone={phone} query={query} />
					</div>
				) : (
				<OverlayScrollArea scrollRef={listRef} data-testid="session-list" className="flex flex-col" {...folderDrop.containerProps}>
					{(creatingFolder?.parentId === null || (rows !== null && rows.length > 0)) && (
						// isolate: the folder rules sit at z-10 above the rows; keep that
						// inside this list so they don't paint over a floating side question
						// dragged over the sidebar.
						<div data-testid="session-rows" className={cn("isolate", phone ? "" : "px-2")}>
							{creatingFolder?.parentId === null && (
								<NewFolderRow depth={0} compact={compactSessionList} onDone={() => setCreatingFolder(null)}
									onCreate={(name) => changeFolders({ action: "create-folder", name, parentId: null })} />
							)}
							{renderTree(tree ?? [], 0)}
						</div>
					)}
					{rows === null ? (
						<div className="px-4 py-4 text-xs text-muted-foreground">Loading…</div>
					) : rows.length === 0 && (
						<div data-testid="session-list-empty" className={cn("mx-3 mt-1 flex flex-col items-center gap-2 rounded-xl border border-dashed border-[var(--lh-hairline)] px-4 py-6 text-center", phone && "mx-4")}>
							<span className="flex size-8 items-center justify-center rounded-lg bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]"><SearchIcon className="size-4" /></span>
							<span className="text-[13px] font-medium">{query.trim() ? "No sessions match" : "No sessions yet"}</span>
							<span className="text-[12px] text-muted-foreground">{query.trim() ? "Try fewer letters — search is fuzzy." : "Start one with New session."}</span>
						</div>
					)}
					{/* Empty space below the list: drop here to move out of all folders. */}
					{organization && (
						<div data-testid="sidebar-root-drop" aria-label="Move outside folders" data-drop-active={folderDrop.dropTarget === null}
							className={cn("min-h-16 flex-1 transition-colors", folderDrop.dropTarget === null && "bg-accent/30")}
							{...folderDrop.dropProps(null)} />
					)}
				</OverlayScrollArea>
				)}

					{/* Background agents (owner, sidebar round): the section is
					    ALWAYS here — empty means empty (the header sits alone); it
					    populates and grows when processes run. The session list is
					    flex-1, so this pins to the bottom. Sidebar closed = the
					    learner opted out (no ambient signal, user decision). */}
					{!phone && <ActivitySection />}

					{/* Settings entry (settings-app wave): same row language as
					    New session — quiet, bottom-pinned, opens the centered
					    dialog (also mod+, in the keyboard registry). */}
					{!phone && <div className="px-3 pb-3 pt-1.5">
						<Hint label="Settings" action="open-settings" side="right">
							<button
								type="button"
								onClick={() => openSettings()}
								data-testid="settings-entry"
								className="group/nav flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.045] hover:text-foreground"
							>
								<SettingsIcon className="size-4" />
								<span className="flex-1 text-left">Settings</span>
								<KbdHint action="open-settings" className="opacity-0 transition-opacity group-hover/nav:opacity-100" />
							</button>
						</Hint>
					</div>}
				</div>

				{/* The context menu (wave 6 + the extraction-UX redesign): the
				    coverage block above, then exactly two management actions
				    (owner ruling — no more). MenuShell owns placement/focus/arrow
				    cycling; the dismissal effect above owns the contract. */}
				{/* Phone: the same actions in a bottom sheet (long-press a row). */}
				{phone && (() => {
					const target = chats?.find((c) => c.id === ctxChatId);
					return (
						<PhoneSheet open={ctxChatId !== null && !!target} onClose={() => setCtxChatId(null)} title={target?.title} testid="session-context-menu">
							<div className="pb-3">
								<SheetRow testid="ctx-rename" label="Rename" onClick={() => { setRenamingId(ctxChatId); setCtxChatId(null); }} />
								{organization && <SheetRow testid="ctx-move" label="Move to folder…" onClick={() => { setMovingChatId(ctxChatId); setCtxChatId(null); }} />}
								<SheetRow testid="ctx-export-md" label="Export as Markdown…" onClick={() => {
									const chatId = ctxChatId;
									setCtxChatId(null);
									const a = document.createElement("a");
									a.href = `/api/chats/${chatId}/markdown`;
									a.download = "";
									document.body.appendChild(a);
									a.click();
									a.remove();
								}} />
								<SheetRow testid="ctx-delete" destructive label="Delete…" onClick={() => { if (target) setDeleting(target); setCtxChatId(null); }} />
								{target && target.kind !== "practice" && ctxChatId && (
									<div className="mx-5 mt-2 border-t border-border/60 pt-2 text-sm"><CoverageMenuBlock chatId={ctxChatId} /></div>
								)}
							</div>
						</PhoneSheet>
					);
				})()}
				{phone && organization && (
					<PhoneMoveSheet
						open={movingChatId !== null}
						folders={organization.folders}
						current={movingChatId ? placementOf(organization, movingChatId)?.folderId ?? null : null}
						onClose={() => setMovingChatId(null)}
						onPick={(parentId) => {
							const id = movingChatId;
							setMovingChatId(null);
							if (id) void changeFolders({ action: "move", kind: "source", id, parentId }).catch(() => {});
						}}
					/>
				)}
				{phone && (
					<PhoneSheet open={ctxFolderId !== null} onClose={() => setCtxFolderId(null)}
						title={organization?.folders.find((f) => f.id === ctxFolderId)?.name} testid="folder-context-menu">
						<div className="pb-3">
							<SheetRow testid="folder-ctx-rename" label="Rename" onClick={() => { setRenamingFolderId(ctxFolderId); setCtxFolderId(null); }} />
							<SheetRow testid="folder-ctx-new-subfolder" label="New subfolder" onClick={() => {
								const id = ctxFolderId;
								setCtxFolderId(null);
								if (!id) return;
								if (searching) setSearchFolds((previous) => ({ query, ids: new Set([...(previous.query === query ? previous.ids : [])].filter((f) => f !== id)) }));
								else setFolderOpen(id, true);
								setCreatingFolder({ parentId: id });
							}} />
							<SheetRow testid="folder-ctx-delete" destructive label="Delete" onClick={() => { if (ctxFolderId) deleteFolder(ctxFolderId); }} />
						</div>
					</PhoneSheet>
				)}
				{ctxChatId !== null && !phone && (
					<MenuShell onClose={() => { setCtxChatId(null); return "closed"; }}
						anchorRef={ctxAnchorRef}
						testid="session-context-menu"
						preferredSide="down"
						menuClass="flex w-52 flex-col gap-0.5 rounded-xl border bg-card p-2 text-xs shadow-xl"
					>
						{/* The two management actions first, then the extraction block
						    (owner refinement round, 2026-09-24): Rename/Delete stay at the
						    top, the coverage numbers + Extract affordance sit below the
						    hairline — the block is info + a stateful affordance, the
						    actions above it. Fetched on menu open (the block mounts WITH
						    the menu); 409 = benign. Renders nothing on a failed read. */}
						{ctxMoving && organization ? (() => {
							const current = ctxChatId ? placementOf(organization, ctxChatId)?.folderId ?? null : null;
							const pick = (parentId: string | null) => {
								const id = ctxChatId;
								setCtxChatId(null);
								if (id && parentId !== current) void changeFolders({ action: "move", kind: "source", id, parentId }).catch(() => {});
							};
							const row = "flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-foreground transition-colors hover:bg-accent";
							return (
								<div data-testid="ctx-move-list" className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
									<button type="button" data-testid="ctx-move-back" onClick={() => setCtxMoving(false)} className={cn(row, "text-muted-foreground")}>
										<ChevronLeftIcon className="size-3.5" />Move to folder
									</button>
									<button type="button" data-testid="ctx-move-root" onClick={() => pick(null)} className={row}>
										<span className="min-w-0 flex-1 truncate">No folder</span>{current === null && <CheckIcon className="size-3.5 text-[var(--lh-accent-ink)]" />}
									</button>
									{orderedFolders(organization.folders).map(({ folder, depth }) => (
										<button key={folder.id} type="button" data-testid={`ctx-move-${folder.id}`} onClick={() => pick(folder.id)}
											className={row} style={{ paddingLeft: 10 + depth * 14 }}>
											<FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
											<span className="min-w-0 flex-1 truncate">{folder.name}</span>
											{current === folder.id && <CheckIcon className="size-3.5 text-[var(--lh-accent-ink)]" />}
										</button>
									))}
								</div>
							);
						})() : (<>
						<button
							type="button"
							data-testid="ctx-rename"
							onClick={() => {
								setRenamingId(ctxChatId);
								setCtxChatId(null);
							}}
							className="flex items-center rounded-lg px-2.5 py-1.5 text-left text-foreground transition-colors hover:bg-accent"
						>
							Rename
						</button>
						{organization && organization.folders.length > 0 && (
							<button
								type="button"
								data-testid="ctx-move"
								onClick={() => setCtxMoving(true)}
								className="flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-foreground transition-colors hover:bg-accent"
							>
								Move to folder…<ChevronRightIcon className="size-3.5 text-muted-foreground" />
							</button>
						)}
						{/* Export as Markdown (owner, release polish 2026-10-06): the
					    session-markdown engine's user-facing debut — same-origin
						    anchor download; the route's Content-Disposition names the
						    file. Sits with the management actions, above Delete (the
						    destructive action stays last — the danger-fence law). */}
						<button
							type="button"
							data-testid="ctx-export-md"
							onClick={() => {
								const chatId = ctxChatId;
								setCtxChatId(null);
								const a = document.createElement("a");
								a.href = `/api/chats/${chatId}/markdown`;
								a.download = ""; // the route's filename wins
								document.body.appendChild(a);
								a.click();
								a.remove();
							}}
							className="flex items-center rounded-lg px-2.5 py-1.5 text-left text-foreground transition-colors hover:bg-accent"
						>
							Export as Markdown…
						</button>
						<button
							type="button"
							data-testid="ctx-delete"
							onClick={() => {
								const target = chats?.find((c) => c.id === ctxChatId);
								if (target) setDeleting(target);
								setCtxChatId(null);
							}}
							className="flex items-center rounded-lg px-2.5 py-1.5 text-left text-muted-foreground/80 transition-colors hover:bg-accent hover:text-foreground"
						>
							Delete…
						</button>
						{chats?.some((c) => c.id === ctxChatId && c.kind !== "practice") && (
							<>
								<div className="my-0.5 border-t border-border/60" aria-hidden="true" />
								<CoverageMenuBlock chatId={ctxChatId} />
							</>
						)}
						</>)}
					</MenuShell>
				)}

				{/* The folder menu (approved plan): Rename, New subfolder, Delete.
				    Delete only removes folders that are empty everywhere and
				    otherwise explains why, keeping the menu open. */}
				{ctxFolderId !== null && !phone && (
					<MenuShell onClose={() => { setCtxFolderId(null); return "closed"; }}
						anchorRef={folderAnchorRef}
						testid="folder-context-menu"
						preferredSide="down"
						menuClass="flex w-52 flex-col gap-0.5 rounded-xl border bg-card p-2 text-xs shadow-xl"
					>
						<button
							type="button"
							data-testid="folder-ctx-rename"
							onClick={() => { setRenamingFolderId(ctxFolderId); setCtxFolderId(null); }}
							className="flex items-center rounded-lg px-2.5 py-1.5 text-left text-foreground transition-colors hover:bg-accent"
						>
							Rename
						</button>
						<button
							type="button"
							data-testid="folder-ctx-new-subfolder"
							onClick={() => {
								const id = ctxFolderId;
								setCtxFolderId(null);
								if (searching) setSearchFolds((previous) => ({ query, ids: new Set([...(previous.query === query ? previous.ids : [])].filter((f) => f !== id)) }));
								else setFolderOpen(id, true);
								setCreatingFolder({ parentId: id });
							}}
							className="flex items-center rounded-lg px-2.5 py-1.5 text-left text-foreground transition-colors hover:bg-accent"
						>
							New subfolder
						</button>
						<button
							type="button"
							data-testid="folder-ctx-delete"
							onClick={() => deleteFolder(ctxFolderId)}
							className="flex items-center rounded-lg px-2.5 py-1.5 text-left text-muted-foreground/80 transition-colors hover:bg-accent hover:text-foreground"
						>
							Delete
						</button>
					</MenuShell>
				)}

				{/* The two-option delete dialog (wave 6) — portaled to body
				    by the component itself, lives here for state locality. */}
				<DeleteSessionDialog
					chat={deleting}
					onClose={() => setDeleting(null)}
					onDeleted={onDeleted}
				/>
				<DeleteFolderDialog
					folder={deletingFolder}
					onClose={() => setDeletingFolder(null)}
					onStale={(message) => {
						setDeletingFolder(null);
						reportFolderFailure(message);
					}}
					onDeleted={onFolderDeleted}
				/>
			</aside>
	);
}

/** The app frame: sidebar inline + content. Rendered once in the root layout. */
export function AppShell({ children }: { children: React.ReactNode }) {
	const [contentRoot, setContentRoot] = useState<HTMLElement | null>(null);
	const pathname = usePathname();
	// Phone layout (Phase 6): "/" is the tabbed home — Sessions and Activity
	// replace the page; Graph shows the home page itself.
	const phone = usePhone();
	const search = useSearchParams();
	useTrackInAppNavigation();
	usePhoneKeyboard(phone);
	const phoneHome = phone && pathname === "/";
	const tab = phoneTabOf(search);
	return (
		<HostRouteLifetimeProvider pathname={pathname}>
		<HostContentRootContext.Provider value={contentRoot}>
			<InteractionLayersProvider><SettingsDialogProvider>
				{!phone && <SessionsSidebar />}
				<FilePathDropZone className="lh-main-panel relative isolate min-w-0 flex-1" onContentRoot={setContentRoot}>
					{phoneHome && tab !== "graph" ? (
						// Sideways, the list screens center at a reading width.
						<div className="flex h-full min-w-0 flex-1 justify-center">
							<div className="flex h-full w-full min-w-0 phone-land:max-w-[40rem]">
								{tab === "sessions" ? <SessionsSidebar phone /> : tab === "courses" ? <CoursesScreen phone /> : <PhoneActivityScreen />}
							</div>
						</div>
					) : children}
				</FilePathDropZone>
				{phoneHome && <PhoneTabBar />}
				{/* The single document-level keydown listener (keyboard wave A) —
				    after the content in the tree, but it's window-level so order only
				    matters for the events it dispatches, never for DOM priority. */}
				<KeyboardShortcuts />
				<StudyClock />
				<PluginWidgets />
				<StartupMessage />
			</SettingsDialogProvider></InteractionLayersProvider>
		</HostContentRootContext.Provider>
		</HostRouteLifetimeProvider>
	);
}

/** The phone's way to Activity (it gave its tab to Courses — owner,
 *  2026-12-18): an icon in the Sessions header, with the running count. */
function PhoneActivityButton() {
	const router = useRouter();
	const { feed } = useActivity();
	const running = toBlobs(feed).length;
	return (
		<button type="button" aria-label="Activity" data-testid="phone-open-activity"
			onClick={() => router.push("/?tab=activity", { scroll: false })}
			className="relative mb-1 flex size-10 items-center justify-center rounded-full text-muted-foreground active:bg-accent">
			<ActivityIcon className="size-5" />
			{running > 0 && (
				<span className="absolute top-1 right-0.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground tabular-nums">{running}</span>
			)}
		</button>
	);
}
