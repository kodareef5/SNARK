import type { DockEntry, Screen, ScreenCtx } from "./screen.ts";

export const TAB_STATS = 0;
export const TAB_ENGRAMS = 1;
export const TAB_MAKE = 2;
/** Shift+I opens Craft and Shift+P Engrams. */
export const SHIFT_TABS = { KeyI: TAB_MAKE, KeyP: TAB_ENGRAMS };

export const inventoryDock: readonly DockEntry[] = [
  { id: "bag", label: "Inventory", art: "bag", rank: 10, open: (c) => c.pressKey("KeyI") },
];

function openAt(tab: number, c: ScreenCtx): void {
  c.pressKey("KeyP");
  const panel = c.screens.find((s) => s.name === "character") as (Screen & { selectTab(tab: number): void }) | undefined;
  if (panel?.isOpen() && c.session && c.registry) panel.selectTab(tab);
}

export const characterDock: readonly DockEntry[] = [
  { id: "craft", label: "Craft", art: "craft", rank: 20, tab: TAB_MAKE, open: (c) => openAt(TAB_MAKE, c) },
  { id: "survivor", label: "Survivor", art: "survivor", rank: 30, open: (c) => openAt(TAB_STATS, c) },
  { id: "engrams", label: "Engrams", art: "survivor", rank: 35, tab: TAB_ENGRAMS, open: (c) => openAt(TAB_ENGRAMS, c) },
];
