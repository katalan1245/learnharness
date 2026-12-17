"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { DownloadIcon, PencilIcon, SearchIcon, Trash2Icon } from "lucide-react";
import { kbdEventForAction } from "@/src/core";
import { DeleteSessionDialog } from "@/components/delete-session-dialog";
import { PhoneSheet, SheetRow } from "./sheet";

/** Tapping a session's title on the phone: Rename, Find in session,
 *  Export as Markdown, Delete — the desktop's header and sidebar actions. */
export function PhoneSessionMenu({ open, onClose, chatId, title, onRename }: {
	open: boolean;
	onClose: () => void;
	chatId: string;
	title: string;
	onRename: () => void;
}) {
	const router = useRouter();
	const [deleting, setDeleting] = useState(false);
	return (
		<>
			<PhoneSheet open={open} onClose={onClose} title={title} testid="phone-session-menu">
				<div className="pb-3">
					<SheetRow testid="phone-session-rename" icon={<PencilIcon />} label="Rename" onClick={() => { onClose(); onRename(); }} />
					<SheetRow testid="phone-session-find" icon={<SearchIcon />} label="Find in session" onClick={() => {
						onClose();
						window.setTimeout(() => window.dispatchEvent(new Event(kbdEventForAction("find"))), 250);
					}} />
					<SheetRow testid="phone-session-export" icon={<DownloadIcon />} label="Export as Markdown" onClick={() => {
						onClose();
						const a = document.createElement("a");
						a.href = `/api/chats/${chatId}/markdown`;
						a.download = "";
						document.body.appendChild(a);
						a.click();
						a.remove();
					}} />
					<SheetRow testid="phone-session-delete" icon={<Trash2Icon />} destructive label="Delete…" onClick={() => { onClose(); setDeleting(true); }} />
				</div>
			</PhoneSheet>
			<DeleteSessionDialog
				chat={deleting ? { id: chatId, title } : null}
				onClose={() => setDeleting(false)}
				onDeleted={(_id, _mode, graphRevision) => {
					setDeleting(false);
					window.dispatchEvent(new CustomEvent("lh:graph-revision", { detail: { revision: graphRevision } }));
					router.push("/");
				}}
			/>
		</>
	);
}
