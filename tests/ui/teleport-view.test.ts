import { expect, test } from "bun:test";
import "../../client/core/teleport-late.ts";
import { KEY_TELEPORT } from "../../client/core/teleport/part.ts";
import { TP_BEGIN } from "../../shared/net/teleport.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { takeTeleports } from "../../client/core/teleport/told.ts";
import { goTo, onPad, pad, padCamp, stand } from "../fixtures/teleport.ts";
import { put, screen, survivor } from "../kit/kit.ts";

test("a traveller sees the destination through the pad transfer", () => {
  const { h, ada, at } = padCamp({ tribe: "Ridge", god: true });
  const a = pad(h, ada, at);
  pad(h, ada, { x: at.x + 60, z: at.z });
  put(h, ada, onPad(h, a, 0, -15));
  const eve = survivor(h, "eve", { screen: true, tribe: "Ridge", god: true, at: onPad(h, a, 0, -16) });
  stand(h, ada, a, 2, 0);
  stand(h, eve, a, -2, 0);
  const view = screen(h, eve);
  h.run(1000);
  takeTeleports(ada);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  const trip = takeTeleports(ada).find((m) => m.op === TP_BEGIN)!;
  let sawCharge = false, sawCut = false, covered = false;
  h.run(5100, () => {
    const frame = view.app.ui.frame;
    sawCharge ||= frame.find(KEY_TELEPORT + 3)?.text.startsWith("To ") === true;
    if (Math.abs(eve.renderClock - trip.at) > 2) return;
    sawCut = true;
    covered ||= frame.find(KEY_TELEPORT + 2) !== null;
  });
  expect(h.host.teleports.moved).toBe(1);
  expect(sawCharge && sawCut).toBe(true);
  expect(covered).toBe(false);
});
