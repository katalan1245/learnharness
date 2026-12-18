import { BookOpenIcon, ClipboardCheckIcon, GraduationCapIcon, HammerIcon, TrophyIcon } from "lucide-react";
import type { CourseLessonKind } from "@/src/core";

export const LESSON_KIND_LABEL: Record<CourseLessonKind, string> = {
	teach: "Lesson",
	reading: "Reading",
	project: "Project",
	checkpoint: "Checkpoint",
	capstone: "Capstone",
};

export function LessonKindIcon({ kind, className }: { kind: CourseLessonKind; className?: string }) {
	const Icon = { teach: GraduationCapIcon, reading: BookOpenIcon, project: HammerIcon, checkpoint: ClipboardCheckIcon, capstone: TrophyIcon }[kind] ?? GraduationCapIcon;
	return <Icon className={className} aria-hidden="true" />;
}

export function formatMinutes(min: number): string {
	if (min < 60) return `${min} min`;
	const h = min / 60;
	return `${h < 10 ? Math.round(h * 10) / 10 : Math.round(h)} h`;
}
