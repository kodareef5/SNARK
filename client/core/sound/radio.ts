// The radio: six stations (assets/source/core/radio/stations.json), each a rotation of songs, DJ links, ad breaks,
// jingles and station IDs. Every client hears the same station state with nothing sent while it plays: the schedule is a
// pure function of the server's clock and the station, laid out an hour at a time from a seed of the station and the
// hour, so two players in one car hear the same song at the same second. Songs and jingles stream whole as Opus
// (client/sound plays them, as it plays the music); the spoken lines are sounds of `core:onair` played through the mixer.
// What the build lacks is skipped, and a station with nothing to play is not tuned to.

import { Rng } from "../../../shared/rng.ts";
import { hashString } from "../../../shared/hash.ts";
import { TOP_HZ, distanceGain, lowpassAt } from "./place.ts";
import type { ClockScales } from "../../../shared/sim/clock.ts";
import { RADIO_MOST } from "../../../shared/sound/radio.ts";

export { RADIO_MOST, tuneNext } from "../../../shared/sound/radio.ts";

/** The station a vehicle or a held radio is tuned to on the wire: 0 for off, else its index in stations.json plus one. */
export const RADIO_OFF = 0;
/** Seconds of the server's clock each laid-out stretch of a station covers; each starts afresh from its rotation's top. */
export const BLOCK_SECONDS = 3600;
/** Seconds of quiet between two items. */
export const GAP_SECONDS = 0.4;
/** The owner of the spoken lines: `core:onair/sound/<slot>`. */
export const ONAIR = "core:onair";

export interface RadioCallPart {
  slot: string;
  who: string;
  nonsense?: boolean;
}

/** A station as stations.json gives it: only what the player reads. */
export interface RadioStation {
  id: string;
  name: string;
  rotation: readonly string[];
  songs: readonly { track: string }[];
  jingles: readonly string[];
  ids: readonly string[];
  intros: readonly string[];
  outros: readonly string[];
  morning: readonly string[];
  night: readonly string[];
  reports: readonly { slot: string; city: string | null }[];
  calls: readonly (readonly RadioCallPart[])[];
}

export interface RadioData {
  stations: readonly RadioStation[];
  /** The hours the morning and the night lines are said in, each from its first up to its second, round midnight if it wraps. */
  hours: { morning: readonly [number, number]; night: readonly [number, number] };
  /** The fewest and the most ads in a break. */
  ad_break: readonly [number, number];
  ads: readonly { id: string; parts: readonly string[] }[];
}

/** What the build has: songs.json's songs and jingles, and the sound rows' lines. */
export interface RadioCatalog {
  /** Seconds of a song or jingle by its track id, or 0 where the build has none. */
  song(track: string): number;
  /** Seconds of each take of a spoken line by its slot, or null where the build has none. */
  line(slot: string): readonly number[] | null;
}

/** One thing a station plays: a song or jingle streamed, or one spoken line. */
export interface RadioItem {
  /** Seconds from the start of its block. */
  at: number;
  seconds: number;
  /** The track streamed, or "" for a line. */
  song: string;
  /** The line's slot, or "" for a song. */
  line: string;
  /** Which take of the line. */
  take: number;
  /** The rotation's segment it plays: song, jingle, id, intro, outro, time, report, call or ads. */
  segment: string;
  /** A caller's turn, heard as down a phone line. */
  phone: boolean;
}

/** Whether hour `h` is in [from, to), round midnight where `to` is not after `from`. */
function within(h: number, span: readonly [number, number]): boolean {
  return span[0] < span[1] ? h >= span[0] && h < span[1] : h >= span[0] || h < span[1];
}

/** Whether `station` has anything to play in this build: a song, or for a talk station a whole call. */
export function stationPlayable(station: RadioStation, catalog: RadioCatalog): boolean {
  if (station.songs.length > 0) return station.songs.some((s) => catalog.song(s.track) > 0);
  return station.calls.some((c) => c.length > 0 && c.every((p) => catalog.line(p.slot) !== null));
}

/** Shuffled turns through `n` choices, none again until all have come, and a new round not starting on the last one. */
class Deck {
  private order: number[] = [];
  private k = 0;
  last = -1;
  private readonly n: number;
  private readonly rng: Rng;
  constructor(n: number, rng: Rng) {
    this.n = n;
    this.rng = rng;
  }

  /** The next choice for which `fits` holds, taken from the rest of this round; -1 if none does. */
  next(fits: (i: number) => boolean): number {
    if (this.n === 0) return -1;
    if (this.k >= this.order.length) this.shuffle();
    for (let j = this.k; j < this.order.length; j++) {
      const i = this.order[j]!;
      if (!fits(i)) continue;
      this.order[j] = this.order[this.k]!;
      this.order[this.k++] = i;
      this.last = i;
      return i;
    }
    return -1;
  }

  private shuffle(): void {
    const o = (this.order = Array.from({ length: this.n }, (_, i) => i));
    for (let i = o.length - 1; i > 0; i--) {
      const j = this.rng.int(i + 1);
      const t = o[i]!;
      o[i] = o[j]!;
      o[j] = t;
    }
    if (o.length > 1 && o[0] === this.last) {
      o[0] = o[1]!;
      o[1] = this.last;
    }
    this.k = 0;
  }
}

/** The seed of a station's block: its id and the block's number. */
function seedOf(id: string, block: number): number {
  return (hashString(id) ^ Math.imul(block + 1, 0x9e3779b1)) >>> 0;
}

/**
 * What station `st` plays in block `block` (seconds BLOCK_SECONDS × block onward of the server's clock), in order. The
 * rotation is followed from its top and looped; a segment the build cannot fill is skipped, and one that does not fit
 * before the block's end gives way to the next that does. `city` picks the report; `hourAt` gives the game's hour at a
 * second of the server's clock, for the morning and night lines. `lastSong` is the song the block before ended on, so this
 * one does not start with it. Pure: the same arguments give the same items on every client.
 */
export function layoutBlock(data: RadioData, st: RadioStation, catalog: RadioCatalog, block: number, city: string, hourAt: (seconds: number) => number, lastSong = "", blockSeconds = BLOCK_SECONDS): RadioItem[] {
  const items: RadioItem[] = [];
  if (!stationPlayable(st, catalog)) return items;
  const rng = new Rng(seedOf(st.id, block));
  const songs = st.songs.map((s) => s.track).filter((t) => catalog.song(t) > 0);
  const calls = st.calls.filter((c) => c.length > 0 && c.every((p) => catalog.line(p.slot) !== null));
  const ads = data.ads.filter((a) => a.parts.length > 0 && a.parts.every((p) => catalog.line(p) !== null));
  const songDeck = new Deck(songs.length, rng);
  songDeck.last = songs.indexOf(lastSong);
  const callDeck = new Deck(calls.length, rng);
  const adDeck = new Deck(ads.length, rng);
  const lastOf = new Map<readonly string[], string>();
  let t = 0;
  const room = (seconds: number): boolean => t + seconds <= blockSeconds;
  const put = (seconds: number, song: string, line: string, take: number, segment: string, phone = false): void => {
    items.push({ at: t, seconds, song, line, take, segment, phone });
    t += seconds + GAP_SECONDS;
  };
  /** A take of a line, chosen now so its length is known: [take, seconds], or null where it has none. */
  const take = (slot: string): [number, number] | null => {
    const takes = catalog.line(slot);
    if (!takes || takes.length === 0) return null;
    const k = rng.int(takes.length);
    return [k, takes[k]!];
  };
  /** One line of `slots` the build has, not the one said last from them, if it fits. */
  const say = (slots: readonly string[], segment: string): void => {
    const have = slots.filter((s) => catalog.line(s) !== null);
    const others = have.length > 1 ? have.filter((s) => s !== lastOf.get(slots)) : have;
    if (others.length === 0) return;
    const slot = others[rng.int(others.length)]!;
    const tk = take(slot);
    if (!tk || !room(tk[1])) return;
    lastOf.set(slots, slot);
    put(tk[1], "", slot, tk[0], segment);
  };
  /** Lines in order, all or none: a call's turns, an ad's parts. `phone` says which are a caller's. */
  const run = (slots: readonly string[], segment: string, phone: readonly boolean[] = []): boolean => {
    const takes = slots.map(take);
    if (takes.some((tk) => tk === null)) return false;
    const total = takes.reduce((s, tk) => s + tk![1] + GAP_SECONDS, -GAP_SECONDS);
    if (!room(total)) return false;
    slots.forEach((slot, k) => put(takes[k]![1], "", slot, takes[k]![0], segment, phone[k] ?? false));
    return true;
  };
  const stream = (track: string, segment: string): void => {
    const seconds = catalog.song(track);
    if (seconds > 0 && room(seconds)) put(seconds, track, "", 0, segment);
  };
  for (let placed = true; placed; ) {
    placed = false;
    for (const segment of st.rotation) {
      const before = items.length;
      if (segment === "song") {
        const i = songDeck.next((i) => room(catalog.song(songs[i]!)));
        if (i >= 0) stream(songs[i]!, segment);
      } else if (segment === "jingle") {
        const have = st.jingles.filter((j) => catalog.song(j) > 0 && room(catalog.song(j)));
        const others = have.length > 1 ? have.filter((j) => j !== lastOf.get(st.jingles)) : have;
        if (others.length > 0) {
          const j = others[rng.int(others.length)]!;
          lastOf.set(st.jingles, j);
          stream(j, segment);
        }
      } else if (segment === "id") say(st.ids, segment);
      else if (segment === "intro") say(st.intros, segment);
      else if (segment === "outro") say(st.outros, segment);
      else if (segment === "time") {
        const h = hourAt(block * blockSeconds + t);
        if (within(h, data.hours.morning)) say(st.morning, segment);
        else if (within(h, data.hours.night)) say(st.night, segment);
      } else if (segment === "report") {
        const ours = st.reports.find((r) => r.city === city && catalog.line(r.slot) !== null);
        const any = ours ?? st.reports.find((r) => r.city === null && catalog.line(r.slot) !== null);
        if (any) say([any.slot], segment);
      } else if (segment === "call") {
        const i = callDeck.next((i) => room(calls[i]!.length * GAP_SECONDS));
        if (i >= 0) run(calls[i]!.map((p) => p.slot), segment, calls[i]!.map((p) => p.who === "caller"));
      } else if (segment === "ads") {
        const [least, most] = data.ad_break;
        const want = least + rng.int(Math.max(0, most - least) + 1);
        for (let n = 0; n < want; n++) {
          const i = adDeck.next(() => true);
          if (i < 0 || !run(ads[i]!.parts, segment)) break;
        }
      }
      if (items.length > before) placed = true;
    }
  }
  return items;
}

/** The last song of an hour's items, or "" where it has none. */
function lastSong(items: readonly RadioItem[]): string {
  for (let k = items.length - 1; k >= 0; k--) if (items[k]!.segment === "song") return items[k]!.song;
  return "";
}

/** The item of `items` playing `into` seconds into its block, or -1 for a gap between two. */
export function itemAt(items: readonly RadioItem[], into: number): number {
  let lo = 0;
  let hi = items.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid]!.at <= into) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found >= 0 && into < items[found]!.at + items[found]!.seconds ? found : -1;
}

/** What the radio reads of the session each frame: the server's tick as the client keeps it, the game's clock, the map. */
export interface RadioView {
  tick: number;
  dayOffset: number;
  scales: ClockScales;
  city: string;
}

/** A radio heard near the ear: a vehicle tuned to a station, or a radio held in hand. */
export interface RadioSource {
  station: number;
  x: number;
  y: number;
  z: number;
  /** The listener sits in it or holds it: heard at the ear. */
  inside: boolean;
  /** A radio held in hand, heard plainly from outside; a car's is heard through its body. */
  held: boolean;
}

/** What the device streams of the radio this frame (client/sound), and the line the mixer plays. */
export class RadioPlan {
  /** The song or jingle streaming, or "" for none; `item` names this play of it, so the same song twice is two plays. */
  song = "";
  item = -1;
  /** Seconds into it now. */
  offset = 0;
  /** Gain after distance, at the ear or placed at (x, y, z) metres from the ear, and the low-pass in Hz. */
  gain = 0;
  flat = true;
  x = 0;
  y = 0;
  z = 0;
  low = TOP_HZ;
  /** The spoken line playing, or "" for none: its slot, take, play, seconds into it, and where it is heard from. */
  line = "";
  take = 0;
  phone = false;
  lineItem = -1;
  lineInto = 0;
  /** The source heard, in world metres, and its gain before distance and range, for the mixer to place a line. */
  wx = 0;
  wy = 0;
  wz = 0;
  level = 0;
  range = 0;
  /** The listener sits in what plays it, so the score makes way. */
  inside = false;
  /** The station heard (0 for none), and the slots of the lines due in the next seconds, to be held in time. */
  station = RADIO_OFF;
  readonly soon: string[] = [];
}

/** Metres a held radio counts as farther than a car's at the same place: a survivor in a playing car is heard as the car. */
const HELD_BIAS = 1;
/** Metres a car's radio is heard to outside it, and a held radio. */
export const CAR_RANGE = 40;
export const HELD_RANGE = 28;
/** A car's radio heard from outside is this much quieter, and no brighter than this, through its body. */
const OUTSIDE = 0.55;
const CAR_LOW = 1800;
const HELD_LOW = 6000;
/** Seconds ahead the lines to come are held. */
const SOON = 20;

/** Plays the radio for one client each frame (Sounds.radio). */
export class RadioPlayer {
  /** By station index: whether it has anything to play in this build. */
  playable: readonly boolean[] = [];
  readonly plan = new RadioPlan();
  /** By station index: the hour laid out, and its last song as the next hour sees it (laid out alone), once known. */
  private readonly blocks = new Map<number, { block: number; items: RadioItem[]; last: string | null }>();
  private key = NaN;
  private city = "";
  readonly data: RadioData;
  private catalog: RadioCatalog;

  constructor(data: RadioData, catalog: RadioCatalog) {
    this.data = data;
    this.catalog = catalog;
    this.setCatalog(catalog);
  }

  /** What the build has, again: songs.json or the sound rows came. */
  setCatalog(catalog: RadioCatalog): void {
    this.catalog = catalog;
    this.playable = this.data.stations.slice(0, RADIO_MOST).map((s) => stationPlayable(s, catalog));
    this.blocks.clear();
  }

  /** The items of station `index` in block `block`, laid out once while the clock and the city hold. */
  items(index: number, block: number, city: string, hourAt: (seconds: number) => number): readonly RadioItem[] {
    const kept = this.blocks.get(index);
    const st = this.data.stations[index]!;
    if (kept && kept.block === block) {
      // Worked out a frame after the hour's own layout, so the hour's turn costs one layout.
      kept.last ??= lastSong(layoutBlock(this.data, st, this.catalog, block, city, hourAt));
      return kept.items;
    }
    const last = kept && kept.block === block - 1 && kept.last !== null ? kept.last : block > 0 ? lastSong(layoutBlock(this.data, st, this.catalog, block - 1, city, hourAt)) : "";
    const items = layoutBlock(this.data, st, this.catalog, block, city, hourAt, last);
    this.blocks.set(index, { block, items, last: null });
    return items;
  }

  /**
   * The plan for a listener at `ear` hearing `sources` at `seconds` of the server's clock: the radio the listener is in or
   * holds, else the nearest within its range. `key` changes when the game's clock is set or scaled, so the hours are laid
   * out again.
   */
  update(seconds: number, sources: readonly RadioSource[], ear: { x: number; y: number; z: number }, city: string, hourAt: (seconds: number) => number, key: number): RadioPlan {
    const p = this.plan;
    p.song = p.line = "";
    p.item = -1;
    p.station = RADIO_OFF;
    p.inside = false;
    p.soon.length = 0;
    let best: RadioSource | null = null;
    let bestD = Infinity;
    let bestRank = Infinity;
    for (const s of sources) {
      if (s.station <= RADIO_OFF || !this.playable[s.station - 1]) continue;
      const d = s.inside ? -1 : Math.hypot(s.x - ear.x, s.y - ear.y, s.z - ear.z);
      const rank = d + (s.held ? HELD_BIAS : 0);
      if (d < (s.held ? HELD_RANGE : CAR_RANGE) && rank < bestRank) {
        best = s;
        bestD = d;
        bestRank = rank;
      }
    }
    if (!best) return p;
    const range = best.held ? HELD_RANGE : CAR_RANGE;
    p.station = best.station;
    p.inside = best.inside;
    p.flat = best.inside;
    p.level = best.inside ? 1 : best.held ? 1 : OUTSIDE;
    p.range = range;
    p.wx = best.x;
    p.wy = best.y;
    p.wz = best.z;
    p.gain = best.inside ? 1 : p.level * distanceGain(bestD, range);
    p.low = best.inside ? TOP_HZ : Math.min(lowpassAt(bestD, range), best.held ? HELD_LOW : CAR_LOW);
    p.x = best.x - ear.x;
    p.y = best.y - ear.y;
    p.z = best.z - ear.z;
    if (key !== this.key || city !== this.city) {
      this.key = key;
      this.city = city;
      this.blocks.clear();
    }
    const block = Math.floor(seconds / BLOCK_SECONDS);
    const into = seconds - block * BLOCK_SECONDS;
    const items = this.items(best.station - 1, block, city, hourAt);
    const k = itemAt(items, into);
    if (k >= 0) {
      const it = items[k]!;
      const play = block * 4096 + k;
      if (it.song !== "") {
        p.song = it.song;
        p.item = play;
        p.offset = into - it.at;
      } else {
        p.line = it.line;
        p.take = it.take;
        p.phone = it.phone;
        p.lineItem = play;
        p.lineInto = into - it.at;
      }
    }
    for (let j = Math.max(0, k); j < items.length && items[j]!.at < into + SOON; j++) if (items[j]!.line !== "") p.soon.push(items[j]!.line);
    return p;
  }
}
