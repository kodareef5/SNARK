import { expect, test } from "bun:test";
// The item menu draws the bag's first slot whenever it is open.
import { ownCell } from "../../../client/core/ui/inventory.ts";
import { camp, node, screen, tap } from "../kit.ts";

test("I opens the inventory and I again closes it, the body's keys still its own", () => {
  const { h, ada, at } = camp({ screen: true });
  const view = screen(h, ada);
  expect([view.app.ui.opened("inventory"), node(view, ownCell(0))]).toEqual([false, null]);

  tap(h, view, "KeyI");
  expect(view.app.ui.opened("inventory")).toBe(true);
  expect(node(view, ownCell(0))).not.toBeNull();
  view.app.key("KeyW", true);
  h.run(1000);
  view.app.key("KeyW", false);
  expect(ada.own.z).toBeGreaterThan(at.z + 2);

  tap(h, view, "KeyI");
  expect([view.app.ui.opened("inventory"), node(view, ownCell(0))]).toEqual([false, null]);
});
