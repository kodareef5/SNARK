// People are heard: Cast's people and the city's civilians, each in a voice of the bank (shared/sound/voices.ts) that
// stays with it, and the murmur of a crowd about the ear. A person speaks as a line it says aloud reaches the client
// (session.speech), as it gestures, as a talk with it opens and ends, as it runs from shots or a hunter, as a blow lands
// on it (EVENT_IMPACT), and now and then to a person standing beside it. Its steps are the survivor's (bodies.ts).
// Another survivor is heard hurt by EVENT_IMPACT and going out cold by EVENT_OUT, in the survivor's voice. The player's
// own lines, and any survivor's, are never voiced.

import { LOOK_AGE, LOOK_BYTES, LOOK_SEX } from "../../../shared/anim/look.ts";
import { AnimState, CUE_DEAD, SPEED_STEP } from "../../../shared/anim/pose.ts";
import { JACKED_OUT, seatMoveOf } from "../../../shared/anim/reactions.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { handleIndex } from "../../../shared/ids.ts";
import { EVENT_BLAST, EVENT_ROCKET, EVENT_SHOT } from "../../../shared/net/protocol.ts";
import { Rng } from "../../../shared/rng.ts";
import { cueKey } from "../../../shared/sound/cues.ts";
import { BARKS, nameSeed, voiceFor, type Bark } from "../../../shared/sound/voices.ts";
import type { RemoteSample } from "../session.ts";
import { barkOfGesture, barkOfLine } from "./barks.ts";
import type { Hear } from "./bodies.ts";
import type { OwnedLoop } from "./sounds.ts";

/** Metres from the ear within which people are followed and heard, and their crowd counted. */
const PEOPLE_REACH = 30;
/** Metres above the feet a voice comes from. */
const HEAD = 1.6;
/** Milliseconds a person waits between barks, an urgent one less; one bank voice waits for anyone to speak in it again. */
const PERSON_GAP_MS = 4000;
const URGENT_GAP_MS = 1200;
const VOICE_GAP_MS = 1200;
/** Barks heard at once at most, an urgent one past them by one, each counted for BARK_MS from its start. */
export const BARK_CAP = 3;
export const BARK_MS = 2500;
const URGENT: ReadonlySet<Bark> = new Set(["hurt", "scream", "help", "flee"]);
/** Metres a second from which a person is running, and how near shots or a hunter make it run from danger. */
const RUN_SPEED = 4;
const SHOT_NEAR = 35;
const SHOT_CLOSE = 12;
const HUNTER_NEAR = 15;
const HUNTER_CLOSE = 8;
/** Milliseconds a shot or blast stays a danger, and a person that ran from one is fleeing. */
const DANGER_MS = 5000;
const FLEE_MS = 6000;
/** A blow weaker than this share of a full one draws no cry. */
const BLOW_LEAST = 0.08;
/** A person standing this near another, slower than CHAT_STILL m/s, chatters now and then, in seconds within these. */
const CHAT_NEAR = 3;
const CHAT_STILL = 0.8;
const CHAT_FIRST: readonly [number, number] = [2, 8];
const CHAT_EVERY: readonly [number, number] = [7, 15];
/** Milliseconds after a talk's person last spoke before its talk's bark follows, so it does not cut itself off. */
const TALK_FOLLOW_MS = 1800;
/** A talk's barks waiting at most. */
const TALK_QUEUE = 3;
/** A talk's person that gave a thumbs up within this many milliseconds of the talk ending thanks the player. */
const PAID_MS = 2500;
/** The crowd's murmur: people from which each layer plays, and the closeness (people at the ear) at its full level. */
export const WALLA_STREET = 6;
export const WALLA_MARKET = 14;
const WALLA_LEAST = 2;
const WALLA_FULL = 8;
const WALLA_NIGHT = 0.7;
export const PANIC_LEAST = 3;
/** The loops' numbers: small, street, market, panic. */
export const PEOPLE_LOOPS = 80_000_000;
export const WALLA_SMALL = 0;
export const WALLA_STREETS = 1;
export const WALLA_MARKETS = 2;
export const WALLA_PANIC = 3;
const WALLA_NAMES = ["small", "street", "market"];

/** What people's sounds read of the session each frame (view.ts). */
export interface PeopleView {
  ownId: number;
  /** The newest line each body said aloud, by entity index (session.speech). */
  speech?: ReadonlyMap<number, { gen: number; text: string; at: number }>;
  /** The talk open with one of Cast's people, its speaker a handle, or null (session.talk). */
  talk?: { speaker: number } | null;
  /** Bodies that went out cold or came round, oldest first (session.outs): heard and emptied here. */
  outs?: { id: number; out: boolean }[];
}

/** A person followed. */
class Person {
  seen = 0;
  voice = "";
  keys: Int32Array = new Int32Array(0);
  x = 0;
  y = 0;
  z = 0;
  emote = 0;
  speechAt = -1;
  speechText = "";
  running = false;
  fleeUntil = -Infinity;
  /** The last bark's start, and when a thumbs up was last seen. */
  lastBark = -Infinity;
  paidAt = -Infinity;
  nextChat = 0;
  jacked = false;
  /** The talk's barks waiting to follow the last without cutting it off, and when the first may start. */
  readonly queued: Bark[] = [];
  queuedAt = 0;
  standing = false;
}

/** The bark keys of each voice, made the first time a person speaks in it. */
const VOICE_KEYS = new Map<string, Int32Array>();
function keysOf(voice: string): Int32Array {
  let k = VOICE_KEYS.get(voice);
  if (!k) VOICE_KEYS.set(voice, (k = Int32Array.from(BARKS, (b) => cueKey(`person/${b}/${voice}`))));
  return k;
}
const BARK_INDEX = new Map(BARKS.map((b, i) => [b, i] as const));
const HURT_OTHER = [cueKey("voice/male/hurt/other"), cueKey("voice/female/hurt/other")];
const OUT_OTHER = [cueKey("voice/male/knocked_out/other"), cueKey("voice/female/knocked_out/other")];
const WALLA = ["day", "night"].map((t) => WALLA_NAMES.map((n) => cueKey(`walla/${n}/${t}`)));
const PANIC = cueKey("walla/panic");
const TEMPER_HUNTS = 2;

/** The voice a body of `remote`'s row `i` speaks in: by its name if it has one, else its id; its look gives sex and age. */
export function voiceOfRow(remote: RemoteSample, i: number): string {
  const name = remote.name[i] ?? "";
  const seed = name !== "" ? nameSeed(name) : remote.id[i]!;
  const look = remote.hasLook[i] === 1;
  const female = look ? remote.look[i * LOOK_BYTES + LOOK_SEX] === 1 : (seed & 1) === 1;
  const age = look ? ((remote.look[i * LOOK_BYTES + LOOK_AGE]! << 24) >> 24) / 127 : 0;
  return voiceFor(seed, female, age);
}

export class PeopleSounds {
  readonly people = new Map<number, Person>();
  /** This frame's crowd: people within reach, the layer playing (-1 for none, WALLA_PANIC for panic) and its level. */
  readonly walla = { people: 0, fleeing: 0, layer: -1, level: 0 };
  private readonly isPerson: Uint8Array;
  private readonly hunts: Uint8Array;
  private readonly owner: number;
  private readonly crowd: number;
  private readonly st = new AnimState();
  private readonly rng = new Rng(29);
  private frame = 0;
  /** When each bark heard lately began, oldest first, for the cap. */
  private readonly started: number[] = [];
  private readonly voiceAt = new Map<string, number>();
  /** Blows on bodies (EVENT_IMPACT) and the shots and blasts told since the last frame, copied as they arrive. */
  private readonly blows: { id: number; strength: number }[] = [];
  private readonly dangers: { x: number; z: number; ms: number }[] = [];
  private readonly fresh: { x: number; z: number }[] = [];
  /** Another survivor's last cry of pain, by id, so a burst of blows is one cry. */
  private readonly cried = new Map<number, number>();
  private readonly mourned = new Set<number>();
  /** The person the player talks with, by entity index, or -1; and the last it talked with, and when that ended. */
  private talkWith = -1;
  private talked = -1;
  private talkedAt = -Infinity;
  private readonly standing: number[] = [];

  /** `ownerOf` gives the resolver's owner number of an id. */
  constructor(reg: Registry, ownerOf: (id: string) => number) {
    this.isPerson = Uint8Array.from(reg.defs, (d) => (d?.type === "species" && d.class === "civilian" ? 1 : 0));
    this.hunts = Uint8Array.from(reg.defs, (d, k) => (d?.type === "species" && d.class === "creature" && reg.temper[k] === TEMPER_HUNTS ? 1 : 0));
    this.owner = ownerOf(reg.defs.find((d) => d?.type === "species" && d.class === "civilian")?.id ?? "core:civilian");
    this.crowd = ownerOf("core:crowd");
  }

  /** Copies the blows on bodies, and where shots and blasts were, before the scene and the hit marks take them. */
  absorb(events: readonly { kind: number; x: number; z: number }[], fired: readonly { x: number; z: number }[], blows: readonly { id: number; strength: number }[]): void {
    for (const e of events) if (e.kind === EVENT_SHOT || e.kind === EVENT_BLAST || e.kind === EVENT_ROCKET) this.fresh.push({ x: e.x, z: e.z });
    for (const f of fired) this.fresh.push({ x: f.x, z: f.z });
    for (const b of blows) this.blows.push({ id: b.id, strength: b.strength });
  }

  /**
   * One frame heard from (ex, ey, ez). `survivor` is the survivor species' owner number and `isSurvivor` tells its
   * kinds. `loop` keeps the crowd's murmur going.
   */
  update(nowMs: number, remote: RemoteSample, ex: number, ey: number, ez: number, view: PeopleView, night: boolean, survivor: number, isSurvivor: (kind: number) => boolean, hear: Hear, loop: OwnedLoop): void {
    const frame = ++this.frame;
    const st = this.st;
    for (const f of this.fresh) this.dangers.push({ x: f.x, z: f.z, ms: nowMs });
    this.fresh.length = 0;
    while (this.dangers.length > 0 && nowMs - this.dangers[0]!.ms > DANGER_MS) this.dangers.shift();
    while (this.started.length > 0 && nowMs - this.started[0]! >= BARK_MS) this.started.shift();
    let count = 0, close = 0, fleeing = 0;
    this.standing.length = 0;
    for (let i = 0; i < remote.count; i++) {
      const kind = remote.kind[i]!;
      if (this.isPerson[kind] !== 1 || (remote.flags[i]! & 8) !== 0 || (remote.cue[i]! & CUE_DEAD) !== 0) continue;
      const id = remote.id[i]!;
      const x = remote.x[i]!, y = remote.y[i]!, z = remote.z[i]!;
      const d = Math.hypot(x - ex, y - ey, z - ez);
      if (d > PEOPLE_REACH) {
        this.people.delete(id);
        continue;
      }
      let p = this.people.get(id);
      const first = !p;
      if (!p) {
        this.people.set(id, (p = new Person()));
        p.voice = voiceOfRow(remote, i);
        p.keys = keysOf(p.voice);
        p.emote = remote.emote[i]!;
      }
      p.seen = frame;
      p.x = x;
      p.y = y;
      p.z = z;
      st.unpack(remote.anim[i]!, remote.cue[i]!);
      const seated = remote.seat[i] !== 0;
      const pace = st.speed * SPEED_STEP;
      if (!seated) {
        count++;
        close += 1 - d / PEOPLE_REACH;
      }
      // A gesture as it begins.
      if (remote.emote[i] !== p.emote) {
        p.emote = remote.emote[i]!;
        this.gesture(p, id, nowMs, hear);
      }
      // A line said aloud, new since the last frame; a person first heard speaks only a line said this second.
      const line = view.speech?.get(id);
      if (line && line.gen === remote.gen[i] && (line.at !== p.speechAt || line.text !== p.speechText)) {
        if (!first || line.at >= remote.tick - 30) this.bark(p, id, barkOfLine(line.text), nowMs, hear);
        p.speechAt = line.at;
        p.speechText = line.text;
      }
      // Pulled from its car.
      const jacked = seatMoveOf(remote.react[i]!) === JACKED_OUT;
      if (jacked && !p.jacked) this.bark(p, id, (id & 1) === 0 ? "annoyed" : "help", nowMs, hear, 1, true);
      p.jacked = jacked;
      // Running from shots or a hunter: a scream when it is close, else a cry to flee.
      const running = !seated && st.grounded && pace >= RUN_SPEED;
      if (running && !p.running && !first) {
        const threat = this.threat(remote, x, z);
        if (threat > 0) {
          p.fleeUntil = nowMs + FLEE_MS;
          this.bark(p, id, threat > 1 ? "scream" : "flee", nowMs, hear);
        }
      }
      p.running = running;
      if (p.fleeUntil > nowMs) fleeing++;
      p.standing = !seated && st.grounded && pace < CHAT_STILL && p.fleeUntil <= nowMs;
      if (p.standing) this.standing.push(id);
      if (p.queued.length > 0 && nowMs >= p.queuedAt && this.say(p, id, p.queued[0]!, nowMs, hear, 1, 1)) {
        p.queued.shift();
        p.queuedAt = nowMs + TALK_FOLLOW_MS;
      }
    }
    this.chatter(nowMs, hear);
    this.talk(view.talk ?? null, nowMs, hear);
    this.struck(remote, view.ownId, nowMs, survivor, isSurvivor, hear);
    this.knocked(remote, view, nowMs, survivor, isSurvivor, hear);
    // Those gone from the view because they died cry out where they were last.
    for (const [id, p] of this.people) {
      if (p.seen === frame) continue;
      if (remote.died.has(id) && !this.mourned.has(id)) {
        this.mourned.add(id);
        this.say(p, id, "scream", nowMs, hear, 0.9, 0.94);
      }
      this.people.delete(id);
    }
    for (const id of this.mourned) if (!remote.died.has(id)) this.mourned.delete(id);
    this.murmur(count, close, fleeing, night, loop);
  }

  /** Whether a bark may start now: under the cap, and its voice not just heard from another. */
  private free(voice: string, urgent: boolean, nowMs: number): boolean {
    return this.started.length < BARK_CAP + (urgent ? 1 : 0) && nowMs - (this.voiceAt.get(voice) ?? -Infinity) >= VOICE_GAP_MS;
  }

  /** `p` barks `bark` if it has waited long enough since its last, and the bank's voices allow. */
  private bark(p: Person, id: number, bark: Bark, nowMs: number, hear: Hear, level = 1, urgent = URGENT.has(bark)): boolean {
    if (nowMs - p.lastBark < (urgent ? URGENT_GAP_MS : PERSON_GAP_MS)) return false;
    return this.say(p, id, bark, nowMs, hear, level, 1, urgent);
  }

  /** `p` says `bark` now, at the cap's leave. */
  private say(p: Person, id: number, bark: Bark, nowMs: number, hear: Hear, level: number, rate: number, urgent = URGENT.has(bark)): boolean {
    if (!this.free(p.voice, urgent, nowMs)) return false;
    this.started.push(nowMs);
    this.voiceAt.set(p.voice, nowMs);
    p.lastBark = nowMs;
    hear(this.owner, p.keys[BARK_INDEX.get(bark)!]!, id, p.x, p.y, p.z, HEAD, level, false, 0, rate);
    return true;
  }

  /** A bark of the talk with the player: it is always said, after the person's last if that is still being said. */
  private follow(p: Person, id: number, bark: Bark, nowMs: number, hear: Hear): void {
    if (p.queued.length === 0 && nowMs - p.lastBark >= TALK_FOLLOW_MS && this.say(p, id, bark, nowMs, hear, 1, 1)) return;
    if (p.queued.length === 0) p.queuedAt = Math.max(nowMs, p.lastBark + TALK_FOLLOW_MS);
    if (p.queued.length < TALK_QUEUE) p.queued.push(bark);
  }

  private gesture(p: Person, id: number, nowMs: number, hear: Hear): void {
    const bark = barkOfGesture(p.emote);
    if (bark === "deal") {
      p.paidAt = nowMs;
      this.follow(p, id, "deal", nowMs, hear);
    } else if (bark && (bark !== "greet" || (id !== this.talkWith && (id !== this.talked || nowMs - this.talkedAt > PAID_MS)))) this.bark(p, id, bark, nowMs, hear);
  }

  /** The talk opens with a greeting and ends with thanks after a trade, else a goodbye. */
  private talk(talk: { speaker: number } | null, nowMs: number, hear: Hear): void {
    const with_ = talk ? handleIndex(talk.speaker) : -1;
    if (with_ === this.talkWith) return;
    const was = this.people.get(this.talkWith);
    if (was && this.talkWith >= 0) this.follow(was, this.talkWith, nowMs - was.paidAt < PAID_MS ? "thanks" : "bye", nowMs, hear);
    // Its wave as the talk ends is a goodbye, not a greeting.
    if (this.talkWith >= 0) {
      this.talked = this.talkWith;
      this.talkedAt = nowMs;
    }
    const now = this.people.get(with_);
    if (now && with_ >= 0) this.follow(now, with_, "greet", nowMs, hear);
    this.talkWith = with_;
  }

  /** People standing beside one another talk now and then, half of it in no tongue at all. */
  private chatter(nowMs: number, hear: Hear): void {
    const s = this.standing;
    for (const a of s) {
      const p = this.people.get(a)!;
      let partner: Person | null = null;
      for (const b of s) {
        const q = this.people.get(b)!;
        if (b !== a && Math.hypot(q.x - p.x, q.z - p.z) < CHAT_NEAR) partner = q;
      }
      if (!partner) {
        p.nextChat = 0;
        continue;
      }
      if (p.nextChat === 0) p.nextChat = nowMs + this.rng.range(CHAT_FIRST[0], CHAT_FIRST[1]) * 1000;
      else if (nowMs >= p.nextChat) {
        // One waits for the other to finish.
        if (nowMs - partner.lastBark >= BARK_MS) this.bark(p, a, this.rng.float() < 0.5 ? "gibberish" : "chatter", nowMs, hear, 0.75);
        p.nextChat = nowMs + this.rng.range(CHAT_EVERY[0], CHAT_EVERY[1]) * 1000;
      }
    }
  }

  /** 2 for a shot or a hunter close to (x, z), 1 for one near, 0 for none. */
  private threat(remote: RemoteSample, x: number, z: number): number {
    let t = 0;
    for (const d of this.dangers) {
      const far = Math.hypot(d.x - x, d.z - z);
      if (far < SHOT_CLOSE) return 2;
      if (far < SHOT_NEAR) t = 1;
    }
    for (let i = 0; i < remote.count; i++) {
      if (this.hunts[remote.kind[i]!] !== 1 || (remote.cue[i]! & CUE_DEAD) !== 0) continue;
      const far = Math.hypot(remote.x[i]! - x, remote.z[i]! - z);
      if (far < HUNTER_CLOSE) return 2;
      if (far < HUNTER_NEAR) t = 1;
    }
    return t;
  }

  /** Blows that landed: a person cries out in its voice, another survivor in the survivor's. */
  private struck(remote: RemoteSample, ownId: number, nowMs: number, survivor: number, isSurvivor: (kind: number) => boolean, hear: Hear): void {
    for (const b of this.blows) {
      if (b.id === ownId || b.strength < BLOW_LEAST) continue;
      const level = 0.6 + 0.4 * Math.min(1, b.strength);
      const p = this.people.get(b.id);
      if (p) {
        this.bark(p, b.id, "hurt", nowMs, hear, level);
        continue;
      }
      const i = rowOf(remote, b.id);
      if (i < 0 || !isSurvivor(remote.kind[i]!) || nowMs - (this.cried.get(b.id) ?? -Infinity) < URGENT_GAP_MS) continue;
      this.cried.set(b.id, nowMs);
      hear(survivor, HURT_OTHER[sexOf(remote, i)]!, b.id, remote.x[i]!, remote.y[i]!, remote.z[i]!, HEAD, level, false);
    }
    this.blows.length = 0;
    if (this.cried.size > 64) for (const [id, ms] of this.cried) if (nowMs - ms > URGENT_GAP_MS) this.cried.delete(id);
  }

  /** Bodies gone out cold: another survivor groans in the survivor's voice, a person cries out lower. */
  private knocked(remote: RemoteSample, view: PeopleView, nowMs: number, survivor: number, isSurvivor: (kind: number) => boolean, hear: Hear): void {
    const outs = view.outs;
    if (!outs) return;
    for (const o of outs) {
      if (!o.out || o.id === view.ownId) continue;
      const p = this.people.get(o.id);
      if (p) {
        this.say(p, o.id, "hurt", nowMs, hear, 0.8, 0.9, true);
        continue;
      }
      const i = rowOf(remote, o.id);
      if (i >= 0 && isSurvivor(remote.kind[i]!)) hear(survivor, OUT_OTHER[sexOf(remote, i)]!, o.id, remote.x[i]!, remote.y[i]!, remote.z[i]!, HEAD, 1, false);
    }
    outs.length = 0;
  }

  /** The crowd's murmur: its layer by how many people are near, its level by how near they are; panic while people flee. */
  private murmur(count: number, close: number, fleeing: number, night: boolean, loop: OwnedLoop): void {
    const w = this.walla;
    const panic = fleeing >= PANIC_LEAST;
    w.people = count;
    w.fleeing = fleeing;
    w.layer = panic ? WALLA_PANIC : count < WALLA_LEAST ? -1 : count < WALLA_STREET ? WALLA_SMALL : count < WALLA_MARKET ? WALLA_STREETS : WALLA_MARKETS;
    w.level = panic ? Math.min(1, fleeing / (2 * PANIC_LEAST)) : w.layer < 0 ? 0 : Math.min(1, Math.sqrt(close / WALLA_FULL)) * (night ? WALLA_NIGHT : 1);
    const keys = WALLA[night ? 1 : 0]!;
    for (let l = WALLA_SMALL; l <= WALLA_MARKETS; l++) loop(PEOPLE_LOOPS + l, this.crowd, keys[l]!, 0, 0, 0, w.level, w.layer === l, true);
    loop(PEOPLE_LOOPS + WALLA_PANIC, this.crowd, PANIC, 0, 0, 0, w.level, panic, true);
  }
}

function rowOf(remote: RemoteSample, id: number): number {
  for (let i = 0; i < remote.count; i++) if (remote.id[i] === id) return i;
  return -1;
}

function sexOf(remote: RemoteSample, i: number): number {
  return remote.hasLook[i] === 1 && remote.look[i * LOOK_BYTES + LOOK_SEX] === 1 ? 1 : 0;
}
