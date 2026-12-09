// The radio: a station's schedule from the server's clock, the same on every client; its rotation, ad breaks and
// missing files; tuning through the stations to off; and the station carried in a vehicle's state.

import { expect, test } from "bun:test";
import type { Registry } from "../../shared/content/registry.ts";
import { soundsHeard } from "../../shared/sound/reach.ts";
import { BLOCK_SECONDS, RADIO_OFF, RadioPlayer, itemAt, layoutBlock, stationPlayable, tuneNext, type RadioCatalog, type RadioData, type RadioItem, type RadioStation } from "../../client/core/sound/radio.ts";

const slots = (pre: string, n: number): string[] => Array.from({ length: n }, (_, k) => `${pre}/${k + 1}`);
function station(id: string, songs: number, rotation: string[]): RadioStation {
  return {
    id,
    name: id,
    rotation,
    songs: Array.from({ length: songs }, (_, k) => ({ track: `${id}_song_${k}` })),
    jingles: [`${id}_jingle_1`, `${id}_jingle_2`],
    ids: slots(`dj/${id}/id`, 3),
    intros: slots(`dj/${id}/intro`, 3),
    outros: slots(`dj/${id}/outro`, 3),
    morning: slots(`dj/${id}/morning`, 2),
    night: slots(`dj/${id}/night`, 2),
    reports: [{ slot: `dj/${id}/report/1`, city: "core:miami" }, { slot: `dj/${id}/report/2`, city: null }],
    calls: [1, 2, 3].map((c) => [{ slot: `dj/${id}/call/${c}/1`, who: "dj" }, { slot: `dj/${id}/call/${c}/2`, who: "caller" }]),
  };
}
const DATA: RadioData = {
  stations: [
    station("clutch", 6, ["id", "song", "outro", "intro", "song", "ads", "jingle", "song", "report", "call", "song", "time", "ads"]),
    station("low_perch", 4, ["id", "song", "song", "ads", "song", "time"]),
    station("squawkback", 0, ["id", "intro", "call", "outro", "ads", "jingle", "report"]),
  ],
  hours: { morning: [5, 11], night: [20, 4] },
  ad_break: [1, 2],
  ads: Array.from({ length: 6 }, (_, k) => ({ id: `brand_${k}/1`, parts: k % 3 === 0 ? [`ad/brand_${k}/1/1`, `ad/brand_${k}/1/2`] : [`ad/brand_${k}/1`] })),
};
/** Everything built, songs 80 to 120 s and jingles 10 s, each line two takes of 3 to 9 s; `lacking` the build has not. */
function catalog(lacking: (name: string) => boolean = () => false): RadioCatalog {
  const len = (name: string, lo: number, hi: number): number => lo + ([...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 1000) / 1000 * (hi - lo);
  return {
    song: (t) => (lacking(t) ? 0 : t.includes("_jingle_") ? 10 : len(t, 80, 120)),
    line: (s) => (lacking(s) ? null : [len(s, 3, 9), len(`${s}#2`, 3, 9)]),
  };
}
const noon = (): number => 12;
const items = (index: number, block: number, cat = catalog(), hourAt = noon, city = "core:miami"): RadioItem[] => layoutBlock(DATA, DATA.stations[index]!, cat, block, city, hourAt);

test("a station's schedule is the same for the same station and hour on any client", () => {
  expect(items(0, 7)).toEqual(items(0, 7));
  expect(items(0, 7)).not.toEqual(items(0, 8));
  expect(items(0, 7).map((i) => i.song).filter(Boolean)).not.toEqual(items(1, 7).map((i) => i.song).filter(Boolean));
  // Two clients, each its own player, at one second of the server's clock: the same song, the same second into it.
  const a = new RadioPlayer(DATA, catalog()), b = new RadioPlayer(DATA, catalog());
  const car = [{ station: 1, x: 0, y: 0, z: 0, inside: true, held: false }];
  for (const s of [7 * BLOCK_SECONDS + 1234.5, 99 * BLOCK_SECONDS + 17]) {
    const pa = a.update(s, car, { x: 0, y: 0, z: 0 }, "core:miami", noon, 0);
    const pb = b.update(s, car, { x: 0, y: 0, z: 0 }, "core:miami", noon, 0);
    expect([pa.song, pa.line, pa.item, pa.lineItem]).toEqual([pb.song, pb.line, pb.item, pb.lineItem]);
    expect(pa.song === "" ? pa.lineInto : pa.offset).toBeCloseTo(pb.song === "" ? pb.lineInto : pb.offset, 9);
  }
});

test("an hour is filled in order, none overlapping and none past its end", () => {
  const its = items(0, 3);
  for (let k = 1; k < its.length; k++) expect(its[k]!.at).toBeGreaterThanOrEqual(its[k - 1]!.at + its[k - 1]!.seconds);
  const end = its.at(-1)!;
  expect(end.at + end.seconds).toBeLessThanOrEqual(BLOCK_SECONDS);
  expect(BLOCK_SECONDS - (end.at + end.seconds)).toBeLessThan(30);
  expect(itemAt(its, its[5]!.at + 0.1)).toBe(5);
  expect(itemAt(its, its[5]!.at + its[5]!.seconds + 0.2)).toBe(-1);
});

test("the rotation is followed from its top, and an ad break is one or two ads", () => {
  // Each item's segment comes in rotation order: a call's turns and a break's ads come together.
  const rotation = DATA.stations[0]!.rotation;
  for (const block of [0, 1, 2, 3]) {
    const its = items(0, block);
    expect(its[0]!.segment).toBe("id");
    let r = 0;
    const segs = its.map((i) => i.segment).filter((s, k, all) => k === 0 || s !== all[k - 1] || s === "song");
    for (const seg of segs) {
      while (rotation[r % rotation.length] !== seg) r++;
      r++;
    }
    // A break is its ads' parts in order: one or two ads, never none and never three.
    let breakAds = 0;
    for (let k = 0; k <= its.length; k++) {
      const it = its[k];
      if (it?.segment === "ads") {
        if (/\/1$/.test(it.line) || /\/1\/1$/.test(it.line)) breakAds++;
      } else if (breakAds > 0) {
        expect(breakAds).toBeGreaterThanOrEqual(1);
        expect(breakAds).toBeLessThanOrEqual(2);
        breakAds = 0;
      }
    }
  }
  const counts = new Set<number>();
  for (let block = 0; block < 12; block++) {
    let n = 0;
    for (const it of items(1, block)) {
      if (it.segment === "ads" && !it.line.endsWith("/2")) n++;
      else if (n > 0) (counts.add(n), (n = 0));
    }
  }
  expect([...counts].sort()).toEqual([1, 2]);
});

test("no song plays twice in an hour until every song has played", () => {
  const songs = items(1, 5).filter((i) => i.segment === "song").map((i) => i.song);
  for (let k = 0; k + 4 <= songs.length; k += 4) expect(new Set(songs.slice(k, k + 4)).size).toBe(4);
  for (let k = 1; k < songs.length; k++) expect(songs[k]).not.toBe(songs[k - 1]);
});

test("time lines follow the game's hour, and the report names the player's city", () => {
  const said = (hour: number) => items(0, 2, catalog(), () => hour).filter((i) => i.segment === "time").map((i) => i.line);
  expect(said(7).every((l) => l.includes("/morning/"))).toBe(true);
  expect(said(23).every((l) => l.includes("/night/"))).toBe(true);
  expect(said(7).length).toBeGreaterThan(0);
  expect(said(15)).toEqual([]);
  const reports = (city: string) => new Set(items(0, 2, catalog(), noon, city).filter((i) => i.segment === "report").map((i) => i.line));
  expect([...reports("core:miami")]).toEqual(["dj/clutch/report/1"]);
  expect([...reports("core:tampa")]).toEqual(["dj/clutch/report/2"]);
});

test("what the build lacks is skipped, and a station with nothing to play is not tuned", () => {
  // No lines at all: the songs and jingles alone.
  const songsOnly = catalog((n) => n.includes("/"));
  expect(items(0, 1, songsOnly).every((i) => i.song !== "")).toBe(true);
  // A missing song is never named.
  const lacking = catalog((n) => n === "clutch_song_2");
  expect(items(0, 1, lacking).some((i) => i.song === "clutch_song_2")).toBe(false);
  // A music station with no song built, and a talk station with no whole call, have nothing to play.
  const noSongs = catalog((n) => n.startsWith("low_perch_song"));
  expect(stationPlayable(DATA.stations[1]!, noSongs)).toBe(false);
  expect(items(1, 1, noSongs)).toEqual([]);
  expect(stationPlayable(DATA.stations[2]!, catalog())).toBe(true);
  expect(stationPlayable(DATA.stations[2]!, catalog((n) => n.includes("/call/")))).toBe(false);
  const player = new RadioPlayer(DATA, noSongs);
  expect(player.playable).toEqual([true, false, true]);
  expect(tuneNext(1, player.playable)).toBe(3);
  // Nothing built at all: every station off, and the radio silent.
  const none = new RadioPlayer(DATA, catalog(() => true));
  expect(none.playable).toEqual([false, false, false]);
  const plan = none.update(5000, [{ station: 1, x: 0, y: 0, z: 0, inside: true, held: false }], { x: 0, y: 0, z: 0 }, "", noon, 0);
  expect([plan.song, plan.line, plan.station]).toEqual(["", "", RADIO_OFF]);
});

test("the radio's spoken lines ship in the client's sound file", () => {
  const ids = ["core:onair/sound/dj/clutch/id/1", "core:onair/sound/ad/peck_and_portion/1/2", "core:nobody/sound/x"];
  const heard = soundsHeard(ids, { defs: [], vehicle: [] } as unknown as Registry);
  expect([...heard].sort()).toEqual(ids.slice(0, 2).sort());
});

test("a radio is heard at the ear inside, and quieter, duller and placed outside", () => {
  const p = new RadioPlayer(DATA, catalog());
  const ear = { x: 0, y: 0, z: 0 };
  const inside = p.update(100, [{ station: 1, x: 0, y: 0, z: 0, inside: true, held: false }], ear, "", noon, 0);
  expect([inside.flat, inside.gain, inside.inside]).toEqual([true, 1, true]);
  const out = p.update(100, [{ station: 1, x: 8, y: 0, z: 0, inside: false, held: false }], ear, "", noon, 0);
  expect(out.flat).toBe(false);
  expect(out.gain).toBeLessThan(0.6);
  expect(out.low).toBeLessThanOrEqual(1800);
  expect(out.x).toBe(8);
  // The nearest of two is heard, and none past its range.
  const two = p.update(100, [{ station: 1, x: 30, y: 0, z: 0, inside: false, held: false }, { station: 2, x: 0, y: 0, z: 12, inside: false, held: true }], ear, "", noon, 0);
  expect(two.station).toBe(2);
  expect(p.update(100, [{ station: 1, x: 300, y: 0, z: 0, inside: false, held: false }], ear, "", noon, 0).station).toBe(RADIO_OFF);
});

test("tuning steps through the stations that play, then off", () => {
  const playable = [true, false, true];
  expect(tuneNext(RADIO_OFF, playable)).toBe(1);
  expect(tuneNext(1, playable)).toBe(3);
  expect(tuneNext(3, playable)).toBe(RADIO_OFF);
  expect(tuneNext(RADIO_OFF, [false, false])).toBe(RADIO_OFF);
});
