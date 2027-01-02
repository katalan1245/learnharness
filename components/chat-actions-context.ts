import { createContext } from "react";
import type { PluginSurfaceTarget } from "@/src/core";

/** The chat's actions for cards rendered inside a session (demo error-fix
 *  loop, refused job cards, visual snapshots). Lives in its own module so the
 *  cards can read it without importing components/chat.tsx, which would put
 *  the whole chat into every page's first download (2027-01-02). chat.tsx
 *  re-exports it and provides it. (contracts.ts "THE ASYNC PROTOCOL" §4.) */
export const ChatActionsContext = createContext<{
	chatId: string;
	syncFromServer: () => Promise<void>;
	/** Send a user message into the session (demo error-fix loop, W6). */
	sendText: (text: string) => void;
	/** Opens the model setup dialog (BYOK, 2026-09-22): refused job cards
	 *  deep-link into the same SetupDialog the send interception uses. */
	openSetup: () => void;
	/** The session page, for content that opens in its right panel (demos). */
	surfaceTarget?: PluginSurfaceTarget;
} | null>(null);
