import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import { serverExecute } from "../tool-execute.ts";

/** Video notes (night plan D2): the learner's notes on this lesson's
 *  videos, each at a moment of the video. Read on request, like paper_notes. */
export const VIDEO_NOTES_TOOL = "video_notes";

const parameters = Type.Object({}, { additionalProperties: false });

const description = `Read the learner's notes on the videos in this lesson. While watching, the learner can pause and write a note at a moment of the video; each note comes with its time in the video (m:ss). Use it when the learner mentions a note they took, after they say they watched a video, or before going over a video together; don't call it every turn.`;

export interface VideoNotesSource {
	notes: () => string;
}

export function createVideoNotesTool(source: VideoNotesSource): AgentTool<typeof parameters> {
	return {
		name: VIDEO_NOTES_TOOL,
		label: VIDEO_NOTES_TOOL,
		description,
		parameters,
		executionMode: "sequential",
		execute: serverExecute(VIDEO_NOTES_TOOL, parameters, () => source.notes()),
	};
}
