"use client";

import { createContext } from "react";
import Link from "next/link";
import { BookOpenIcon, ChevronLeftIcon, ExternalLinkIcon, PlayCircleIcon } from "lucide-react";
import { findCourseLesson, type ChatCourseLink } from "@/src/core";
import { usePaperOpener } from "@/components/papers/paper-open-context";
import { useCourse } from "./course-client";
import { LESSON_KIND_LABEL } from "./lesson-kind";

/** The open chat's course link and id (null outside courses). */
export const CourseLinkContext = createContext<(ChatCourseLink & { chatId?: string }) | null>(null);

/**
 * The thin bar under a course chat's header (docs/archive/courses-plan.md): back to
 * the course, the lesson's kind, and its attached material. Saved papers
 * open in the paper reader; other material opens in the browser.
 */
export function CourseChatBar({ link }: { link: ChatCourseLink }) {
	const { course } = useCourse(link.courseId);
	const openPaper = usePaperOpener();
	if (!course) return null;
	const found = link.lessonId ? findCourseLesson(course.plan, link.lessonId) : null;
	return (
		<div data-testid="course-chat-bar" className="flex min-w-0 items-center gap-2 overflow-x-auto border-b border-[var(--lh-hairline)] bg-foreground/[0.015] px-4 py-1.5 font-sans text-[12.5px] [scrollbar-width:none]">
			<Link href={`/courses/${course.id}`} data-testid="course-chat-back" className="flex shrink-0 items-center gap-1 rounded-md py-1 pr-2 pl-1 font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground">
				<ChevronLeftIcon className="size-3.5" />
				<span className="max-w-[12rem] truncate">{course.title}</span>
			</Link>
			{found && (
				<span className="lh-pill lh-pill-muted shrink-0">{LESSON_KIND_LABEL[found.lesson.kind]}{found.lesson.status === "done" ? " · done" : ""}</span>
			)}
			{found?.lesson.resources.map((r) => {
				const Icon = r.type === "video" ? PlayCircleIcon : r.type === "paper" ? BookOpenIcon : ExternalLinkIcon;
				const chip = "flex max-w-[16rem] shrink-0 items-center gap-1 rounded-full border border-border px-2.5 py-1 hover:bg-accent active:bg-accent";
				return r.path && openPaper ? (
					<button key={r.url} type="button" data-testid="course-resource" className={chip} onClick={() => openPaper(r.path!)}>
						<Icon className="size-3.5 shrink-0" /><span className="truncate">{r.title}</span>
					</button>
				) : (
					<a key={r.url} href={r.url} target="_blank" rel="noreferrer" data-testid="course-resource" className={chip}>
						<Icon className="size-3.5 shrink-0" /><span className="truncate">{r.title}</span>
					</a>
				);
			})}
		</div>
	);
}
