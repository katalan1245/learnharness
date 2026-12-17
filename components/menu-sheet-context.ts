"use client";

import { createContext } from "react";

/** True inside a menu shown as a phone bottom sheet (MenuShell's
 *  `phoneSheet`): search lists skip their mount focus there, so the iPhone
 *  keyboard only opens when the search field is tapped. */
export const MenuSheetContext = createContext(false);
