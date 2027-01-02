/**
 * The study-plan store (docs/study-plan.md): the learner's choices only,
 * <data>/progress/study-plan.json, written atomically. The schedule itself is
 * worked out from live progress (src/core/study-plan.ts) on every read.
 */
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";
import { isDayKey } from "../core/study-time.ts";
import type { StudyPlanSettings, Weekday } from "../core/study-plan.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";

export function studyPlanFile(dataRoot: string = PATHS.data): string {
	return path.join(/* turbopackIgnore: true */ dataRoot, "progress", "study-plan.json");
}

/** The saved plan, or null (none, or a file this version can't read). */
export function readStudyPlan(dataRoot?: string): StudyPlanSettings | null {
	try {
		const p = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ studyPlanFile(dataRoot), "utf8")) as Partial<StudyPlanSettings>;
		if (p?.version !== 1 || !isDayKey(p.targetDate) || !isDayKey(p.startDay) || !Array.isArray(p.courseIds) || !Array.isArray(p.studyDays)) return null;
		const studyDays = p.studyDays.filter((d): d is Weekday => Number.isInteger(d) && d >= 0 && d <= 6);
		if (studyDays.length === 0) return null;
		return {
			version: 1,
			goal: typeof p.goal === "string" ? p.goal : "",
			courseIds: p.courseIds.filter((c): c is string => typeof c === "string"),
			targetDate: p.targetDate,
			studyDays,
			startDay: p.startDay,
			createdAt: typeof p.createdAt === "string" ? p.createdAt : new Date(0).toISOString(),
			updatedAt: typeof p.updatedAt === "string" ? p.updatedAt : new Date(0).toISOString(),
		};
	} catch {
		return null;
	}
}

export function writeStudyPlan(plan: StudyPlanSettings, dataRoot?: string): StudyPlanSettings {
	const file = studyPlanFile(dataRoot);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomicSync(file, JSON.stringify(plan, null, "\t"));
	return plan;
}

export function deleteStudyPlan(dataRoot?: string): void {
	fs.rmSync(studyPlanFile(dataRoot), { force: true });
}
