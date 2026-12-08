import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { K_BUTTON, K_PANEL, UiFrame } from "../../client/core/ui/nodes.ts";
import { keepHidden } from "../../client/core/ui/keep.ts";
import { MOD_ALT, MOD_CTRL, MOD_META, MOD_SHIFT, modsOf } from "../../client/core/ui/events.ts";
import { LIFT_HOLD_MS, MAX_SHELVES, PRESS_HELD, PRESS_LIFT, PRESS_SCROLL, alongShelf, pressTurn, shelf, shelfAt, shelfWheel } from "../../client/core/ui/shelf-math.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { Ui } from "../../client/core/ui/ui.ts";

const CLIENT = join(import.meta.dir, "../../client");

test("a mouse lifts a held press after 4 px in any direction", () => {
  expect([pressTurn(3, 0, 0, false, true), pressTurn(4, 0, 0, false, true), pressTurn(0, -4, 0, false, true)]).toEqual([PRESS_HELD, PRESS_LIFT, PRESS_LIFT]);
  // A mouse held still never lifts by time.
  expect(pressTurn(1, 1, 5000, false, false)).toBe(PRESS_HELD);
});

test("a finger moved up or down lifts; one moved sideways scrolls a shelf that scrolls", () => {
  expect(pressTurn(2, 9, 50, true, true)).toBe(PRESS_LIFT);
  expect(pressTurn(-3, -12, 50, true, true)).toBe(PRESS_LIFT);
  expect(pressTurn(10, 3, 50, true, true)).toBe(PRESS_SCROLL);
  expect(pressTurn(-9, 9, 50, true, true)).toBe(PRESS_SCROLL);
  // A shelf whose content fits does not scroll, so a sideways finger lifts.
  expect(pressTurn(10, 3, 50, true, false)).toBe(PRESS_LIFT);
  // Under 8 px nothing is decided yet.
  expect(pressTurn(5, 5, 50, true, true)).toBe(PRESS_HELD);
});

test("a finger held still lifts after a long press, in any direction after", () => {
  expect([pressTurn(2, 1, LIFT_HOLD_MS - 1, true, true), pressTurn(2, 1, LIFT_HOLD_MS, true, true)]).toEqual([PRESS_HELD, PRESS_LIFT]);
});

test("a vertical wheel over a shelf scrolls it sideways; a sideways swipe is left to the browser", () => {
  expect(shelfWheel(0, 100, 0)).toBe(100);
  expect(shelfWheel(0, -3, 1)).toBe(-100);
  expect(shelfWheel(2, 40, 0)).toBe(40);
  expect([shelfWheel(30, 10, 0), shelfWheel(-12, 12, 0), shelfWheel(0, 0, 0)]).toEqual([0, 0, 0]);
});

test("a shelf is declared each frame; its nodes carry its mark; a fifth is refused", () => {
  const f = new UiFrame();
  f.begin(16 / 9);
  const bag = shelf(f, 7, 168, 400, 900, 230, 2300);
  f.onShelf = bag;
  const cell = f.add(1, K_PANEL, 200, 410, 52, 52, 0);
  f.onShelf = 0;
  const after = f.add(2, K_PANEL, 0, 0, 10, 10, 0);
  expect([bag, cell.shelf, after.shelf, f.shelves[0]!.order, f.shelfCount]).toEqual([1, 1, 0, 0, 1]);
  for (let k = 2; k <= MAX_SHELVES; k++) expect(shelf(f, 7 + k, 0, 0, 10, 10, 10)).toBe(k);
  expect([shelf(f, 99, 0, 0, 10, 10, 10), f.shelfCount, f.shelves.length]).toEqual([0, MAX_SHELVES, MAX_SHELVES]);
  // The next frame begins with none, and no node stamped.
  f.dragging = true;
  f.begin(16 / 9);
  expect([f.shelfCount, f.onShelf, f.dragging, f.add(3, K_PANEL, 0, 0, 1, 1, 0).shelf]).toEqual([0, 0, false, 0]);
});

test("a shelf keeps its scroll by its key across frames, whatever order the shelves come in; no slot is made twice", () => {
  const f = new UiFrame();
  f.begin(16 / 9);
  shelf(f, 10, 0, 0, 100, 50, 400);
  shelf(f, 20, 0, 60, 100, 50, 400);
  const slots = [...f.shelves];
  // The shell reports what it scrolled.
  f.shelves[0]!.scrollLeft = 30;
  f.shelves[1]!.scrollLeft = 75;
  // The box shuts: the bag comes first and keeps its scroll.
  f.begin(16 / 9);
  expect(shelf(f, 20, 0, 0, 100, 50, 400)).toBe(1);
  expect(f.shelves[0]!.scrollLeft).toBe(75);
  // A new box opens above it: the bag still keeps its scroll, and the new box starts at 0.
  f.begin(16 / 9);
  shelf(f, 30, 0, 0, 100, 50, 400);
  shelf(f, 20, 0, 60, 100, 50, 400);
  expect([f.shelves[0]!.key, f.shelves[0]!.scrollLeft, f.shelves[1]!.key, f.shelves[1]!.scrollLeft]).toEqual([30, 0, 20, 75]);
  // The same four objects all along: a frame makes none.
  expect(new Set(f.shelves)).toEqual(new Set(slots.concat(f.shelves)));
  expect(f.shelves.length).toBe(MAX_SHELVES);
  // A scroll asked for lasts one frame.
  f.shelves[1]!.scrollTo = 120;
  f.begin(16 / 9);
  shelf(f, 30, 0, 0, 100, 50, 400);
  shelf(f, 20, 0, 60, 100, 50, 400);
  expect(f.shelves[1]!.scrollTo).toBe(-1);
});

test("a point over a scrolled shelf is found on its content", () => {
  const f = new UiFrame();
  f.begin(16 / 9);
  shelf(f, 1, 168, 100, 900, 230, 2300);
  shelf(f, 2, 168, 400, 900, 230, 2300);
  f.shelves[1]!.scrollLeft = 560;
  expect([shelfAt(f, 200, 150), shelfAt(f, 200, 450), shelfAt(f, 100, 450), shelfAt(f, 1068, 450), shelfAt(f, 500, 360)]).toEqual([0, 1, -1, -1, -1]);
  // The cell at x 728 of its content is under the screen's x 168 + 728 - 560.
  expect(alongShelf(f, 1, 336)).toBe(896);
  expect(alongShelf(f, 0, 336)).toBe(336);
});

interface Kept { seen: number; hidden: boolean; name: string }

test("unseen elements are hidden and kept; past the cap the longest hidden go first", () => {
  const all = new Map<number, Kept>();
  const hid: string[] = [], dropped: string[] = [];
  const hide = (t: Kept): void => void hid.push(t.name), drop = (t: Kept): void => void dropped.push(t.name);
  for (const [key, name] of [[1, "a"], [2, "b"], [3, "c"], [4, "d"]] as const) all.set(key, { seen: 1, hidden: false, name });
  // Pass 2 draws b and d: a and c hide, and none goes under a cap of 2.
  all.get(2)!.seen = all.get(4)!.seen = 2;
  let kept = keepHidden(all, 2, 0, 2, hide, drop);
  expect([kept, hid, dropped, [...all.keys()]]).toEqual([2, ["a", "c"], [], [2, 4, 1, 3]]);
  // Pass 3 draws only d: b hides too, and a, hidden longest, goes.
  all.get(4)!.seen = 3;
  kept = keepHidden(all, 3, kept, 2, hide, drop);
  expect([kept, hid, dropped, [...all.keys()]]).toEqual([2, ["a", "c", "b"], ["a"], [4, 3, 2]]);
  // A hidden one drawn again is the shell's to show; the rest stay as they were.
  const c = all.get(3)!;
  c.hidden = false;
  c.seen = 4;
  all.get(4)!.seen = 4;
  kept = keepHidden(all, 4, kept - 1, 2, hide, drop);
  expect([kept, dropped]).toEqual([1, ["a"]]);
});

test("a press carries the modifier keys held with it", () => {
  const e = (shiftKey: boolean, altKey: boolean, ctrlKey: boolean, metaKey: boolean) => ({ shiftKey, altKey, ctrlKey, metaKey });
  expect([modsOf(e(false, false, false, false)), modsOf(e(true, false, false, false)), modsOf(e(false, true, false, true)), modsOf(e(true, true, true, true))])
    .toEqual([0, MOD_SHIFT, MOD_ALT | MOD_META, MOD_SHIFT | MOD_ALT | MOD_CTRL | MOD_META]);
  // The interface hands them, and a lift, to the screen that drew the node, and clears them after.
  const ui = new Ui(), screen = ui.screens[0]!, at = ui.screens.indexOf(screen);
  const got: number[][] = [];
  Object.assign(screen, { isOpen: () => true, pointer: (kind: number, _key: number, _x: number, _y: number, _button: number, c: { mods: number }) => (got.push([kind, c.mods]), true) });
  ui.frame.begin(16 / 9);
  ui.frame.owner = at;
  ui.frame.add(4242, K_BUTTON, 0, 0, 10, 10, 0).interactive = true;
  const session = {} as ClientSession;
  ui.pointer(0, 4242, 1, 1, 0, session, 0, MOD_SHIFT | MOD_ALT);
  ui.pointer(4, 4242, 1, 1, 0, session, 0, MOD_SHIFT | MOD_ALT);
  ui.pointer(1, 4242, 1, 1, 0, session, 0, 0);
  expect(got).toEqual([[0, MOD_SHIFT | MOD_ALT], [4, MOD_SHIFT | MOD_ALT], [1, 0]]);
});

test("the free wheel hands a screen its sideways part", () => {
  const ui = new Ui(), screen = ui.screens[0]!;
  const took: number[] = [];
  Object.assign(screen, { isOpen: () => true, wheel: (dy: number, mode: number, _c: unknown, dx: number) => (took.push(dy, mode, dx), true) });
  expect(ui.wheel(0, 0, -40)).toBe(true);
  expect(ui.wheel(30, 1)).toBe(true);
  expect(took).toEqual([0, 0, -40, 30, 1, 0]);
});

test("the shell hides unseen elements so they take no pointer events, and fetches the shelves late", () => {
  const ui = readFileSync(join(CLIENT, "shell/ui.ts"), "utf8"), shelves = readFileSync(join(CLIENT, "shell/shelf.ts"), "utf8");
  const page = readFileSync(join(CLIENT, "index.html"), "utf8");
  // display:none takes an element out of hit testing; a hidden element is shown again before it is placed.
  expect(ui).toContain('b.el.style.display = "none";');
  expect(ui).toContain('b.el.style.display = "";');
  // The shelves' code and maths come after the first frame: the shell names them only in a dynamic import.
  expect(/^import\s[^\n]*(?:\.\/shelf\.ts|shelf-math\.ts)/m.test(ui)).toBe(false);
  expect(ui).toContain('import("./shelf.ts")');
  // A grabbable node's touchmove can be cancelled, and the shelf's wheel stops before the page's.
  expect(ui).toMatch(/addEventListener\("touchmove", this\.still, \{ passive: false \}\)/);
  expect(shelves).toMatch(/e\.stopPropagation\(\);[\s\S]*\{ passive: false \}/);
  // A finger pans a shelf sideways and nothing else; a swipe at its end does not go back a page.
  expect(page).toMatch(/#ui > \.hud-shelf \{[^}]*overflow: auto hidden;[^}]*touch-action: pan-x;[^}]*overscroll-behavior-x: contain;/);
});
