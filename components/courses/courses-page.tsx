"use client";

import { usePhone } from "@/components/phone/use-phone";
import { SidebarToggle } from "@/components/sidebar";
import { CoursesScreen } from "./courses-screen";

/** /courses: the PC's courses list (the phone shows it as a home tab). */
export function CoursesPage() {
	const phone = usePhone();
	return (
		<div className="relative flex h-dvh min-w-0 flex-1 overflow-hidden">
			<CoursesScreen phone={phone} />
			{/* Same floating reopen control as the home view: shown only while the sidebar is closed. */}
			{!phone && <div className="absolute left-3 top-2"><SidebarToggle /></div>}
		</div>
	);
}
