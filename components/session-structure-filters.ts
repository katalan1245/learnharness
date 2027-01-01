// Which Session Structure entries each session shows. A device-local
// preference (like the right-panel layout on the web): never in session files.
import { DEFAULT_STRUCTURE_FILTERS, STRUCTURE_KINDS, type StructureKind } from "./session-structure-model";

export const STRUCTURE_FILTERS_KEY = "lh:session-structure-filters";
/** The most recently changed sessions kept; older ones fall back to the default. */
export const MAX_FILTER_SESSIONS = 200;

type Saved = [sessionId: string, kinds: StructureKind[]][];

interface Storage { getItem(key: string): string | null; setItem(key: string, value: string): void }

function read(storage: Storage | undefined): Saved {
	try {
		const data = JSON.parse(storage?.getItem(STRUCTURE_FILTERS_KEY) ?? "null") as { version?: unknown; sessions?: unknown } | null;
		if (data?.version !== 1 || !Array.isArray(data.sessions)) return [];
		return data.sessions.flatMap((entry): Saved => Array.isArray(entry) && typeof entry[0] === "string" && Array.isArray(entry[1])
			? [[entry[0], (entry[1] as unknown[]).filter((kind): kind is StructureKind => STRUCTURE_KINDS.includes(kind as StructureKind))]] : []);
	} catch { return []; }
}

export function readStructureFilters(storage: Storage | undefined, sessionId: string): Set<StructureKind> {
	const saved = read(storage).find(([id]) => id === sessionId);
	return new Set(saved ? saved[1] : DEFAULT_STRUCTURE_FILTERS);
}

export function writeStructureFilters(storage: Storage | undefined, sessionId: string, kinds: ReadonlySet<StructureKind>): void {
	const sessions = read(storage).filter(([id]) => id !== sessionId);
	sessions.push([sessionId, STRUCTURE_KINDS.filter(kind => kinds.has(kind))]);
	try { storage?.setItem(STRUCTURE_FILTERS_KEY, JSON.stringify({ version: 1, sessions: sessions.slice(-MAX_FILTER_SESSIONS) })); }
	catch { /* Storage is optional: the filters still apply until the page closes. */ }
}

/** The window's storage, when the browser allows it. */
export function structureStorage(): Storage | undefined {
	try { return typeof window === "undefined" ? undefined : window.localStorage; } catch { return undefined; }
}
