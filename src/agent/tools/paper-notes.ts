import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import { serverExecute } from "../tool-execute.ts";

/** The paper reader's teacher tool (docs/archive/paper-reader-plan.md, owner
 *  2026-12-18: the teacher reads highlights and notes on request, not every
 *  turn). Scoped to the PDFs attached in this lesson. */
export const PAPER_NOTES_TOOL = "paper_notes";

const parameters = Type.Object({
	path: Type.Optional(Type.String({ minLength: 1, description: "One attached PDF's path. Omit for every PDF attached in this lesson." })),
}, { additionalProperties: false });

const description = `Read the learner's highlights and notes on the PDFs attached in this lesson. The learner highlights passages and adds notes in the paper reader; each highlight comes with its page number. Use it when the learner refers to what they highlighted or noted, or before reviewing a paper with them. Returns text only; for the paper's content itself use \`read\` or \`pdf\`.`;

/** The composition root's reader: this lesson's attached PDFs, and the
 *  formatted highlights and notes for one of them. */
export interface PaperNotesSource {
	attached: () => string[];
	notes: (path: string) => string;
}

export function createPaperNotesTool(source: PaperNotesSource): AgentTool<typeof parameters> {
	return {
		name: PAPER_NOTES_TOOL,
		label: PAPER_NOTES_TOOL,
		description,
		parameters,
		executionMode: "sequential",
		execute: serverExecute(PAPER_NOTES_TOOL, parameters, (input) => {
			const attached = source.attached();
			if (attached.length === 0) return "No PDFs are attached in this lesson.";
			if (input.path !== undefined && !attached.includes(input.path)) {
				return `That PDF is not attached in this lesson. Attached: ${attached.join(", ")}`;
			}
			const paths = input.path !== undefined ? [input.path] : attached;
			return paths.map((p) => source.notes(p)).join("\n\n");
		}),
	};
}
