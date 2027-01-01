"use strict";

// Shared by the browser bundle and Electron main. Pure data only: no DOM,
// filesystem or plugin APIs. Both sides enforce the same v1 wire contract.
const RIGHT_PANEL_LAYOUT_KEY = "lh:right-panel-layout";
const MAX_VIEWS = 256, MAX_INTENTS = 64, MAX_BYTES = 512 * 1024;
/** Side-by-side panels one view can hold. */
const MAX_COLUMNS = 4;
const PREFIX = '{"version":1,"views":[', SUFFIX = ']}';
const panelIdentityKey = id => JSON.stringify(id);
const isPluginId = value => typeof value === "string" && value.length <= 255 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
const isRegistrationId = value => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
const isNativeId = value => typeof value === "string" && /^[A-Za-z0-9_.:-]{1,256}$/.test(value);
const isWidth = value => typeof value === "number" && Number.isFinite(value) && value > 0;
const bytes = raw => raw.length > MAX_BYTES ? raw.length : new TextEncoder().encode(raw).length;

function record(value, fields) {
	return !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every(key => fields.includes(key));
}

function parseViewKey(value) {
	if (!Array.isArray(value)) return;
	if (value[0] === "home" && value.length === 1) return Object.freeze(["home"]);
	if (value[0] === "draft" && value.length === 2 && (value[1] === "teaching" || value[1] === "practice")) return Object.freeze(["draft", value[1]]);
	if (value[0] === "session" && value.length === 2 && isNativeId(value[1])) return Object.freeze(["session", value[1]]);
	if (value[0] === "plugin-view" && value.length === 3 && isPluginId(value[1]) && isRegistrationId(value[2])) return Object.freeze(["plugin-view", value[1], value[2]]);
}

function parseIdentity(value) {
	if (!Array.isArray(value)) return;
	if (value[0] === "plugin" && value.length === 3 && isPluginId(value[1]) && isRegistrationId(value[2])) return Object.freeze(["plugin", value[1], value[2]]);
	if (value[0] === "native-side-question" && value.length === 1) return Object.freeze(["native-side-question"]);
	if (value[0] === "session-structure" && value.length === 1) return Object.freeze(["session-structure"]);
}
const isColumn = value => Number.isInteger(value) && value > 0 && value < MAX_COLUMNS;
/** Session-only host tabs: they belong to one session's transcript. */
const sessionOnly = id => id[0] === "native-side-question" || id[0] === "session-structure";

/** `column` names the side-by-side panel an entry sits in. Panel 0, the
 * first, is the default and is never written. */
function parseIntent(value) {
	if (!record(value, ["id", "nativeThread", "column"])) return;
	const id = parseIdentity(value.id);
	if (!id || (value.column !== undefined && value.column !== 0 && !isColumn(value.column))) return;
	const column = value.column ? { column: value.column } : {};
	if (id[0] !== "native-side-question") return value.nativeThread === undefined ? Object.freeze({ id, ...column }) : undefined;
	const thread = value.nativeThread;
	if (!record(thread, ["threadId", "segmentId"]) || !isNativeId(thread.threadId) || !isNativeId(thread.segmentId)) return;
	return Object.freeze({ id, nativeThread: Object.freeze({ threadId: thread.threadId, segmentId: thread.segmentId }), ...column });
}

/** Numbers the panels that hold entries 0, 1, 2… in their order. A panel left
 * without entries gives its width to the one on its left (the first one's
 * goes to the next), so together they keep their width. */
function tidyColumns(entries, width, splitWidths) {
	const widths = [width, ...(splitWidths ?? [])];
	const used = new Set(entries.map(entry => entry.column ?? 0));
	const count = Math.max(widths.length, ...[...used].map(column => column + 1));
	const kept = [];
	let spare = 0;
	for (let column = 0; column < count; column++) {
		const own = widths[column];
		if (used.has(column)) {
			kept.push({ column, width: own !== undefined && spare ? own + spare : own });
			spare = 0;
		} else if (kept.length) {
			const last = kept[kept.length - 1];
			if (last.width !== undefined && own !== undefined) last.width += own;
		} else spare += own ?? 0;
	}
	if (!kept.length) {
		const total = widths.reduce((sum, item) => sum + (item ?? 0), 0);
		return { entries, width: total > 0 ? total : width, splitWidths: undefined };
	}
	const renumber = new Map(kept.map((item, index) => [item.column, index]));
	const next = entries.map(entry => {
		const column = renumber.get(entry.column ?? 0) ?? 0;
		if (column === (entry.column ?? 0)) return entry;
		const { column: _old, ...rest } = entry;
		return Object.freeze(column ? { ...rest, column } : rest);
	});
	// A panel without a width of its own takes the default one when shown.
	const rest = kept.slice(1).map(item => item.width);
	return { entries: next, width: kept[0].width, splitWidths: rest.length ? rest : undefined };
}

function parseLayout(value, key, limit) {
	if (!record(value, ["entries", "active", "recent", "visible", "width", "splitWidths"]) || !Array.isArray(value.entries) || !Array.isArray(value.recent) ||
		value.entries.length > limit || value.recent.length !== value.entries.length || typeof value.visible !== "boolean" || (value.width !== undefined && !isWidth(value.width)) ||
		(value.splitWidths !== undefined && (!Array.isArray(value.splitWidths) || value.splitWidths.length >= MAX_COLUMNS || !value.splitWidths.every(item => item === null || item === undefined || isWidth(item))))) return;
	const entries = [], ids = new Map();
	for (const raw of value.entries) {
		const intent = parseIntent(raw);
		if (!intent || (sessionOnly(intent.id) && key[0] !== "session")) return;
		const idKey = panelIdentityKey(intent.id);
		if (ids.has(idKey)) return;
		ids.set(idKey, intent.id);
		entries.push(intent);
	}
	const recent = [];
	for (const raw of value.recent) {
		const id = parseIdentity(raw);
		if (!id) return;
		const key = panelIdentityKey(id);
		const entryId = ids.get(key);
		if (!entryId) return;
		recent.push(entryId);
		ids.delete(key);
	}
	const active = recent.at(-1) ?? null;
	const candidate = value.active === null ? null : parseIdentity(value.active);
	if (candidate === undefined || JSON.stringify(candidate) !== JSON.stringify(active) || (!entries.length && value.visible)) return;
	// JSON has no undefined: a panel without a width of its own is written as null.
	return tidyLayout({ entries, active, recent: Object.freeze(recent), visible: value.visible,
		...(value.width !== undefined ? { width: value.width } : {}), ...(value.splitWidths !== undefined ? { splitWidths: value.splitWidths } : {}) });
}

/** The same layout after dropping entries: panels renumbered, widths kept. */
function tidyLayout(layout) {
	const split = tidyColumns(layout.entries, layout.width, layout.splitWidths?.map(item => item ?? undefined));
	const { width: _width, splitWidths: _split, ...rest } = layout;
	const splitWidths = split.splitWidths && Object.freeze(split.splitWidths.map(item => item ?? null));
	return Object.freeze({ ...rest, entries: Object.freeze(split.entries), ...(split.width !== undefined ? { width: split.width } : {}), ...(splitWidths ? { splitWidths } : {}) });
}

function savedView(key, layout) {
	const raw = JSON.stringify({ key, layout });
	return { key, layout, raw, size: bytes(raw) };
}
function emptyLayout(layout) { return !layout.entries.length && layout.width === undefined; }
function totalBytes(views) {
	let size = PREFIX.length + SUFFIX.length + Math.max(0, views.size - 1);
	for (const view of views.values()) size += view.size;
	return size;
}
function writeViews(views) { return PREFIX + Array.from(views.values(), view => view.raw).join(",") + SUFFIX; }

/** A malformed or unknown-version preference is rejected in its entirety. */
function readViews(raw) {
	const views = new Map();
	if (raw === null) return views;
	if (typeof raw !== "string" || bytes(raw) > MAX_BYTES) return;
	try {
		const data = JSON.parse(raw);
		if (!record(data, ["version", "views"]) || data.version !== 1 || !Array.isArray(data.views) || data.views.length > MAX_VIEWS) return;
		const seen = new Set();
		for (const view of data.views) {
			if (!record(view, ["key", "layout"])) return;
			const key = parseViewKey(view.key);
			const layout = key && parseLayout(view.layout, key, MAX_INTENTS);
			if (!key || !layout) return;
			const id = JSON.stringify(key);
			if (seen.has(id)) return;
			seen.add(id);
			if (!emptyLayout(layout)) views.set(id, savedView(key, layout));
		}
		if (totalBytes(views) <= MAX_BYTES) return views;
	} catch { /* Invalid JSON is optional layout memory, not a startup error. */ }
}
module.exports = { RIGHT_PANEL_LAYOUT_KEY, MAX_BYTES, MAX_VIEWS, MAX_INTENTS, MAX_COLUMNS, PREFIX, SUFFIX, panelIdentityKey,
	isWidth, parseViewKey, parseLayout, tidyLayout, emptyLayout, savedView, totalBytes, readViews, writeViews };
