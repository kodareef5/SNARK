import { expect, test } from "bun:test";
import { TeleportHearing } from "../../client/core/teleport/hearing.ts";
import { ARRIVAL_TICKS, Shows } from "../../client/core/teleport/show.ts";
import { TP_BEGIN, TP_CANCEL, TP_LOOK_PAD, TP_LOOK_PLAIN, teleportMessage } from "../../shared/net/teleport.ts";
import { cueKey } from "../../shared/sound/cues.ts";

function playback(look = TP_LOOK_PAD) {
  const clock = { shows: new Shows(), tick: 0 };
  const hearing = new TeleportHearing(clock), trip = teleportMessage();
  Object.assign(trip, { op: TP_BEGIN, id: 1, look, at: 120, charge: 120 });
  clock.shows.read(trip, 0);
  const frame = (sinceMove: number): number[] => {
    clock.tick = trip.at + sinceMove;
    const keys: number[] = [];
    hearing.update(trip.from, () => 1, (_owner, key) => { keys.push(key); }, () => {});
    return keys;
  };
  return { clock, trip, frame };
}

test("the arrival sounds once as the descending field meets the deck", () => {
  const { frame } = playback();
  frame(-30);
  frame(-18);
  expect(frame(0)).toEqual([cueKey("teleport/out")]);
  expect(frame(ARRIVAL_TICKS - 0.1)).toEqual([]);
  expect(frame(ARRIVAL_TICKS)).toEqual([cueKey("teleport/in")]);
  expect(frame(ARRIVAL_TICKS + 1)).toEqual([]);
});

test("joining during the sweep hears its landing and joining later skips it", () => {
  const early = playback(), late = playback();
  expect(early.frame(5)).toEqual([]);
  expect(early.frame(ARRIVAL_TICKS)).toEqual([cueKey("teleport/in")]);
  expect(late.frame(ARRIVAL_TICKS + 5)).toEqual([]);
});

test("a cancelled transfer stays quiet at the landing tick", () => {
  const { frame, clock, trip } = playback();
  frame(-30);
  trip.op = TP_CANCEL;
  clock.shows.read(trip, trip.at - 10);
  expect(frame(ARRIVAL_TICKS)).toEqual([]);
});

test("a plain teleport sounds at the cut", () => {
  const { frame } = playback(TP_LOOK_PLAIN);
  expect(frame(0)).toEqual([cueKey("teleport/in")]);
  expect(frame(ARRIVAL_TICKS)).toEqual([]);
});
