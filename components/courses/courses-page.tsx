"use client";

import { usePhone } from "@/components/phone/use-phone";
import { CoursesScreen } from "./courses-screen";

/** /courses: the PC's courses list (the phone shows it as a home tab). */
export function CoursesPage() {
	const phone = usePhone();
	return (
		<div className="flex h-dvh min-w-0 flex-1 overflow-hidden">
			<CoursesScreen phone={phone} />
		</div>
	);
}
