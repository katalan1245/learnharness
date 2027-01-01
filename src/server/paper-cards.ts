/**
 * Highlight → flashcard (night plan D1), cloud mode only:
 *
 *   POST /api/papers/card { action: "draft", path, page, text }
 *     → { question, answer }: the Flashcards plugin's model writes a card
 *       from the passage (its `draft-card` operation). Nothing is saved.
 *   POST /api/papers/card { action: "save", path, page, question, answer, requestId }
 *     → { deckId, deckName }: the (possibly edited) card, saved into the
 *       paper's deck through the plugin's `create-card` — a deck per paper,
 *       named after the paper, made the first time.
 */
import path from "node:path";
import { PATHS } from "../../config.ts";
import { isServablePaper, MAX_HIGHLIGHT_TEXT, readPaperState, setPaperDeck } from "../store/papers.ts";
import { cloudMode } from "./cloud-auth.ts";
import { isPluginHostError } from "./plugin-host.ts";

const FLASHCARDS = "flashcards";
const MAX_CARD_TEXT = 8000;

export type PluginCall = (pluginId: string, operation: string, input?: unknown) => Promise<unknown>;

export interface PaperCardOptions {
	env?: NodeJS.ProcessEnv;
	uploadsRoot?: string;
	dataRoot?: string;
	/** Tests: the plugin host's call. */
	call?: PluginCall;
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** The paper's deck name: its file name without ".pdf". */
export function paperDeckName(pdfPath: string): string {
	const base = path.basename(pdfPath).replace(/\.pdf$/i, "").trim();
	return base || "Paper";
}

async function defaultCall(pluginId: string, operation: string, input?: unknown): Promise<unknown> {
	const { getPluginHost } = await import("./plugins.ts");
	return (await getPluginHost()).call(pluginId, operation, input);
}

interface DeckView { id: string; name: string }
const decksOf = (view: unknown): DeckView[] => {
	const decks = (view as { decks?: unknown } | null)?.decks;
	return Array.isArray(decks) ? decks.filter((d): d is DeckView => !!d && typeof d.id === "string" && typeof d.name === "string") : [];
};

/** The paper's deck: the one it used before if it still exists, else one
 *  with the paper's name, else a new one. */
async function deckFor(pdfPath: string, call: PluginCall, dataRoot?: string): Promise<DeckView> {
	const name = paperDeckName(pdfPath);
	const remembered = readPaperState(pdfPath, dataRoot).flashcardDeckId;
	let decks = decksOf(await call(FLASHCARDS, "get-state", {}));
	let deck = decks.find((d) => d.id === remembered) ?? decks.find((d) => d.name === name);
	if (!deck) {
		const known = new Set(decks.map((d) => d.id));
		decks = decksOf(await call(FLASHCARDS, "create-deck", { name }));
		deck = decks.find((d) => !known.has(d.id) && d.name === name);
		if (!deck) throw new Error("The paper's deck could not be made.");
	}
	if (deck.id !== remembered) setPaperDeck(pdfPath, deck.id, dataRoot);
	return deck;
}

function failure(error: unknown): Response {
	if (isPluginHostError(error)) {
		if (error.status === 409 || error.status === 404) return json({ error: "Turn on the Flashcards plugin to make cards.", code: "flashcards_off" }, 409);
		return json({ error: error.message }, error.status >= 400 && error.status < 600 ? error.status : 500);
	}
	return json({ error: error instanceof Error ? error.message : "Something went wrong. Try again." }, 400);
}

const text = (value: unknown, max: number): string | null =>
	typeof value === "string" && value.trim() && value.length <= max ? value.trim() : null;
const validPage = (page: unknown): page is number => typeof page === "number" && Number.isInteger(page) && page >= 1 && page <= 100_000;

export async function handlePaperCard(request: Request, options: PaperCardOptions = {}): Promise<Response> {
	if (!cloudMode(options.env ?? process.env)) return json({ error: "The paper reader works on a cloud server." }, 404);
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (!body || !isServablePaper(body.path, options.uploadsRoot ?? PATHS.uploads)) return json({ error: "No such paper." }, 404);
	const pdfPath = body.path;
	if (!validPage(body.page)) return json({ error: "page must be a whole number from 1" }, 400);
	const call = options.call ?? defaultCall;
	try {
		if (body.action === "draft") {
			const passage = text(body.text, MAX_HIGHLIGHT_TEXT);
			if (!passage) return json({ error: `text must be 1–${MAX_HIGHLIGHT_TEXT} characters` }, 400);
			const card = await call(FLASHCARDS, "draft-card", { passage, source: paperDeckName(pdfPath), page: body.page }) as { question: string; answer: string };
			return json({ question: card.question, answer: card.answer });
		}
		if (body.action === "save") {
			const question = text(body.question, MAX_CARD_TEXT), answer = text(body.answer, MAX_CARD_TEXT);
			if (!question || !answer) return json({ error: "Write a question and an answer." }, 400);
			if (typeof body.requestId !== "string" || !/^[\w-]{8,100}$/.test(body.requestId)) return json({ error: "requestId is required" }, 400);
			const deck = await deckFor(pdfPath, call, options.dataRoot);
			await call(FLASHCARDS, "create-card", {
				requestId: body.requestId, deckId: deck.id, name: `${deck.name}, p. ${body.page}`, question, answer,
			});
			return json({ deckId: deck.id, deckName: deck.name });
		}
		return json({ error: "action must be draft or save" }, 400);
	} catch (error) {
		return failure(error);
	}
}
