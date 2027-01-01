/** Where the pad opens: the main pane or pinned in the right panel. The last
 * choice is remembered on this device; a phone always uses the main pane. */
export type Placement = "page" | "side";
export const PLACEMENT_KEY = "lh:drawing-pad:placement";

const phone = () => typeof matchMedia === "function" && matchMedia("(width < 48rem)").matches;
const storage = (): Pick<Storage, "getItem" | "setItem"> | undefined => {
  try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; }
};
export function readPlacement(): Placement {
  if (phone()) return "page";
  try { return storage()?.getItem(PLACEMENT_KEY) === "side" ? "side" : "page"; } catch { return "page"; }
}
export function writePlacement(placement: Placement): void {
  try { storage()?.setItem(PLACEMENT_KEY, placement); } catch { /* Keep the pad working without storage. */ }
}
