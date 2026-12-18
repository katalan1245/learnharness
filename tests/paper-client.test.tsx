// Paper reader client helpers: page citations in PDF briefs, the text an
// Ask sends to the lesson, and the lesson link that opens the reader.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { linkPageCitations } from "../components/artifacts/job-card.tsx";
import { isUploadedPdf, paperAskText, paperLessonHref } from "../components/papers/paper-client.ts";

describe("paper reader client helpers", () => {
	it("links page citations in a brief to the cited page", () => {
		assert.equal(
			linkPageCitations("Scaling helps (p. 2). Heads run in parallel (pp. 3–4) and (p. 5, 7)."),
			"Scaling helps [(p. 2)](#lh-paper-page-2). Heads run in parallel [(pp. 3–4)](#lh-paper-page-3) and [(p. 5, 7)](#lh-paper-page-5).",
		);
		assert.equal(linkPageCitations("No citations (see above)."), "No citations (see above).");
	});

	it("quotes the passage with its page, and asks for a simpler take", () => {
		// A passage that spans lines becomes one quoted line.
		assert.equal(paperAskText("/data/uploads/d/a.pdf", 3, " softmax\nsaturates ", "ask"), "`/data/uploads/d/a.pdf` (p. 3):\n> softmax saturates\n\n");
		assert.match(paperAskText("/data/uploads/d/a.pdf", 3, "x", "simpler"), /Explain this more simply\.$/);
	});

	it("opens a paper from its lesson link, and only for uploaded PDFs", () => {
		assert.equal(paperLessonHref("chat_1", "/data/uploads/d/a b.pdf", 4), "/chat/chat_1?paper=%2Fdata%2Fuploads%2Fd%2Fa+b.pdf&page=4");
		assert.equal(isUploadedPdf("/data/uploads/d/a.pdf"), true);
		assert.equal(isUploadedPdf("/home/me/a.pdf"), false);
		assert.equal(isUploadedPdf("/data/uploads/d/a.txt"), false);
	});
});
