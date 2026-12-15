import { expect, test } from "bun:test";
import { ContainerVisit } from "../../client/core/ui/container-visit.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { MF_LED } from "../../shared/sim/character.ts";

/** A panel as the inventory is one, and what the session tells it: the box that is open and whether the body is led. */
function panel() {
  const visit = new ContainerVisit();
  const screen = { open: false, show() { screen.open = true; }, close() { screen.open = false; visit.dismiss(); } };
  const box = (name: string) => ({ name }) as unknown as NonNullable<ClientSession["open"]>;
  const tell = (open: ClientSession["open"], led: boolean, busy = false) =>
    visit.update({ open, own: { mflags: led ? MF_LED : 0 } } as unknown as ClientSession, screen, busy);
  return { visit, screen, box, tell };
}

test("A box Sir. EE opens is shown to be watched, and goes when he closes it", () => {
  const { visit, screen, box, tell } = panel(), first = box("Large storage"), second = box("Forge");
  expect(tell(first, true)).toBe(true);
  expect([screen.open, visit.watching, visit.his, visit.visible(first)]).toEqual([true, true, true, first]);
  // Straight from one to the next it stays up.
  tell(second, true);
  expect([screen.open, visit.watching, visit.visible(second)]).toEqual([true, true, second]);
  tell(null, true);
  expect([screen.open, visit.watching, visit.his]).toEqual([false, false, false]);
});

test("What the player has open is left as it is, and his own closing only hides a box of Sir. EE's", () => {
  const { visit, screen, box, tell } = panel(), first = box("Large storage"), second = box("Forge");
  // His own pack is up: it shows his pack still.
  screen.show();
  expect(tell(first, true)).toBe(false);
  expect([screen.open, visit.watching, visit.visible(first)]).toEqual([true, false, null]);
  tell(null, true);
  expect(screen.open).toBe(true);
  screen.close();
  // Another screen of his is up, as the map.
  expect(tell(second, true, true)).toBe(false);
  expect([screen.open, visit.watching]).toEqual([false, false]);
  tell(null, true);
  // He closes one he was watching: it is hidden, still known as Sir. EE's, and the next box is shown again.
  tell(first, true);
  screen.close();
  expect([visit.watching, visit.his, visit.visible(first)]).toEqual([false, true, null]);
  tell(null, true);
  expect(tell(second, true)).toBe(true);
});

test("When the player takes over, what he was watching goes; a box he opens himself is his to use", () => {
  const { visit, screen, box, tell } = panel(), first = box("Large storage"), second = box("Forge");
  tell(first, true);
  tell(first, false);
  expect([screen.open, visit.watching]).toEqual([false, false]);
  tell(null, false);
  expect(tell(second, false)).toBe(true);
  expect([screen.open, visit.watching, visit.his, visit.visible(second)]).toEqual([true, false, false, second]);
  tell(null, false);
  expect(screen.open).toBe(false);
});
