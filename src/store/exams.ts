/**
 * The exam store (docs/exams.md): one JSON file per exam under <data>/exams/,
 * plus the weak-spot list in <data>/exams/weak-spots.json
 * ({ version: 1, spots: WeakSpot[] }, newest first). Written atomically;
 * every change announces "exams-changed".
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";
import { emit } from "../core/events.ts";
import { isExamId, summarizeExam, type Exam, type ExamSummary, type WeakSpot } from "../core/contracts/exam.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";

export function examsDir(dataRoot: string = PATHS.data): string {
	return path.join(/* turbopackIgnore: true */ dataRoot, "exams");
}

const examFile = (id: string, dataRoot: string) => {
	if (!isExamId(id)) throw new Error(`Invalid exam id: ${id}`);
	return path.join(/* turbopackIgnore: true */ examsDir(dataRoot), `${id}.json`);
};
const spotsFile = (dataRoot: string) => path.join(/* turbopackIgnore: true */ examsDir(dataRoot), "weak-spots.json");

export function newExamId(): string {
	return `exam_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`;
}

export function readExam(id: string, dataRoot: string = PATHS.data): Exam | null {
	if (!isExamId(id)) return null;
	try {
		const parsed = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ examFile(id, dataRoot), "utf-8")) as Exam;
		return parsed && parsed.id === id ? parsed : null;
	} catch {
		return null;
	}
}

export function writeExam(exam: Exam, dataRoot: string = PATHS.data): Exam {
	fs.mkdirSync(/* turbopackIgnore: true */ examsDir(dataRoot), { recursive: true });
	const saved = { ...exam, updatedAt: new Date().toISOString() };
	writeFileAtomicSync(examFile(exam.id, dataRoot), JSON.stringify(saved, null, "\t"));
	emit("exams-changed", { examId: exam.id });
	return saved;
}

export function listExamRecords(dataRoot: string = PATHS.data): Exam[] {
	let files: string[] = [];
	try { files = fs.readdirSync(/* turbopackIgnore: true */ examsDir(dataRoot)); } catch { return []; }
	return files
		.filter((f) => f.startsWith("exam_") && f.endsWith(".json"))
		.map((f) => readExam(f.slice(0, -5), dataRoot))
		.filter((e): e is Exam => e !== null)
		.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function listExams(dataRoot: string = PATHS.data): ExamSummary[] {
	return listExamRecords(dataRoot).map(summarizeExam);
}

export function deleteExam(id: string, dataRoot: string = PATHS.data): boolean {
	if (!readExam(id, dataRoot)) return false;
	fs.rmSync(/* turbopackIgnore: true */ examFile(id, dataRoot), { force: true });
	writeWeakSpots(readWeakSpots(dataRoot).filter((s) => s.examId !== id), dataRoot);
	emit("exams-changed", { examId: id });
	return true;
}

/** Every weak spot, newest first. A missing or broken file is an empty list. */
export function readWeakSpots(dataRoot: string = PATHS.data): WeakSpot[] {
	try {
		const parsed = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ spotsFile(dataRoot), "utf-8")) as { version?: number; spots?: unknown };
		return parsed?.version === 1 && Array.isArray(parsed.spots) ? (parsed.spots as WeakSpot[]).filter((s) => s && typeof s.id === "string") : [];
	} catch {
		return [];
	}
}

export function writeWeakSpots(spots: readonly WeakSpot[], dataRoot: string = PATHS.data): WeakSpot[] {
	fs.mkdirSync(/* turbopackIgnore: true */ examsDir(dataRoot), { recursive: true });
	const sorted = [...spots].sort((a, b) => b.foundAt.localeCompare(a.foundAt));
	writeFileAtomicSync(spotsFile(dataRoot), JSON.stringify({ version: 1, spots: sorted }, null, "\t"));
	emit("exams-changed", {});
	return sorted;
}

export function newWeakSpotId(): string {
	return `spot_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
}
