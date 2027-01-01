import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import { serverExecute } from "../tool-execute.ts";

/** Search across every paper the learner has (night plan D3): the same
 *  search as the Papers list's box — each paper's full text plus the
 *  learner's highlights and notes, with page numbers. */
export const PAPER_SEARCH_TOOL = "paper_search";

const parameters = Type.Object({
	query: Type.String({ minLength: 2, maxLength: 200, description: "Words or a phrase to find (case-insensitive, taken literally, not a regex)." }),
}, { additionalProperties: false });

const description = `Search every paper the learner has uploaded, not only this lesson's: each PDF's full text plus the learner's highlights and notes. Returns each matching paper's path with the matching lines and their page numbers. Use it when the learner asks where something was in their papers, or to find which of their papers covers a topic. To read more around a hit, use \`read\` or \`pdf\` on the returned path.`;

export interface PaperSearchSource {
	search: (query: string) => Promise<string>;
}

export function createPaperSearchTool(source: PaperSearchSource): AgentTool<typeof parameters> {
	return {
		name: PAPER_SEARCH_TOOL,
		label: PAPER_SEARCH_TOOL,
		description,
		parameters,
		executionMode: "sequential",
		execute: serverExecute(PAPER_SEARCH_TOOL, parameters, (input) => source.search(input.query)),
	};
}
