// The radio: a station's schedule from the server's clock, the same on every client; its rotation, ad breaks and
// missing files; tuning through the stations to off; and the station carried in a vehicle's state.

import { expect, test } from "bun:test";
import { RADIO_OFF, tuneNext } from "../../client/core/sound/radio.ts";

test("tuning steps through the stations that play, then off", () => {
  const playable = [true, false, true];
  expect(tuneNext(RADIO_OFF, playable)).toBe(1);
  expect(tuneNext(1, playable)).toBe(3);
  expect(tuneNext(3, playable)).toBe(RADIO_OFF);
  expect(tuneNext(RADIO_OFF, [false, false])).toBe(RADIO_OFF);
});
