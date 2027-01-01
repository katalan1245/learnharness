export type PanelViewKey = readonly ["home"] | readonly ["draft", "teaching" | "practice"] | readonly ["session", string] | readonly ["plugin-view", string, string];
export type PanelIdentity = readonly ["plugin", string, string] | readonly ["native-side-question"] | readonly ["session-structure"];
export interface PanelIntent {
	readonly id: PanelIdentity;
	readonly nativeThread?: { readonly threadId: string; readonly segmentId: string };
	/** The side-by-side panel (from 1) the entry sits in; absent for the first. */
	readonly column?: number;
}
export interface PanelLayout {
	readonly entries: readonly PanelIntent[];
	readonly active: PanelIdentity | null;
	/** Least to most recently used, with the active entry last. */
	readonly recent: readonly PanelIdentity[];
	readonly visible: boolean;
	readonly width?: number;
	/** Widths of the side-by-side panels after the first, whose width is `width`.
	 * null: that panel uses the default width. */
	readonly splitWidths?: readonly (number | null)[];
}
export interface SavedView {
	key: PanelViewKey;
	layout: PanelLayout;
	raw: string;
	size: number;
}
export type Views = Map<string, SavedView>;
export const RIGHT_PANEL_LAYOUT_KEY: "lh:right-panel-layout";
export const MAX_BYTES: number, MAX_VIEWS: number, MAX_INTENTS: number, MAX_COLUMNS: number;
export const PREFIX: string, SUFFIX: string;
export function panelIdentityKey(id: PanelIdentity): string;
export function isWidth(value: unknown): value is number;
export function parseViewKey(value: unknown): PanelViewKey | undefined;
export function parseLayout(value: unknown, key: PanelViewKey, limit: number): PanelLayout | undefined;
export function tidyLayout(layout: PanelLayout): PanelLayout;
export function emptyLayout(layout: PanelLayout): boolean;
export function savedView(key: PanelViewKey, layout: PanelLayout): SavedView;
export function totalBytes(views: Views): number;
export function readViews(raw: unknown): Views | undefined;
export function writeViews(views: Views): string;
