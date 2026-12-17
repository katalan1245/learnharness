"use client";

import { createContext, useContext } from "react";

/** Opens the Settings dialog (optionally at a section and a keys row; see
 *  SettingsDialogProvider). Kept apart from settings-dialog.tsx so small
 *  callers (the phone tab bar) can open Settings without importing the
 *  dialog and closing an import cycle through the sidebar, which broke the
 *  server render of the home page. */
export const SettingsDialogContext = createContext<{ open: (section?: string, row?: string) => void }>({ open: () => {} });

export function useSettingsDialog() {
	return useContext(SettingsDialogContext);
}
