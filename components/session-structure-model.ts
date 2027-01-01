// Session Structure: a browser-only outline of the transcript in reading
// order. It is derived from the same view messages the transcript renders and
// never stored; each item names the transcript element it jumps to.
import {
	QUESTION_TOOLS, citationsToReadableText, parseFilePaths, parseQuestionInput, type LhViewMessage, type LhViewPart, type Phase3,
	type QuestionAnswerData, type SubagentArtifactData,
} from "@/src/core";
import { isSubagentSteer } from "./transcript-rows";

export type StructureKind = "heading" | "subheading" | "learner" | "prose" | "question" | "demo" | "problem";
export const STRUCTURE_KINDS: readonly StructureKind[] = ["heading", "subheading", "learner", "prose", "question", "demo", "problem"];
/** Shown until the learner changes a session's filters. */
export const DEFAULT_STRUCTURE_FILTERS: readonly StructureKind[] = ["heading", "learner", "question", "demo", "problem"];

export type StructureQuestionStatus = "correct" | "incorrect" | "did not know" | "answered" | "dismissed" | "pending";
/** A transcript element: `data-structure-key` on it, and for a heading its
 * position among the headings inside that element. */
export interface StructureTarget { key: string; heading?: number }
export interface StructureItem {
	kind: StructureKind;
	text: string;
	target: StructureTarget;
	status?: StructureQuestionStatus;
}
export interface StructurePhase {
	/** Absent for practice sessions, which have no phases. */
	phase?: Phase3;
	target: StructureTarget;
	items: StructureItem[];
}

export const structureKey = {
	part: (id: string) => `part:${id}`,
	message: (id: string) => `message:${id}`,
	phase: (phase: Phase3) => `phase:${phase}`,
};

const PREVIEW = 140;
/** One line of plain text from Markdown: no marks, links, math or citations. */
/** A quoted file path reads as its file name, as the transcript's chips do. */
const fileNames = (text: string) => parseFilePaths(text).map(part => part.kind === "path" ? part.path.split(/[\\/]/).at(-1) ?? part.path : part.text).join("");

export function plainText(markdown: string): string {
	const text = citationsToReadableText(fileNames(markdown))
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/\$\$([\s\S]*?)\$\$/g, "$1")
		.replace(/\$([^$\n]+)\$/g, "$1")
		.replace(/\\\(|\\\)|\\\[|\\\]/g, "")
		.replace(/^\s{0,3}(?:>+|[-*+]|\d+[.)])\s+/gm, "")
		.replace(/[*_~`#]+/g, "")
		.replace(/\s+/g, " ")
		.trim();
	return text.length > PREVIEW ? `${text.slice(0, PREVIEW - 1).trimEnd()}…` : text;
}

/** A passage's headings and its first prose line, in reading order. */
function passage(markdown: string): ({ kind: "prose"; text: string } | { kind: "heading" | "subheading"; text: string; heading: number })[] {
	const items: ({ kind: "prose"; text: string } | { kind: "heading" | "subheading"; text: string; heading: number })[] = [];
	let fence = false, prose = false, heading = 0;
	for (const line of markdown.split("\n")) {
		if (/^\s{0,3}(```|~~~)/.test(line)) { fence = !fence; continue; }
		if (fence || !line.trim()) continue;
		const match = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
		if (match) {
			const text = plainText(match[2]!);
			if (text) items.push({ kind: match[1]!.length <= 2 ? "heading" : "subheading", text, heading });
			heading++;
		} else if (!prose) {
			const text = plainText(line);
			if (text) { items.push({ kind: "prose", text }); prose = true; }
		}
	}
	return items;
}

function question(part: LhViewPart): { text: string; status: StructureQuestionStatus } | undefined {
	if (part.state === "input-streaming" || part.state === "output-error") return;
	if (part.pluginQuestion) {
		if (part.pluginQuestion.status !== "posed") return;
		const input = part.pluginQuestion.snapshot.input as { question?: unknown };
		const details = part.result?.details ?? part.output;
		const text = typeof input.question === "string" ? input.question : "";
		// Plugins grade in their own shapes: only answered or not is shown.
		return { text, status: details ? "answered" : "pending" };
	}
	const tool = part.type.slice("tool-".length);
	if (!part.type.startsWith("tool-") || !(QUESTION_TOOLS as readonly string[]).includes(tool)) return;
	const answer = part.state === "output-available" ? part.output as QuestionAnswerData | undefined : undefined;
	const raw = (part.input as { question?: unknown } | undefined)?.question;
	const text = answer?.questionText ?? parseQuestionInput(tool, part.input)?.question ?? (typeof raw === "string" ? raw : undefined);
	if (typeof text !== "string" || !text.trim()) return;
	const status: StructureQuestionStatus = answer?.dismissed ? "dismissed" : !answer ? "pending" : answer.dontKnow ? "did not know"
		: answer.kind !== "quiz" ? "answered" : answer.correct === true ? "correct" : answer.correct === false ? "incorrect" : "answered";
	return { text, status };
}

const DEMO_KINDS = new Set(["demo", "visual", "animation", "video"]);

/** The outline, phase by phase. `phases[i]` is the phase of `messages[i]`
 * (the transcript's own phase fold); practice sessions pass none. */
export function buildSessionStructure(messages: readonly LhViewMessage[], phases?: readonly Phase3[]): StructurePhase[] {
	const out: StructurePhase[] = [];
	let section: StructurePhase | undefined;
	const enter = (phase: Phase3 | undefined) => {
		if (section && section.phase === phase) return section;
		section = { phase, target: { key: phase && phase !== "probe" ? structureKey.phase(phase) : "top" }, items: [] };
		out.push(section);
		return section;
	};
	for (const [index, message] of messages.entries()) {
		const current = enter(phases?.[index]);
		if (message.role === "assistant") {
			for (const part of message.parts) {
				if (part.type === "text" && part.id && part.text?.trim()) {
					const key = structureKey.part(part.id);
					for (const item of passage(part.text)) current.items.push({ kind: item.kind, text: item.text, target: item.kind === "prose" ? { key } : { key, heading: item.heading } });
					continue;
				}
				if (part.pluginProblem) {
					const id = part.toolCallId || part.id;
					if (id) current.items.push({ kind: "problem", text: plainText(part.pluginProblem.input.statement) || part.pluginProblem.label || "Problem", target: { key: structureKey.part(id) } });
					continue;
				}
				const details = question(part);
				const id = part.toolCallId || part.id;
				if (details && id) current.items.push({ kind: "question", text: plainText(details.text) || "Question", status: details.status, target: { key: structureKey.part(id) } });
			}
			continue;
		}
		const artifact = message.parts.find(part => part.type === "data-subagent-artifact")?.data as SubagentArtifactData | undefined;
		if (artifact) {
			const title = (artifact.result as { title?: unknown } | undefined)?.title;
			if (DEMO_KINDS.has(artifact.kind) && typeof title === "string" && title.trim()) current.items.push({ kind: "demo", text: plainText(title), target: { key: structureKey.message(message.id) } });
			continue;
		}
		if (isSubagentSteer(message) || message.parts.every(part => part.type.startsWith("data-"))) continue;
		const text = plainText(message.parts.filter(part => part.type === "text").map(part => part.text ?? "").join("\n"));
		if (text || message.parts.some(part => part.type === "image")) current.items.push({ kind: "learner", text: text || "Image", target: { key: structureKey.message(message.id) } });
	}
	return out.filter((phase, index) => phase.items.length || index > 0 || phase.phase === "probe");
}

/** The outline narrowed to the kinds the learner keeps on. Phases stay. */
export function filterStructure(phases: readonly StructurePhase[], shown: ReadonlySet<StructureKind>): StructurePhase[] {
	return phases.map(phase => ({ ...phase, items: phase.items.filter(item => shown.has(item.kind)) }));
}
