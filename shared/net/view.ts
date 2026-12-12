// A view is the sorted list of entities a client holds after applying one snapshot. A snapshot is encoded against the newest
// view the client has acknowledged, so a lost snapshot costs nothing. Entities absent from a delta are unchanged.
//
// Wire form after the snapshot header:
//   count varint, then per op in ascending id order:
//     id gap varint: this id minus the previous id (first: id + 1), so always >= 1
//     A zero gap prefixes (gap - 1) * 16 + part. Bits 1, 2 and 8 carry team, seat and seat move. Parts 4 to 7 carry one door byte.
//     op 2 bits: 0 update, 1 create, 2 remove, 3 remove because it died
//     create: kind varint, generation 12 bits, x 22, y 20, z 22, yaw 10, flags 4, pose state 32, [cues? 1][31], [emote? 1][29], [stride? 1][8], [reaction? 1][32],
//             then its appearance:
//             kept 1, level varint, [colours? 1][6 x 8], unless kept: its identity, [name? 1][string], [look? 1][look],
//             [hair clock? 1][varint], [wardrobe? 1][wardrobe]; then [gear? 1][6 x 16, [lit? 1][3]],
//             [team? 1][varint], [seat? 1][varint], [young? 1][span 32, grown 32]
//             `kept` says the identity is the baseline's: legal only for an id the baseline has at the same generation.
//             A look is [born? 1] then a seed 32, a population varint, its revision varint and [as drawn? 1], from which the
//             reader makes the look (shared/people/person.ts), or else its 72 x 8: what the reader cannot make is malformed.
//             A body "as drawn" wears what its seed dresses it in, and its wardrobe bit is 0: the reader draws it too.
//             A hair clock is how many HAIR_TICK steps before the snapshot's tick it started, signed, and may start before
//             tick 0 (shared/people/hair.ts).
//             A wardrobe is, per wardrobe slot, [worn? 1] then the item varint and [styled? 1][[edition? 1][varint]
//             [dye? 1][24]]; one with nothing worn, a style with neither, and an edition or dye of 0 are malformed.
//             then [vehicle? 1][its parts], the parts a vehicle's: pose 32, wheel 16, ride 32, doors 32, drive 32, rotor 32, systems 32, attitude 64, water 19
//             (shared/sim/vehicle-body.ts packs each; water is hull, flooding and the radio's station). A seat is the entity, its slot u8 and the entity's generation 12, so
//             nothing is drawn on a recycled one.
//     update: [pos? 1][small? 1][3 x s8 | 22+20+22] [yaw? 1][10] [flags? 1][4]
//             [motion? 1][12 [stride? 1][8]] [look? 1][6] [action? 1][14 [cues? 1][31] [emote? 1][29] [reaction? 1][32]]: the action is sent
//             again with a change of cues, of the emote or of the reaction (shared/anim/reactions.ts: a survivor reeling from a blow)
//             [vehicle? 1][[part? 1][its bits] for each vehicle part]: only the parts that changed. A new part goes
//             last, in VEHICLE_PART_BITS, the SentView columns and vehicleParts, and takes a protocol version.
//
// `lit` says something in hand is on, and its three bits which: 0 the laser (`on`, protocol 13;
// planning/reference/weapons-plan.md, M10), so others draw its dot, else the station a radio in hand is tuned to (`radio`,
// shared/sound/radio.ts). A flashlight's on is not sent: nothing draws it until there are local lights (D436), and drawing
// it will need the attachment's kind on the wire.
//
// An appearance change sends a create unless only the team or seat changed since the baseline.
// A create keeps the baseline's name and look when the identity revision matches. Neither revision is sent. A stranger seen
// from the sky (UNNAMED) goes as anyone's stranger: no name, level 0, no colours, look, hair clock or wardrobe, and the team
// SKY_TEAM; his gear goes as it is. Seen named again he is created again.
// Only a remove is sent whatever it costs. Every other op waits its turn when a snapshot is full.
//
// The baseline is a round trip old, and the client has had newer snapshots since. A body whose op had to wait is in the new
// view as the baseline has it, which is where it stood a round trip ago, or not at all. So a client keeps a second list for
// each snapshot, of what it shows: each body as the newest snapshot to say anything of it left it. The views stay what the
// server holds them to be, and deltas are read against them alone. The server keeps for each client the bodies whose last
// word it has not acknowledged (`Told`), and has more to say of one until it has: an update that changes nothing where a
// body is back as the baseline has it, a remove where the baseline never had it.

import type { ContactBaseline } from "./contact.ts";
import { ANIM_ACTION_BITS, ANIM_ACTION_SHIFT, ANIM_LOOK_BITS, ANIM_LOOK_SHIFT, ANIM_MOTION_BITS, ANIM_MOTION_MASK, CUE_BITS, EMOTE_BITS, REACT_BITS } from "../anim/pose.ts";
import { handleIndex, handleGen } from "../ids.ts";
import { JACK_FREE, REACT_SEAT, packSeatMove, reactFrames, reactKind, reactStart, seatMoveOf, seatOffsetX, seatOffsetZ } from "../anim/reactions.ts";
import { LOOK_BYTES } from "../anim/look.ts";
import { WORLD_MIN_Y } from "../coords.ts";
import { HAIR_TICK } from "../people/hair.ts";
import { GEAR_COUNT, WORN_FIELDS, WORN_LENGTH, type Born } from "../sim/entities.ts";
import { RADIO_BITS } from "../sound/radio.ts";
import type { BitReader, BitWriter } from "./codec.ts";

export const VIEW_RING = 32;
/** The most entities a view can hold. A server shows a client fewer: its own cap, and what the client asks for. */
export const MAX_VIEW = 2048;
/** What a client is shown until it asks for another number. */
export const VIEW_DEFAULT = 512;
/** A view's columns start with room for this many and double as it fills. */
const VIEW_START = 256;
/** Position units per metre on the wire. */
export const POS_UNITS = 256;

const OP_UPDATE = 0;
const OP_CREATE = 1;
const OP_REMOVE = 2;
const OP_DIED = 3;

const ANIM_BITS = ANIM_MOTION_BITS + ANIM_LOOK_BITS + ANIM_ACTION_BITS;
/** A vehicle's parts in a view entry, in their order on the wire: pose, wheel, ride, doors, drive, rotor, systems two quaternion words, and hull/flooding/radio. */
const VEHICLE_PART_BITS = [32, 16, 32, 32, 32, 32, 32, 32, 32, 19] as const;
/** A create's vehicle: every part, each with its bit. */
const VEHICLE_BITS = VEHICLE_PART_BITS.reduce((a, b) => a + b + 1, 0);
const writeParts = new Uint32Array(VEHICLE_PART_BITS.length);
const scratchParts: [number, number, number, number, number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

function vehicleParts(v: SentView, i: number, out: Uint32Array | number[]): void {
  out[0] = v.vehiclePose[i]!;
  out[1] = v.vehicleWheel[i]!;
  out[2] = v.vehicleRide[i]!;
  out[3] = v.vehicleDoors[i]!;
  out[4] = v.vehicleDrive[i]!;
  out[5] = v.vehicleRotor[i]!;
  out[6] = v.vehicleSystems[i]!;
  out[7] = v.vehicleAttitudeA[i]!;
  out[8] = v.vehicleAttitudeB[i]!;
  out[9] = v.vehicleWater[i]!;
}

/** A bit for each vehicle part that differs between the base's entry and the true one, lowest bit the first part. */
function vehicleChange(base: SentView, i: number, cur: SentView, j: number): number {
  let changed = 0;
  if (base.vehiclePose[i] !== cur.vehiclePose[j]) changed |= 1 << 0;
  if (base.vehicleWheel[i] !== cur.vehicleWheel[j]) changed |= 1 << 1;
  if (base.vehicleRide[i] !== cur.vehicleRide[j]) changed |= 1 << 2;
  if (base.vehicleDoors[i] !== cur.vehicleDoors[j]) changed |= 1 << 3;
  if (base.vehicleDrive[i] !== cur.vehicleDrive[j]) changed |= 1 << 4;
  if (base.vehicleRotor[i] !== cur.vehicleRotor[j]) changed |= 1 << 5;
  if (base.vehicleSystems[i] !== cur.vehicleSystems[j]) changed |= 1 << 6;
  if (base.vehicleAttitudeA[i] !== cur.vehicleAttitudeA[j]) changed |= 1 << 7;
  if (base.vehicleAttitudeB[i] !== cur.vehicleAttitudeB[j]) changed |= 1 << 8;
  if (base.vehicleWater[i] !== cur.vehicleWater[j]) changed |= 1 << 9;
  return changed;
}

/** The bits an update's vehicle takes after its own bit, by `vehicleChange`'s mask: 0 when no part changed. */
const VEHICLE_CHANGE_BITS = Uint16Array.from({ length: 1 << VEHICLE_PART_BITS.length }, (_, changed) => {
  let bits = 0;
  for (let p = 0; p < VEHICLE_PART_BITS.length; p++) bits += 1 + ((changed >>> p) & 1) * VEHICLE_PART_BITS[p]!;
  return changed === 0 ? 0 : bits;
});

/** Each part with its bit, the part only where `changed` (`vehicleChange`'s mask) has its bit; every part when it is all ones. */
function writeVehicleParts(w: BitWriter, changed: number, cur: SentView, j: number): void {
  vehicleParts(cur, j, writeParts);
  for (let p = 0; p < VEHICLE_PART_BITS.length; p++) {
    const sent = ((changed >>> p) & 1) === 1;
    w.bool(sent);
    if (sent) w.bits(writeParts[p]!, VEHICLE_PART_BITS[p]!);
  }
}
/** `writeVehicleParts`'s mask for a create, which sends every part. */
const VEHICLE_ALL = (1 << VEHICLE_PART_BITS.length) - 1;

function readVehicleParts(r: BitReader, base: SentView | null, i: number, out: number[]): void {
  if (base) vehicleParts(base, i, out);
  else out.fill(0);
  for (let p = 0; p < VEHICLE_PART_BITS.length; p++) if (r.bool()) out[p] = r.bits(VEHICLE_PART_BITS[p]!) >>> 0;
}
const LOOK_MASK = (1 << ANIM_LOOK_BITS) - 1;
const CREATE_BITS = 1 + 24 + 2 + 24 + 12 + 64 + 10 + 4 + ANIM_BITS + 1 + 1 + 16 + 4 + 48 + 5;
/** In bytes. */
export const MAX_NAME_LENGTH = 72;
/** Added to an entry's identity revision: its create carries none of who it is (the header), and a later one with its own revision is a new create. */
export const UNNAMED = 0x10000;
/** The team every unnamed stranger is sent with: never 0 (wild) nor a team a world makes (server/records.ts newTeam). */
export const SKY_TEAM = 1 << 20;

/** The appearance of every entity, by entity index. `EntityStore` has these columns. */
export interface Looks {
  readonly level: Uint16Array;
  /** Six bytes for each entity. */
  readonly colors: Uint8Array;
  /** Only for the entities that have one. */
  readonly names: ReadonlyMap<number, string>;
  readonly looks: ReadonlyMap<number, Uint8Array>;
  /** What each generated look was made from: such a look is sent as that. */
  readonly born?: ReadonlyMap<number, Born>;
  /** A survivor's hair clock start, a tick (EntityStore.hairs). */
  readonly hairs?: ReadonlyMap<number, number>;
  /** What each body wears in its wardrobe, WORN_LENGTH numbers (EntityStore.wardrobes). */
  readonly wardrobes?: ReadonlyMap<number, Uint32Array>;
  readonly gears: ReadonlyMap<number, Uint16Array>;
  /** The gear's "on" bit: 1 while the laser in hand is switched on. Absent, 0. */
  readonly on?: Uint8Array;
  /** The station the radio in hand is tuned to, 0 for none (EntityStore.radio). Absent, 0. */
  readonly radio?: Uint8Array;
  readonly team: Uint32Array;
  readonly seat: Uint32Array;
  readonly seatSlot?: Uint8Array;
  readonly seatGen?: Uint16Array;
  readonly linkChanges?: Uint16Array;
  readonly span: Uint32Array;
  readonly grown: Uint32Array;
  /** The generation of the last body at each index that died (EntityStore.died), so its remove says so. */
  readonly died?: Uint16Array;
}

/**
 * The body a create's seed form names (writeViewDelta): from its seed, population and revision, its look and what its seed
 * dresses it in (WORN_LENGTH numbers), or null where there is none to make.
 */
export type MakePerson = (seed: number, population: number, revision: number) => { look: Uint8Array; worn: Uint32Array } | null;

/** The bits a look takes after its own bit: its seed form where it was generated, else its bytes. */
function lookBits(v: Looks, id: number): number {
  const born = v.born?.get(id);
  return 1 + (born ? 33 + varintBits(born.population) + varintBits(born.revision) : LOOK_BYTES * 8);
}

/** Whether body `id` wears just what its seed dresses it in, so its wardrobe goes as its seed. */
function asDrawn(v: Looks, id: number): boolean {
  const born = v.born?.get(id), worn = v.wardrobes?.get(id);
  if (!born?.worn) return false;
  for (let k = 0; k < WORN_LENGTH; k++) if ((worn?.[k] ?? 0) !== born.worn[k]) return false;
  return true;
}

/** The bits a wardrobe takes after its own bit. */
function wardrobeBits(worn: Uint32Array): number {
  let bits = 0;
  for (let k = 0; k < WORN_LENGTH; k += WORN_FIELDS) {
    bits++;
    if (worn[k] === 0) continue;
    bits += varintBits(worn[k]!) + 1;
    if (worn[k + 1] !== 0 || worn[k + 2] !== 0) bits += 2 + (worn[k + 1] !== 0 ? varintBits(worn[k + 1]!) : 0) + (worn[k + 2] !== 0 ? 24 : 0);
  }
  return bits;
}

/** An upper bound on the bits a create for entity `id` takes, its identity left out where `kept`. */
function createBits(v: Looks, id: number, kept: boolean): number {
  const name = kept ? "" : (v.names.get(id) ?? "");
  const worn = kept || asDrawn(v, id) ? undefined : v.wardrobes?.get(id);
  // The optional fields: a look, a hair clock, a wardrobe, gear, a team, a seat, an age.
  const look = (v.looks.has(id) && !kept ? lookBits(v, id) : 0) + (!kept && v.hairs?.has(id) ? 40 : 0) + (worn ? wardrobeBits(worn) : 0) + (v.gears.has(id) ? GEAR_COUNT * 16 + 1 + RADIO_BITS : 0) + (v.team[id] !== 0 ? 40 : 0) + (v.seat[id] !== 0 ? 60 : 0) + (v.span[id] !== 0 || v.grown[id] !== 0 ? 64 : 0);
  if (name === "") return CREATE_BITS + look;
  let bytes = 1;
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    bytes += c < 0x80 ? 1 : c < 0x800 ? 2 : 3;
  }
  return CREATE_BITS + look + bytes * 8;
}

/** A longer copy of a column. */
function wider<T extends Uint8Array | Uint16Array | Uint32Array | Int32Array>(a: T, length: number): T {
  const out = new (a.constructor as unknown as new (length: number) => T)(length);
  out.set(a);
  return out;
}

export function quantX(x: number): number {
  return Math.round(x * POS_UNITS);
}

export function quantY(y: number): number {
  return Math.round((y - WORLD_MIN_Y) * POS_UNITS);
}

export function dequantX(q: number): number {
  return q / POS_UNITS;
}

export function dequantY(q: number): number {
  return q / POS_UNITS + WORLD_MIN_Y;
}

/** Finds an entity in a view's sorted ids, or returns -1 when it is absent. */
export function viewIndex(view: { readonly count: number; readonly id: Uint32Array }, id: number): number {
  let lo = 0, hi = view.count - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (view.id[mid] === id) return mid;
    if (view.id[mid]! < id) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/** The fields a delta compares. The server keeps these for each view it sent, and reads appearance from the store when it writes a create. */
export class SentView {
  contacts?: ContactBaseline;
  /** Server tick of this view. 0 marks an unused or invalid view. */
  tick = 0;
  ownStride = 0;
  ownEmote = 0;
  count = 0;
  /** Server-side links for the bodies whose carrier must accompany them through view and byte limits. */
  carriers?: Map<number, number>;

  attach(id: number, carrier: number): void {
    (this.carriers ??= new Map()).set(id, carrier);
  }
  /** Entries the columns have room for. */
  protected cap = VIEW_START;
  /** Entity slot index. Unique among live entities, ascending. */
  id = new Uint32Array(VIEW_START);
  gen = new Uint16Array(VIEW_START);
  kind = new Uint16Array(VIEW_START);
  qx = new Int32Array(VIEW_START);
  qy = new Int32Array(VIEW_START);
  qz = new Int32Array(VIEW_START);
  /** 10-bit yaw. */
  yaw = new Uint16Array(VIEW_START);
  flags = new Uint8Array(VIEW_START);
  /** Packed as `AnimState.pack` and `AnimState.packCue` do. */
  anim = new Uint32Array(VIEW_START);
  cue = new Uint32Array(VIEW_START);
  /** A survivor's emote, as `AnimState.packEmote` packs it; 0 for none. */
  emote = new Uint32Array(VIEW_START);
  /** A survivor's reaction to a blow, as shared/anim/reactions.ts packs it; 0 for none. */
  react = new Uint32Array(VIEW_START);
  /** Survivor stride clock offset in 256ths of a turn. */
  stride = new Uint8Array(VIEW_START);
  vehiclePose = new Uint32Array(VIEW_START);
  vehicleWheel = new Uint16Array(VIEW_START);
  vehicleRide = new Uint32Array(VIEW_START);
  vehicleDoors = new Uint32Array(VIEW_START);
  vehicleDrive = new Uint32Array(VIEW_START);
  vehicleRotor = new Uint32Array(VIEW_START);
  vehicleSystems = new Uint32Array(VIEW_START);
  vehicleAttitudeA = new Uint32Array(VIEW_START);
  vehicleAttitudeB = new Uint32Array(VIEW_START);
  vehicleWater = new Uint32Array(VIEW_START);
  /**
   * Server side, the appearance revisions (EntityStore.rev and identityRev). A change makes the next delta send a create. Not
   * sent. An identity revision with UNNAMED added is sent as anyone's stranger.
   */
  rev = new Uint16Array(VIEW_START);
  identityRev = new Uint32Array(VIEW_START);
  /** Not sent. 1 for an entity whose changes go before the others when a snapshot cannot carry them all: a player, or a mount one drives. */
  urgent = new Uint8Array(VIEW_START);

  push(id: number, gen: number, kind: number, qx: number, qy: number, qz: number, yaw: number, flags: number, anim: number, rev = 0, cue = 0, vehiclePose = 0, vehicleWheel = 0, vehicleRide = 0, vehicleDoors = 0, vehicleDrive = 0, vehicleRotor = 0, vehicleSystems = 0, vehicleAttitudeA = 0, vehicleAttitudeB = 0, vehicleWater = 0, emote = 0, react = 0, stride = 0, identityRev = 0): boolean {
    const n = this.count;
    if (!n) this.carriers?.clear();
    if (n === this.cap && !this.grow()) return false;
    this.id[n] = id;
    this.gen[n] = gen;
    this.kind[n] = kind;
    this.qx[n] = qx;
    this.qy[n] = qy;
    this.qz[n] = qz;
    this.yaw[n] = yaw;
    this.flags[n] = flags;
    this.anim[n] = anim;
    this.cue[n] = cue;
    this.emote[n] = emote;
    this.react[n] = react;
    this.stride[n] = stride;
    this.vehiclePose[n] = vehiclePose;
    this.vehicleWheel[n] = vehicleWheel;
    this.vehicleRide[n] = vehicleRide;
    this.vehicleDoors[n] = vehicleDoors;
    this.vehicleDrive[n] = vehicleDrive;
    this.vehicleRotor[n] = vehicleRotor;
    this.vehicleSystems[n] = vehicleSystems;
    this.vehicleAttitudeA[n] = vehicleAttitudeA;
    this.vehicleAttitudeB[n] = vehicleAttitudeB;
    this.vehicleWater[n] = vehicleWater;
    this.rev[n] = rev;
    this.identityRev[n] = identityRev;
    this.count = n + 1;
    return true;
  }

  copyFrom(o: SentView, i: number): boolean {
    const added = this.push(o.id[i]!, o.gen[i]!, o.kind[i]!, o.qx[i]!, o.qy[i]!, o.qz[i]!, o.yaw[i]!, o.flags[i]!, o.anim[i]!, o.rev[i]!, o.cue[i]!, o.vehiclePose[i]!, o.vehicleWheel[i]!, o.vehicleRide[i]!, o.vehicleDoors[i]!, o.vehicleDrive[i]!, o.vehicleRotor[i]!, o.vehicleSystems[i]!, o.vehicleAttitudeA[i]!, o.vehicleAttitudeB[i]!, o.vehicleWater[i]!, o.emote[i]!, o.react[i]!, o.stride[i]!, o.identityRev[i]!);
    const parent = o.carriers?.get(o.id[i]!);
    if (added && parent !== undefined) this.attach(o.id[i]!, parent);
    return added;
  }

  /** Doubles the columns. False when they are at MAX_VIEW. */
  protected grow(): boolean {
    if (this.cap >= MAX_VIEW) return false;
    const cap = (this.cap *= 2);
    this.id = wider(this.id, cap);
    this.gen = wider(this.gen, cap);
    this.kind = wider(this.kind, cap);
    this.qx = wider(this.qx, cap);
    this.qy = wider(this.qy, cap);
    this.qz = wider(this.qz, cap);
    this.yaw = wider(this.yaw, cap);
    this.flags = wider(this.flags, cap);
    this.anim = wider(this.anim, cap);
    this.cue = wider(this.cue, cap);
    this.emote = wider(this.emote, cap);
    this.react = wider(this.react, cap);
    this.stride = wider(this.stride, cap);
    this.vehiclePose = wider(this.vehiclePose, cap);
    this.vehicleWheel = wider(this.vehicleWheel, cap);
    this.vehicleRide = wider(this.vehicleRide, cap);
    this.vehicleDoors = wider(this.vehicleDoors, cap);
    this.vehicleDrive = wider(this.vehicleDrive, cap);
    this.vehicleRotor = wider(this.vehicleRotor, cap);
    this.vehicleSystems = wider(this.vehicleSystems, cap);
    this.vehicleAttitudeA = wider(this.vehicleAttitudeA, cap);
    this.vehicleAttitudeB = wider(this.vehicleAttitudeB, cap);
    this.vehicleWater = wider(this.vehicleWater, cap);
    this.rev = wider(this.rev, cap);
    this.identityRev = wider(this.identityRev, cap);
    this.urgent = wider(this.urgent, cap);
    return true;
  }
}

/** A view as a client holds it: each entity with its appearance. */
export class EntityView extends SentView {
  level = new Uint16Array(VIEW_START);
  colors = new Uint8Array(VIEW_START * 6);
  readonly name: string[] = new Array<string>(VIEW_START).fill("");
  /** A survivor's look (LOOK_BYTES), shared by reference and never changed in place. */
  readonly look: (Uint8Array | null)[] = new Array<Uint8Array | null>(VIEW_START).fill(null);
  /** GEAR_COUNT content indices, shared by reference. */
  readonly gear: (Uint16Array | null)[] = new Array<Uint16Array | null>(VIEW_START).fill(null);
  /** The hair clock's start tick, -1 for none (shared/people/hair.ts). */
  hairFrom = new Float64Array(VIEW_START).fill(-1);
  /** WORN_LENGTH numbers (EntityStore.wardrobes), shared by reference, or null for nothing worn. */
  readonly wardrobe: (Uint32Array | null)[] = new Array<Uint32Array | null>(VIEW_START).fill(null);
  /** 1 while the laser in hand is on (EntityStore.on). */
  on = new Uint8Array(VIEW_START);
  /** The station the radio in hand is tuned to, 0 for none (EntityStore.radio). */
  radio = new Uint8Array(VIEW_START);
  /** As in `EntityStore`, each 0 for none. */
  team = new Uint32Array(VIEW_START);
  seat = new Uint32Array(VIEW_START);
  seatSlot = new Uint8Array(VIEW_START);
  seatGen = new Uint16Array(VIEW_START);
  span = new Uint32Array(VIEW_START);
  grown = new Uint32Array(VIEW_START);

  protected override grow(): boolean {
    if (!super.grow()) return false;
    const cap = this.cap;
    this.level = wider(this.level, cap);
    this.colors = wider(this.colors, cap * 6);
    while (this.name.length < cap) {
      this.name.push("");
      this.look.push(null);
      this.gear.push(null);
      this.wardrobe.push(null);
    }
    const hairFrom = new Float64Array(cap).fill(-1);
    hairFrom.set(this.hairFrom);
    this.hairFrom = hairFrom;
    this.on = wider(this.on, cap);
    this.radio = wider(this.radio, cap);
    this.team = wider(this.team, cap);
    this.seat = wider(this.seat, cap);
    this.seatSlot = wider(this.seatSlot, cap);
    this.seatGen = wider(this.seatGen, cap);
    this.span = wider(this.span, cap);
    this.grown = wider(this.grown, cap);
    return true;
  }

  /** For the entry just pushed. Call it after `appear`, which zeroes these fields. */
  belong(team: number, seat: number, span: number, grown: number, seatSlot = 0, seatGen = 0): void {
    const n = this.count - 1;
    this.team[n] = team;
    this.seat[n] = seat;
    this.seatSlot[n] = seatSlot;
    this.seatGen[n] = seatGen;
    this.span[n] = span;
    this.grown[n] = grown;
  }

  /** For the entry just pushed: its hair clock and wardrobe. Call it after `appear`, which clears them. */
  dress(hairFrom: number, wardrobe: Uint32Array | null): void {
    const n = this.count - 1;
    this.hairFrom[n] = hairFrom;
    this.wardrobe[n] = wardrobe;
  }

  /** For the entry just pushed. Reads six bytes of `colors` from `at`. */
  appear(rev: number, level: number, colors: Uint8Array, at: number, name: string, look: Uint8Array | null, gear: Uint16Array | null, on = 0, radio = 0): void {
    const n = this.count - 1;
    this.rev[n] = rev;
    this.level[n] = level;
    for (let k = 0; k < 6; k++) this.colors[n * 6 + k] = colors[at + k]!;
    this.name[n] = name;
    this.look[n] = look;
    this.gear[n] = gear;
    this.on[n] = gear ? on : 0;
    this.radio[n] = gear ? radio : 0;
    this.team[n] = this.seat[n] = this.seatSlot[n] = this.seatGen[n] = this.span[n] = this.grown[n] = 0;
    this.hairFrom[n] = -1;
    this.wardrobe[n] = null;
  }

  override copyFrom(o: EntityView, i: number): boolean {
    if (!super.copyFrom(o, i)) return false;
    this.appear(o.rev[i]!, o.level[i]!, o.colors, i * 6, o.name[i]!, o.look[i]!, o.gear[i]!, o.on[i]!, o.radio[i]!);
    this.belong(o.team[i]!, o.seat[i]!, o.span[i]!, o.grown[i]!, o.seatSlot[i]!, o.seatGen[i]!);
    this.dress(o.hairFrom[i]!, o.wardrobe[i]!);
    return true;
  }
}

/**
 * Server side, for one client: the bodies it may show otherwise than its baselines say, each as it was last told of. A body
 * is listed from the snapshot that says something of it until the client acknowledges one that settles what it shows.
 */
export class Told {
  /** The tick of the snapshot the list was last brought up to, and of the last of those that was sent. */
  tick = 0;
  sent = 0;
  /** A bit for each of the 32 ticks up to `tick`, the lowest for `tick`: set where a snapshot was written. */
  wrote = 0;
  count = 0;
  /** The slots of the bodies listed, by ascending id. A body keeps its slot while it is listed, so most ticks change a slot in place. */
  order = new Uint16Array(VIEW_START);
  private making = new Uint16Array(VIEW_START);
  private made = 0;
  private cap = VIEW_START;
  private used = 0;
  private free = new Uint16Array(VIEW_START);
  private freed = 0;
  // By slot.
  id = new Uint32Array(VIEW_START);
  /**
   * The tick the body was last told of, or left as it was by a baseline that was sure. That tick's view has it as it was
   * told, at index `ix`, for as long as the ring keeps the view. For a body taken away, the first tick the client was told so.
   */
  at = new Uint32Array(VIEW_START);
  ix = new Uint16Array(VIEW_START);
  /** A bit for each of the 32 ticks up to `at`, the lowest for `at`: set where a client that has that tick's snapshot is sure to show the body like this. */
  sure = new Uint32Array(VIEW_START);
  /** 1 for a body the client was told to take away, and `died` 1 where it was told that body died. */
  gone = new Uint8Array(VIEW_START);
  died = new Uint8Array(VIEW_START);

  /** A slot for a body not listed, or -1 when the list is full: twice a view. */
  take(): number {
    if (this.freed > 0) return this.free[--this.freed]!;
    if (this.used === this.cap) {
      if (this.cap >= MAX_VIEW * 2) return -1;
      const cap = (this.cap *= 2);
      this.order = wider(this.order, cap);
      this.making = wider(this.making, cap);
      this.free = wider(this.free, cap);
      this.id = wider(this.id, cap);
      this.at = wider(this.at, cap);
      this.ix = wider(this.ix, cap);
      this.sure = wider(this.sure, cap);
      this.gone = wider(this.gone, cap);
      this.died = wider(this.died, cap);
    }
    return this.used++;
  }

  /** Slot `s` is no longer listed. */
  drop(s: number): void {
    this.free[this.freed++] = s;
  }

  /** Slot `s` is on the list being made. Slots are put on it by ascending id. */
  list(s: number): void {
    this.making[this.made++] = s;
  }

  /** The list being made becomes the list, as of `tick`. */
  turn(tick: number): void {
    const order = this.making;
    this.making = this.order;
    this.order = order;
    this.count = this.made;
    this.made = 0;
    const step = tick - this.tick;
    this.wrote = (step < 32 ? (this.wrote << step) | 1 : 1) >>> 0;
    this.tick = tick;
  }

  /** `sure` of slot `s` as it counts from `tick`. */
  private sureFrom(s: number, tick: number): number {
    const past = tick - this.at[s]!;
    return past < 32 ? (this.sure[s]! << past) >>> 0 : 0;
  }

  /** Whether a client with the snapshot of tick `acked` is sure to show the body in slot `s` as it was last told of. */
  sureAt(s: number, acked: number): boolean {
    const past = this.at[s]! - acked;
    return this.gone[s] === 0 && past >= 0 && past < 32 && ((this.sure[s]! >>> past) & 1) === 1;
  }

  /**
   * The body in slot `s` is left as its baseline of tick `acked` has it, which was sure, and is entry `ix` of this tick's
   * view. Sure at every snapshot from that baseline on, every baseline the client can still name has it so: it leaves the list.
   */
  hold(s: number, tick: number, acked: number, ix: number): void {
    const all = 0xffffffff >>> (31 - Math.min(31, this.tick - acked));
    if (((this.sureFrom(s, this.tick) | ~this.wrote) & all) >>> 0 === all) {
      this.drop(s);
      return;
    }
    this.sure[s] = this.sureFrom(s, tick) | 1;
    this.at[s] = tick;
    this.ix[s] = ix;
    this.list(s);
  }

  /**
   * The op of the body in slot `s` waits, and the client goes on showing what it was last told. A body it was told to take
   * away, back in view and not yet sent again, is still to be taken away from the next tick on.
   */
  wait(s: number, tick: number): void {
    if (this.gone[s] === 1) this.at[s] = tick + 1;
    this.list(s);
  }

  /**
   * The client is told to take body `id` away, and whether it `died`. `s` is its slot, or -1. It is told again each
   * snapshot until it acknowledges one that said so.
   */
  remove(s: number, id: number, tick: number, died: boolean): void {
    if (s < 0) {
      s = this.take();
      if (s < 0) return;
      this.gone[s] = 0;
    }
    if (this.gone[s] === 0) this.at[s] = tick;
    this.id[s] = id;
    this.gone[s] = 1;
    this.died[s] = died ? 1 : 0;
    this.list(s);
  }

  /**
   * The client is told of body `id`, which is entry `ix` of this tick's view. `s` is its slot, or -1. Told `again` what it
   * was last told, it is as sure as it was at the ticks before.
   */
  say(s: number, id: number, tick: number, ix: number, again: boolean): void {
    if (s < 0) {
      s = this.take();
      if (s < 0) return;
    }
    if (again) this.sure[s] = this.sureFrom(s, tick) | 1;
    else {
      this.id[s] = id;
      this.sure[s] = 1;
      this.gone[s] = 0;
    }
    this.at[s] = tick;
    this.ix[s] = ix;
    this.list(s);
  }

  clear(): void {
    this.tick = this.sent = this.wrote = this.count = this.made = this.used = this.freed = 0;
  }
}

export class ViewRing<V extends SentView> {
  private readonly views: V[] = [];
  /** Server side: what the client was last told. */
  told: Told | null = null;

  constructor(make: () => V) {
    for (let i = 0; i < VIEW_RING; i++) this.views.push(make());
  }

  find(tick: number): V | null {
    const v = this.views[tick % VIEW_RING]!;
    return tick !== 0 && v.tick === tick ? v : null;
  }

  /** Returns the slot for `tick`, emptied. */
  alloc(tick: number): V {
    const v = this.views[tick % VIEW_RING]!;
    v.tick = tick;
    v.count = 0;
    return v;
  }

  at(i: number): V {
    return this.views[i]!;
  }

  clear(): void {
    for (const v of this.views) {
      v.tick = 0;
      v.count = 0;
    }
    this.told?.clear();
  }
}

const scratchColors = new Uint8Array(6);

// Encoder scratch, one entry per merged entity: those of the baseline, of the true state and of what the client was told.
const MAX_OPS = MAX_VIEW * 4;
const opKind = new Uint8Array(MAX_OPS);
const opBase = new Int16Array(MAX_OPS);
const opCur = new Int16Array(MAX_OPS);
/** Where the entity is in what the client was told, or -1. */
const opTold = new Int16Array(MAX_OPS);
const opId = new Uint32Array(MAX_OPS);
/** 1 for a remove of a body that died. */
const opDied = new Uint8Array(MAX_OPS);
/** 1 for a replace that keeps the baseline's name and look. */
const opKept = new Uint8Array(MAX_OPS);
/** Positions in the op list of the ops that may be deferred: those of urgent entities, and the rest. */
const urgIndex = new Int16Array(MAX_VIEW * 2);
const optIndex = new Int16Array(MAX_VIEW * 2);
/** Bits each deferrable op takes. Exact for an update but for its id gap, an upper bound for a create, new or again. */
const opBits = new Uint16Array(MAX_OPS);
/** An update's vehicle parts that changed, as `vehicleChange` found them while it was sized. */
const opVehicle = new Uint16Array(MAX_OPS);
const opPart = new Uint8Array(MAX_OPS);

/** The team and seat fields changed since this baseline, or zero when it needs the full appearance. */
function linkFields(history: number, revisions: number): number {
  if (revisions > 8) return 0;
  let fields = 0;
  for (let step = 0; step < revisions; step++, history >>>= 2) {
    const field = history & 3;
    if (!field) return 0;
    fields |= field;
  }
  return fields;
}
let admitted = 0;
/** The last snapshot's ops that were due, and of them those deferred for want of bytes: the server's late share. */
export const deferred = { due: 0, late: 0 };
const K_KEEP = 0;
const K_UPDATE = 1;
const K_CREATE = 2;
const K_REMOVE = 3;
const K_REPLACE = 4;
const K_STALE = 5;
const K_SKIP = 6;
/** Unchanged from the baseline, and listed in what the client was told. */
const K_HOLD = 7;
/** In the baseline, left out of the view by a cap and marked `spare`: kept as the client has it while there is room. */
const K_SPARE = 8;
const NONE = 0xffffffff;

function varintBits(v: number): number {
  return v < 0x80 ? 8 : v < 0x4000 ? 16 : v < 0x200000 ? 24 : v < 0x10000000 ? 32 : 40;
}

/**
 * Lets through a window of the `count` ops in `list` that fits `budgetBits`, starting at `rotate`, and defers the rest.
 * Sets `admitted` and returns where the next window starts, so no entity starves. The first op always goes, or one larger
 * than the budget would hold the window where it is for good.
 */
function admit(list: Int16Array, count: number, rotate: number, budgetBits: number): number {
  const start = rotate % count;
  let allowed = 0;
  let bits = 0;
  for (; allowed < count; allowed++) {
    const cost = opBits[list[(start + allowed) % count]!]!;
    if (bits + cost > budgetBits && allowed > 0) break;
    bits += cost;
  }
  for (let t = allowed; t < count; t++) {
    const k = list[(start + t) % count]!;
    opKind[k] = opKind[k] === K_CREATE ? K_SKIP : K_STALE;
  }
  admitted = allowed;
  deferred.late += count - allowed;
  return (start + allowed) % count;
}

/** Whether the client was last told of the body in slot `s` as entry `j` of `v` has it. False where the view that would say is gone. */
function same(ring: ViewRing<SentView>, told: Told, s: number, v: SentView, j: number): boolean {
  const was = ring.find(told.at[s]!);
  if (!was) return false;
  const i = told.ix[s]!;
  return was.qx[i] === v.qx[j] && was.qz[i] === v.qz[j] && was.qy[i] === v.qy[j] && was.yaw[i] === v.yaw[j] && was.anim[i] === v.anim[j] && was.cue[i] === v.cue[j] && was.emote[i] === v.emote[j] && was.react[i] === v.react[j] && was.stride[i] === v.stride[j] && vehicleChange(was, i, v, j) === 0 && was.flags[i] === v.flags[j] && was.gen[i] === v.gen[j] && was.rev[i] === v.rev[j] && was.identityRev[i] === v.identityRev[j];
}

/**
 * With no baseline nothing is settled, so the list must name every body the client shows: those on it, and the rest of the
 * view the newest snapshot sent left the client. After a second with no snapshot sent that view is gone, and both sides
 * start from nothing.
 */
function everything(ring: ViewRing<SentView>, told: Told, tick: number): void {
  const view = told.sent !== 0 && tick - told.sent < VIEW_RING ? ring.find(told.sent) : null;
  if (!view) {
    told.clear();
    return;
  }
  const order = told.order;
  const nt = told.count;
  let h = 0;
  for (let i = 0; i < view.count; i++) {
    const id = view.id[i]!;
    for (; h < nt && told.id[order[h]!]! < id; h++) told.list(order[h]!);
    if (h < nt && told.id[order[h]!] === id) continue;
    const s = told.take();
    if (s < 0) continue;
    // Settled when that snapshot was sent, so a client with it or any before it shows the body so.
    told.id[s] = id;
    told.at[s] = told.sent;
    told.ix[s] = i;
    told.sure[s] = 0xffffffff;
    told.gone[s] = 0;
    told.list(s);
  }
  for (; h < nt; h++) told.list(order[h]!);
  told.turn(told.tick);
}

/** Rows chosen for one viewer in ascending entity-id order. A negative row is the bitwise complement of an index in extra. */
export interface ViewSelection {
  readonly order: Int16Array;
  readonly extra: SentView;
  count: number;
}

/**
 * Encodes the shared view (the true state, sorted by id) against `base` (the view the client has, or null) and fills `next` with the
 * view the client will hold after applying it. `budgetBits` bounds the deferrable ops, which are all but the removes. A
 * deferred op is left out, and `next` records the stale state the client is left with, so later deltas stay correct.
 * Urgent entities are deferred last. `rotate` holds where deferral started last time. Pass back what this returns, and 0
 * the first time. `looks` gives the appearance a create carries.
 *
 * Clients around one place share one view, and each is sent its own part of it. The entry with id `skip` is left out, and
 * so is every entry whose `rank` is `limit` or more. A selection already has the entries this viewer may see.
 *
 * `ring` is the client's ring, which `next` was allocated from. With it the client is taken to show each body as it was
 * last told of, and is told again of any it may show otherwise until it acknowledges a snapshot that settles it. The
 * snapshot counts as sent unless `w` has overflowed by the time this returns. One that is not sent is as one lost on the way.
 *
 * `spare` says of a body in the baseline and not in what is sent whether a cap left it out. Such a body is left as the
 * client has it, as a deferred update is, while the view has room under `limit`, so that a cap's choice moving does not
 * take many away at once while the creates in their place wait on the budget.
 */
export function writeViewDelta(w: BitWriter, base: SentView | null, shared: SentView, next: SentView, budgetBits: number, rotate: number, looks: Looks, skip = -1, rank: Uint16Array | null = null, limit = MAX_VIEW, ring: ViewRing<SentView> | null = null, spare: ((id: number, gen: number) => boolean) | null = null, selection: ViewSelection | null = null): number {
  const nb = base ? base.count : 0;
  const nc = selection ? selection.count : shared.count;
  const tick = next.tick;
  const acked = base ? base.tick : 0;
  const told = ring ? (ring.told ??= new Told()) : null;
  if (told && !base) everything(ring!, told, tick);
  const nt = told ? told.count : 0;
  const order = told ? told.order : null;
  let i = 0;
  let cursor = 0;
  let h = 0;
  let n = 0;
  let optional = 0;
  let optionalBits = 0;
  let urgent = 0;
  let urgentBits = 0;
  let written = 0;
  let spares = 0;
  /** One more than the id of the last op, for the size of the next op's id gap. A deferred op between two makes the real gap larger. */
  let last = 0;
  let tid = nt > 0 ? told!.id[order![0]!]! : NONE;
  while (i < nb || cursor < nc || h < nt) {
    const row = selection && cursor < nc ? selection.order[cursor]! : cursor;
    const cur = row < 0 ? selection!.extra : shared;
    const j = row < 0 ? ~row : row;
    if (cursor < nc && (cur.id[j] === skip || (rank !== null && rank[j]! >= limit))) {
      cursor++;
      continue;
    }
    const bid = i < nb ? base!.id[i]! : NONE;
    const cid = cursor < nc ? cur.id[j]! : NONE;
    // The body's slot in what the client was told, or -1.
    let th = -1;
    if (tid <= bid && tid <= cid) {
      th = order![h++]!;
      const id = tid;
      tid = h < nt ? told!.id[order![h]!]! : NONE;
      // Told to take it away, and a snapshot that said so is acknowledged.
      const settled = told!.gone[th] === 1 && acked >= told!.at[th]!;
      if (settled) told!.drop(th);
      if (id < bid && id < cid) {
        opId[n] = id;
        // Out of view and not in the baseline, so no delta would mention it. The client may show it still. In a snapshot
        // with a thousand removes already it stays listed for the next, so that a reader never meets more ops than it allows.
        if (!settled) {
          if (written < MAX_VIEW / 2) {
            opKind[n] = K_REMOVE;
            opDied[n] = told!.died[th]!;
            written++;
            last = id + 1;
          } else opKind[n] = K_SKIP;
          opTold[n] = th;
          n++;
        }
        continue;
      }
      if (settled) th = -1;
    }
    let bits = 0;
    if (bid < cid) {
      opKind[n] = K_REMOVE;
      // It died if the body that died last at its index is the one the client has.
      opDied[n] = looks.died !== undefined && looks.died[bid] === base!.gen[i] ? 1 : 0;
      opBase[n] = i++;
      opId[n] = bid;
      if (spare !== null && opDied[n] === 0 && (th < 0 || told!.gone[th] === 0) && spare(bid, base!.gen[i - 1]!)) {
        opKind[n] = K_SPARE;
        spares++;
      } else {
        written++;
        last = bid + 1;
      }
    } else if (cid < bid) {
      opKind[n] = K_CREATE;
      opKept[n] = 0;
      opCur[n] = row;
      opId[n] = cid;
      bits = createBits(looks, cid, cur.identityRev[j]! >= UNNAMED) + 1 + (cur.stride[j] ? 8 : 0) + (cur.cue[j] !== 0 ? CUE_BITS : 0) + 1 + (cur.emote[j] !== 0 ? EMOTE_BITS : 0) + 1 + (cur.react[j] !== 0 ? REACT_BITS : 0) + (cur.vehiclePose[j] !== 0 ? VEHICLE_BITS : 0);
      last = cid + 1;
    } else {
      opBase[n] = i;
      opCur[n] = row;
      opId[n] = cid;
      opTold[n] = th;
      const fresh = base!.gen[i] !== cur.gen[j] || base!.identityRev[i] !== cur.identityRev[j];
      const revised = cur.rev[j] !== base!.rev[i];
      const links = revised && !fresh ? linkFields(looks.linkChanges?.[cid] ?? 0, (cur.rev[j]! - base!.rev[i]!) & 0xffff) : 0;
      if (fresh || (revised && !links)) {
        // Deferred, it leaves the client the entry it has.
        opKind[n] = K_REPLACE;
        const kept = base!.gen[i] === cur.gen[j] && base!.identityRev[i] === cur.identityRev[j];
        opKept[n] = kept ? 1 : 0;
        bits = createBits(looks, cid, kept || cur.identityRev[j]! >= UNNAMED) + 1 + (cur.stride[j] ? 8 : 0) + (cur.cue[j] !== 0 ? CUE_BITS : 0) + 1 + (cur.emote[j] !== 0 ? EMOTE_BITS : 0) + 1 + (cur.react[j] !== 0 ? REACT_BITS : 0) + (cur.vehiclePose[j] !== 0 ? VEHICLE_BITS : 0);
        last = cid + 1;
      } else {
        const dx = cur.qx[j]! - base!.qx[i]!;
        const dy = cur.qy[j]! - base!.qy[i]!;
        const dz = cur.qz[j]! - base!.qz[i]!;
        const moved = dx !== 0 || dy !== 0 || dz !== 0;
        const changed = cur.anim[j]! ^ base!.anim[i]!;
        const emoted = cur.emote[j] !== base!.emote[i];
        const strideChanged = cur.stride[j] !== base!.stride[i];
        const word = cur.react[j]!, previous = base!.react[i]!;
        const seatWord = word !== previous && (seatMoveOf(word) !== 0 || (word === 0 && seatMoveOf(previous) !== 0));
        const reacted = word !== previous && !seatWord;
        const cued = cur.cue[j] !== base!.cue[i] || emoted || reacted;
        const vehicleChanged = vehicleChange(base!, i, cur, j);
        const vehicleBits = VEHICLE_CHANGE_BITS[vehicleChanged]!;
        const bodyStill = !moved && changed === 0 && !strideChanged && !cued && base!.yaw[i] === cur.yaw[j] && base!.flags[i] === cur.flags[j];
        if (bodyStill && vehicleBits === 0 && !links && !seatWord) {
          if (th < 0) {
            opKind[n] = K_KEEP;
            i++;
            cursor++;
            n++;
            continue;
          }
          // Sure at the baseline, and no different since. Last told of in the baseline itself, it is as the baseline has it.
          if (told!.sureAt(th, acked) && (told!.at[th] === acked || same(ring!, told!, th, cur, j))) {
            opKind[n] = K_HOLD;
            i++;
            cursor++;
            n++;
            continue;
          }
          // As the baseline has it, but the client may show what it was told since. An update with no parts says so.
        }
        opKind[n] = K_UPDATE;
        opVehicle[n] = vehicleChanged;
        opPart[n] = links | (seatWord ? 8 : 0);
        // The id gap, the op, and one bit for each of the seven parts that may follow.
        bits = varintBits(cid + 1 - last) + 2 + 7 + vehicleBits;
        if (moved) bits += dx >= -128 && dx <= 127 && dy >= -128 && dy <= 127 && dz >= -128 && dz <= 127 ? 25 : 65;
        if (base!.yaw[i] !== cur.yaw[j]) bits += 10;
        if (base!.flags[i] !== cur.flags[j]) bits += 4;
        if ((changed & ANIM_MOTION_MASK) !== 0 || strideChanged) bits += ANIM_MOTION_BITS + 1 + (strideChanged ? 8 : 0);
        if (((changed >>> ANIM_LOOK_SHIFT) & LOOK_MASK) !== 0) bits += ANIM_LOOK_BITS;
        if (changed >>> ANIM_ACTION_SHIFT !== 0 || cued) bits += ANIM_ACTION_BITS + 3 + (cur.cue[j] !== base!.cue[i] ? CUE_BITS : 0) + (emoted ? EMOTE_BITS : 0) + (reacted ? REACT_BITS : 0);
        if (opPart[n]) {
          bits += 8 + varintBits((cid - last) * 16 + opPart[n]!) - varintBits(cid + 1 - last);
          if (seatWord) {
            bits += 3;
            if (word) bits += 1 + (((tick - reactStart(word)) & 255) < 4 ? 2 : 8) + 6 + 1 + (seatOffsetX(word) || seatOffsetZ(word) ? 12 : 0);
          }
          if (links & 1) bits += varintBits(cur.identityRev[j]! >= UNNAMED && looks.team[cid] !== 0 ? SKY_TEAM : looks.team[cid]!);
          if (links & 2) bits += varintBits(looks.seat[cid]!) + (looks.seat[cid] ? 20 : 0);
        } else if (bodyStill && base!.vehiclePose[i] && vehicleChanged === 1 << 3) {
          const diff = (base!.vehicleDoors[i]! ^ cur.vehicleDoors[j]!) >>> 0;
          const door = (31 - Math.clz32(diff)) >>> 3;
          if ((diff & ~(255 << (door * 8))) === 0) {
            opPart[n] = 4 + door;
            bits = 16 + varintBits((cid - last) * 16 + 4 + door);
          }
        }
        last = cid + 1;
      }
      i++;
    }
    opTold[n] = th;
    if (bits !== 0) {
      if (th >= 0 && bid === cid && told!.gone[th] === 1) {
        // Taken away and back, and in this baseline all along. It is told now, or it would show as the baseline has it.
        written++;
      } else {
        opBits[n] = bits;
        if (cur.urgent[j] === 1) {
          urgIndex[urgent++] = n;
          urgentBits += bits;
        } else {
          optIndex[optional++] = n;
          optionalBits += bits;
        }
      }
    }
    if (cid <= bid) cursor++;
    n++;
  }

  // Over budget. Urgent ops go first, and a rotating window of the others takes what is left. The others keep a quarter
  // of the budget, so a fight with more players than a snapshot carries does not freeze every creature in it.
  deferred.due = urgent + optional;
  deferred.late = 0;
  if (urgentBits + optionalBits <= budgetBits) {
    written += urgent + optional;
    rotate = 0;
  } else {
    // Each list has its own place in `rotate`: twelve bits for the others, the rest for the urgent.
    let urgentFrom = rotate >>> 12;
    let othersFrom = rotate & 0xfff;
    const kept = optional > 0 ? budgetBits >> 2 : 0;
    let left = budgetBits - urgentBits;
    if (left < kept) {
      urgentFrom = admit(urgIndex, urgent, urgentFrom, budgetBits - kept);
      written += admitted;
      left = kept;
    } else written += urgent;
    if (optional > 0) {
      othersFrom = admit(optIndex, optional, othersFrom, left);
      written += admitted;
    }
    rotate = urgentFrom * 4096 + othersFrom;
  }
  if (spares > 0) {
    // Spares fill what the rest leave of the limit, the own body one of it, lowest id first. The others are taken away. A
    // body told of and deferred now may still show, so it counts.
    let room = limit - (skip >= 0 ? 1 : 0);
    for (let k = 0; k < n; k++) {
      const kind = opKind[k]!;
      if (kind === K_KEEP || kind === K_HOLD || kind === K_UPDATE || kind === K_CREATE || kind === K_REPLACE || kind === K_STALE) room--;
      else if (kind === K_SKIP && opTold[k]! >= 0 && told!.gone[opTold[k]!] === 0) room--;
    }
    for (let k = 0; k < n; k++) {
      if (opKind[k] !== K_SPARE) continue;
      if (room > 0) {
        opKind[k] = K_STALE;
        room--;
      } else {
        opKind[k] = K_REMOVE;
        written++;
      }
    }
  }

  const lastView = told && ring && told.sent ? ring.find(told.sent) : null;
  if (shared.carriers?.size || base?.carriers?.size || lastView?.carriers?.size || selection?.extra.carriers?.size) {
    // Deferral can split a rider from its carrier, or leave a previous seat visible as its carrier leaves.
    const rows = { id: opId, count: n }, checking = new Set<number>();
    const canShow = (id: number, generation: number): boolean => {
      if (id === skip) {
        const own = viewIndex(shared, id);
        return own >= 0 && shared.gen[own] === generation;
      }
      const k = viewIndex(rows, id);
      if (k < 0 || checking.has(id)) return false;
      const kind = opKind[k]!, bi = opBase[k]!, th = opTold[k]!;
      if (kind === K_REMOVE || kind === K_SKIP) return false;
      const fresh = kind === K_CREATE || kind === K_UPDATE || kind === K_REPLACE;
      const row = fresh ? opCur[k]! : bi, source = fresh ? (row < 0 ? selection!.extra : shared) : base!;
      if (source.gen[row < 0 ? ~row : row] !== generation) return false;
      if (kind === K_STALE && th >= 0 && told && !told.sureAt(th, acked)) return false;
      const parent = source.carriers?.get(id);
      if (parent === undefined) return true;
      checking.add(id);
      const ok = canShow(handleIndex(parent), handleGen(parent));
      checking.delete(id);
      return ok;
    };
    const protect = (links: Map<number, number> | undefined): void => {
      if (!links) return;
      for (const [id, parent] of links) {
        const k = viewIndex(rows, id);
        if (k < 0 || opKind[k] === K_REMOVE) continue;
        const kind = opKind[k]!, fresh = kind === K_CREATE || kind === K_UPDATE || kind === K_REPLACE;
        const row = opCur[k]!;
        if (fresh && (row < 0 ? selection!.extra : shared).carriers?.get(id) !== parent) continue;
        if (!fresh && base?.carriers?.get(id) !== parent && lastView?.carriers?.get(id) !== parent) continue;
        if (canShow(handleIndex(parent), handleGen(parent))) continue;
        const th = opTold[k]!;
        const visible = (base && viewIndex(base, id) >= 0) || (th >= 0 && told?.gone[th] === 0);
        if (visible) {
          opKind[k] = K_REMOVE;
          opDied[k] = 0;
          if (!fresh) written++;
        } else if (fresh) {
          opKind[k] = K_SKIP;
          written--;
        }
      }
    };
    protect(shared.carriers);
    protect(selection?.extra.carriers);
    protect(base?.carriers);
    protect(lastView?.carriers);
  }

  w.varint(written);
  let prev = 0;
  for (let k = 0; k < n; k++) {
    const kind = opKind[k]!;
    const bi = opBase[k]!;
    if (kind === K_KEEP) {
      next.copyFrom(base!, bi);
      continue;
    }
    const th = opTold[k]!;
    if (kind === K_HOLD) {
      next.copyFrom(base!, bi);
      told!.hold(th, tick, acked, next.count - 1);
      continue;
    }
    if (kind === K_STALE || kind === K_SKIP) {
      if (kind === K_STALE) next.copyFrom(base!, bi);
      if (th >= 0) told!.wait(th, tick);
      continue;
    }
    const id = opId[k]!;
    const part = kind === K_UPDATE ? opPart[k]! : 0;
    if (part) {
      w.u8(0);
      w.varint((id - prev) * 16 + part);
    } else w.varint(id + 1 - prev);
    prev = id + 1;
    if (kind === K_REMOVE) {
      w.bits(opDied[k] === 1 ? OP_DIED : OP_REMOVE, 2);
      if (told) told.remove(th, id, tick, opDied[k] === 1);
      continue;
    }
    const row = opCur[k]!;
    const cur = row < 0 ? selection!.extra : shared;
    const ci = row < 0 ? ~row : row;
    // Both ops below add it to `next`, at the end. Last told of in the baseline, it is now told something else.
    if (told) told.say(th, id, tick, next.count, th >= 0 && told.gone[th] === 0 && told.at[th] !== acked && same(ring!, told, th, cur, ci));
    if (part & 4) {
      w.u8(cur.vehicleDoors[ci]! >>> ((part - 4) * 8));
      next.copyFrom(cur, ci);
      continue;
    }
    const unnamed = cur.identityRev[ci]! >= UNNAMED;
    const team = unnamed && looks.team[id] !== 0 ? SKY_TEAM : looks.team[id]!;
    if (part & 1) w.varint(team);
    if (part & 2) {
      w.varint(looks.seat[id]!);
      if (looks.seat[id]) { w.u8(looks.seatSlot?.[id] ?? 0); w.bits(looks.seatGen?.[id] ?? 0, 12); }
    }
    if (part & 8) {
      const word = cur.react[ci]!, move = seatMoveOf(word);
      w.bits(move, 3);
      if (move) {
        const age = (tick - reactStart(word)) & 255;
        w.bool(age < 4);
        w.bits(age, age < 4 ? 2 : 8);
        w.bits(Math.round(reactFrames(word) / 2), 6);
        const across = seatOffsetX(word), along = seatOffsetZ(word);
        w.bool(across !== 0 || along !== 0);
        if (across || along) { w.sbits(across * 16, 6); w.sbits(along * 16, 6); }
      }
    }
    if (kind !== K_UPDATE) {
      w.bits(OP_CREATE, 2);
      w.varint(cur.kind[ci]!);
      w.bits(cur.gen[ci]!, 12);
      w.bits(cur.qx[ci]!, 22);
      w.bits(cur.qy[ci]!, 20);
      w.bits(cur.qz[ci]!, 22);
      w.bits(cur.yaw[ci]!, 10);
      w.bits(cur.flags[ci]!, 4);
      w.bits(cur.anim[ci]!, ANIM_BITS);
      w.bool(cur.cue[ci] !== 0);
      if (cur.cue[ci] !== 0) w.bits(cur.cue[ci]!, CUE_BITS);
      w.bool(cur.emote[ci] !== 0);
      if (cur.emote[ci] !== 0) w.bits(cur.emote[ci]!, EMOTE_BITS);
      w.bool(cur.stride[ci] !== 0);
      if (cur.stride[ci]) w.u8(cur.stride[ci]!);
      w.bool(cur.react[ci] !== 0);
      if (cur.react[ci] !== 0) w.bits(cur.react[ci]!, REACT_BITS);
      w.bool(cur.vehiclePose[ci] !== 0);
      if (cur.vehiclePose[ci] !== 0) writeVehicleParts(w, VEHICLE_ALL, cur, ci);
      const kept = kind === K_REPLACE && opKept[k] === 1;
      w.bool(kept);
      w.varint(unnamed ? 0 : looks.level[id]!);
      const c0 = id * 6;
      const colors = looks.colors;
      const coloured = !unnamed && (colors[c0]! | colors[c0 + 1]! | colors[c0 + 2]! | colors[c0 + 3]! | colors[c0 + 4]! | colors[c0 + 5]!) !== 0;
      w.bool(coloured);
      if (coloured) for (let q = 0; q < 6; q++) w.u8(colors[c0 + q]!);
      if (!kept) {
        const name = unnamed ? "" : (looks.names.get(id) ?? "");
        w.bool(name !== "");
        if (name !== "") w.string(name);
        const look = unnamed ? undefined : looks.looks.get(id), seedWorn = look !== undefined && asDrawn(looks, id);
        w.bool(look !== undefined);
        if (look) {
          const born = looks.born?.get(id);
          w.bool(born !== undefined);
          if (born) {
            w.u32(born.seed);
            w.varint(born.population);
            w.varint(born.revision);
            w.bool(seedWorn);
          } else for (let q = 0; q < LOOK_BYTES; q++) w.u8(look[q]!);
        }
        const hair = unnamed ? undefined : looks.hairs?.get(id);
        w.bool(hair !== undefined);
        if (hair !== undefined) w.svarint(Math.floor(tick / HAIR_TICK) - Math.floor(hair / HAIR_TICK));
        const worn = seedWorn || unnamed ? undefined : looks.wardrobes?.get(id);
        w.bool(worn !== undefined);
        if (worn) writeWardrobe(w, worn);
      }
      const gear = looks.gears.get(id);
      w.bool(gear !== undefined);
      if (gear) {
        for (let q = 0; q < GEAR_COUNT; q++) w.u16(gear[q]!);
        const radio = looks.radio?.[id] ?? 0, lit = radio !== 0 || (looks.on?.[id] ?? 0) !== 0;
        w.bool(lit);
        if (lit) w.bits(radio, RADIO_BITS);
      }
      // Team, seat and growth are each sent only when set.
      w.bool(team !== 0);
      if (team !== 0) w.varint(team);
      w.bool(looks.seat[id] !== 0);
      if (looks.seat[id] !== 0) { w.varint(looks.seat[id]!); w.u8(looks.seatSlot?.[id] ?? 0); w.bits(looks.seatGen?.[id] ?? 0, 12); }
      const young = looks.span[id] !== 0 || looks.grown[id] !== 0;
      w.bool(young);
      if (young) {
        w.u32(looks.span[id]!);
        w.u32(looks.grown[id]!);
      }
      next.copyFrom(cur, ci);
    } else {
      // The parts are gathered into three writes, lowest bits first as the reader takes them: the op with the move, then the
      // yaw, the flags and the motion, then the look and the action.
      const dx = cur.qx[ci]! - base!.qx[bi]!;
      const dy = cur.qy[ci]! - base!.qy[bi]!;
      const dz = cur.qz[ci]! - base!.qz[bi]!;
      if (dx === 0 && dy === 0 && dz === 0) w.bits(OP_UPDATE, 3);
      else if (dx >= -128 && dx <= 127 && dy >= -128 && dy <= 127 && dz >= -128 && dz <= 127) w.bits(OP_UPDATE | 12 | ((dx & 255) << 4) | ((dy & 255) << 12) | ((dz & 255) << 20), 28);
      else {
        w.bits(OP_UPDATE | 4, 4);
        w.bits(cur.qx[ci]!, 22);
        w.bits(cur.qy[ci]!, 20);
        w.bits(cur.qz[ci]!, 22);
      }
      const changed = cur.anim[ci]! ^ base!.anim[bi]!;
      const cued = cur.cue[ci] !== base!.cue[bi];
      const emoted = cur.emote[ci] !== base!.emote[bi];
      const reacted = cur.react[ci] !== base!.react[bi] && !(part & 8);
      let v = 0;
      let n = 1;
      if (cur.yaw[ci] !== base!.yaw[bi]) {
        v = 1 | ((cur.yaw[ci]! & 0x3ff) << 1);
        n = 11;
      }
      if (cur.flags[ci] !== base!.flags[bi]) {
        v |= (1 | ((cur.flags[ci]! & 15) << 1)) << n;
        n += 5;
      } else n++;
      const strideChanged = cur.stride[ci] !== base!.stride[bi];
      const moving = (changed & ANIM_MOTION_MASK) !== 0 || strideChanged;
      if (moving) {
        v |= (1 | ((cur.anim[ci]! & ANIM_MOTION_MASK) << 1)) << n;
        n += 1 + ANIM_MOTION_BITS;
      } else n++;
      w.bits(v, n);
      if (moving) {
        w.bool(strideChanged);
        if (strideChanged) w.u8(cur.stride[ci]!);
      }
      v = 0;
      n = 1;
      if (((changed >>> ANIM_LOOK_SHIFT) & LOOK_MASK) !== 0) {
        v = 1 | (((cur.anim[ci]! >>> ANIM_LOOK_SHIFT) & LOOK_MASK) << 1);
        n = 1 + ANIM_LOOK_BITS;
      }
      const acting = changed >>> ANIM_ACTION_SHIFT !== 0 || cued || emoted || reacted;
      if (acting) {
        v |= (1 | ((cur.anim[ci]! >>> ANIM_ACTION_SHIFT) << 1)) << n;
        n += 1 + ANIM_ACTION_BITS;
      } else n++;
      w.bits(v, n);
      if (acting) {
        w.bool(cued);
        if (cued) w.bits(cur.cue[ci]!, CUE_BITS);
        w.bool(emoted);
        if (emoted) w.bits(cur.emote[ci]!, EMOTE_BITS);
        w.bool(reacted);
        if (reacted) w.bits(cur.react[ci]!, REACT_BITS);
      }
      const vehicleChanged = opVehicle[k]!;
      w.bool(vehicleChanged !== 0);
      if (vehicleChanged !== 0) writeVehicleParts(w, vehicleChanged, cur, ci);
      next.copyFrom(cur, ci);
    }
  }
  if (told) {
    told.turn(tick);
    if (!w.overflow) told.sent = tick;
  }
  return rotate;
}

/** Copies to `drawn` the entries of `before` below `id`: bodies the client shows that this snapshot says nothing of. Returns where it stopped. */
function carry(drawn: EntityView, before: EntityView | null, l: number, id: number): number {
  if (before) while (l < before.count && before.id[l]! < id) drawn.copyFrom(before, l++);
  return l;
}

/** The entry just added to `next` had no op: it is shown as it was last told of, and as the view has it if it was not shown. */
function untold(drawn: EntityView, before: EntityView | null, l: number, next: EntityView): number {
  const at = next.count - 1;
  const id = next.id[at]!;
  l = carry(drawn, before, l, id);
  if (before && l < before.count && before.id[l] === id) drawn.copyFrom(before, l++);
  else drawn.copyFrom(next, at);
  return l;
}

/**
 * Returns false if the data is inconsistent. `next` becomes the view the server holds the client to have, which later deltas
 * are read against. `drawn`, if given, becomes what the client shows: `before`, which is what it showed after the snapshot
 * before this one, with this snapshot's ops applied. A body the snapshot says nothing of stays as it was last told of.
 * The ids of bodies taken away because they died are pushed to `died`. `tally`, if given, is told the bits of the count as
 * op -1, then of each op read: its OP_, its body's kind (as a create reads it, else as the base has it, or -1) and its bits.
 * `person` makes a look sent as a seed; without it such a create is malformed.
 */
/** A wardrobe in its wire form (the header). Only a worn slot carries anything. */
function writeWardrobe(w: BitWriter, worn: Uint32Array): void {
  for (let k = 0; k < WORN_LENGTH; k += WORN_FIELDS) {
    const item = worn[k]!, edition = worn[k + 1]!, dye = worn[k + 2]!;
    w.bool(item !== 0);
    if (item === 0) continue;
    w.varint(item);
    w.bool(edition !== 0 || dye !== 0);
    if (edition === 0 && dye === 0) continue;
    w.bool(edition !== 0);
    if (edition !== 0) w.varint(edition);
    w.bool(dye !== 0);
    if (dye !== 0) w.bits(dye, 24);
  }
}

/** A wardrobe as writeWardrobe writes it, or null for one malformed. */
function readWardrobe(r: BitReader): Uint32Array | null {
  const worn = new Uint32Array(WORN_LENGTH);
  let any = false;
  for (let k = 0; k < WORN_LENGTH; k += WORN_FIELDS) {
    if (!r.bool()) continue;
    const item = r.varint();
    if (item === 0 || item > 0xffff) return null;
    worn[k] = item;
    any = true;
    if (!r.bool()) continue;
    const edited = r.bool();
    const edition = edited ? r.varint() : 0;
    const dyed = r.bool();
    const dye = dyed ? r.bits(24) : 0;
    if ((edited && edition === 0) || (dyed && dye === 0) || (!edited && !dyed)) return null;
    worn[k + 1] = edition;
    worn[k + 2] = dye;
  }
  return any && !r.overflow ? worn : null;
}

export function readViewDelta(r: BitReader, base: EntityView | null, next: EntityView, before: EntityView | null = null, drawn: EntityView | null = null, died: number[] | null = null, tally: ((op: number, kind: number, bits: number) => void) | null = null, person: MakePerson | null = null): boolean {
  const nb = base ? base.count : 0;
  // With no baseline and no snapshot for a second, the server has started again from nothing.
  if (!base && before && next.tick - before.tick >= VIEW_RING) before = null;
  let at = r.pos;
  const count = r.varint();
  tally?.(-1, -1, r.pos - at);
  if (count > MAX_VIEW * 2) return false;
  let i = 0;
  let l = 0;
  let prev = 0;
  for (let k = 0; k < count; k++) {
    at = r.pos;
    const gap = r.varint(), extra = gap ? 0 : r.varint(), part = extra & 15;
    if ((!gap && !part) || part > 11) return false;
    prev += gap || (extra >>> 4) + 1;
    const id = prev - 1;
    const team = !(part & 4) && (part & 1) ? r.varint() : 0;
    const seat = !(part & 4) && (part & 2) ? r.varint() : 0;
    const seatSlot = seat ? r.u8() : 0, seatGen = seat ? r.bits(12) : 0;
    let word = 0;
    if (part & 8) {
      const move = r.bits(3);
      if (move > JACK_FREE) return false;
      if (move) {
        const start = next.tick - r.bits(r.bool() ? 2 : 8), length = r.bits(6) * 2, offset = r.bool();
        word = packSeatMove(move, start, length, offset ? r.sbits(6) / 16 : 0, offset ? r.sbits(6) / 16 : 0);
      }
    }
    const op = part & 4 ? OP_UPDATE : r.bits(2);
    if (part && op !== OP_UPDATE) return false;
    while (i < nb && base!.id[i]! < id) {
      if (!next.copyFrom(base!, i++)) return false;
      if (drawn) l = untold(drawn, before, l, next);
    }
    const present = i < nb && base!.id[i] === id;
    let kind = present ? base!.kind[i]! : -1;
    if (drawn) {
      l = carry(drawn, before, l, id);
      if (before && l < before.count && before.id[l] === id) l++;
    }
    if (part & 4) {
      if (!present || !base!.vehiclePose[i] || !next.copyFrom(base!, i++)) return false;
      const shift = (part - 4) * 8, row = next.count - 1;
      next.vehicleDoors[row] = (next.vehicleDoors[row]! & ~(255 << shift)) | (r.u8() << shift);
      if (drawn) drawn.copyFrom(next, row);
    } else if (op === OP_REMOVE || op === OP_DIED) {
      if (present) i++;
      if (op === OP_DIED && died) died.push(id);
    } else if (op === OP_CREATE) {
      kind = r.varint();
      const gen = r.bits(12);
      const qx = r.bits(22);
      const qy = r.bits(20);
      const qz = r.bits(22);
      const yaw = r.bits(10);
      const flags = r.bits(4);
      const anim = r.bits(ANIM_BITS);
      const cue = r.bool() ? r.bits(CUE_BITS) : 0;
      const emote = r.bool() ? r.bits(EMOTE_BITS) : 0;
      const stride = r.bool() ? r.u8() : 0;
      const react = r.bool() ? r.bits(REACT_BITS) : 0;
      if (reactKind(react) === REACT_SEAT && (!seatMoveOf(react) || seatMoveOf(react) > JACK_FREE)) return false;
      const parts = scratchParts;
      if (r.bool()) readVehicleParts(r, null, 0, parts);
      else parts.fill(0);
      const [vehiclePose, vehicleWheel, vehicleRide, vehicleDoors, vehicleDrive, vehicleRotor, vehicleSystems, vehicleAttitudeA, vehicleAttitudeB, vehicleWater] = parts;
      const kept = r.bool();
      const level = r.varint();
      if (r.bool()) for (let q = 0; q < 6; q++) scratchColors[q] = r.u8();
      else scratchColors.fill(0);
      let name = "";
      let look: Uint8Array | null = null;
      let hairFrom = -1;
      let wardrobe: Uint32Array | null = null;
      let seedWorn = false;
      if (kept) {
        // Only a body the baseline holds, the same one, has a name and look to keep.
        if (!present || base!.gen[i] !== gen) return false;
        name = base!.name[i]!;
        look = base!.look[i]!;
        hairFrom = base!.hairFrom[i]!;
        wardrobe = base!.wardrobe[i]!;
      } else {
        if (r.bool()) name = r.string(MAX_NAME_LENGTH);
        if (r.bool()) {
          if (r.bool()) {
            const seed = r.u32() >>> 0, population = r.varint(), revision = r.varint();
            seedWorn = r.bool();
            const made = person && !r.overflow ? person(seed, population, revision) : null;
            if (!made) return false;
            look = made.look;
            if (seedWorn && made.worn.some((n) => n !== 0)) wardrobe = made.worn;
          } else {
            look = new Uint8Array(LOOK_BYTES);
            for (let q = 0; q < LOOK_BYTES; q++) look[q] = r.u8();
          }
        }
        if (r.bool()) {
          hairFrom = (Math.floor(next.tick / HAIR_TICK) - r.svarint()) * HAIR_TICK;
        }
        if (r.bool() && (seedWorn || !(wardrobe = readWardrobe(r)))) return false;
      }
      let gear: Uint16Array | null = null;
      let on = 0, radio = 0;
      if (r.bool()) {
        gear = new Uint16Array(GEAR_COUNT);
        for (let q = 0; q < GEAR_COUNT; q++) gear[q] = r.u16();
        if (r.bool()) {
          radio = r.bits(RADIO_BITS);
          on = radio === 0 ? 1 : 0;
        }
      }
      const team = r.bool() ? r.varint() : 0;
      const seat = r.bool() ? r.varint() : 0;
      const seatSlot = seat !== 0 ? r.u8() : 0;
      const seatGen = seat !== 0 ? r.bits(12) : 0;
      const young = r.bool();
      const span = young ? r.u32() : 0;
      const grown = young ? r.u32() : 0;
      if (present) i++;
      if (kind > 0xffff || level > 0xffff || !next.push(id, gen, kind, qx, qy, qz, yaw, flags, anim, 0, cue, vehiclePose, vehicleWheel, vehicleRide, vehicleDoors, vehicleDrive, vehicleRotor, vehicleSystems, vehicleAttitudeA, vehicleAttitudeB, vehicleWater, emote, react, stride)) return false;
      next.appear(0, level, scratchColors, 0, name, look, gear, on, radio);
      next.belong(team, seat, span, grown, seatSlot, seatGen);
      next.dress(hairFrom, wardrobe);
      if (drawn) drawn.copyFrom(next, next.count - 1);
    } else if (op === OP_UPDATE) {
      if (!present) return false;
      let qx = base!.qx[i]!;
      let qy = base!.qy[i]!;
      let qz = base!.qz[i]!;
      let yaw = base!.yaw[i]!;
      let flags = base!.flags[i]!;
      if (r.bool()) {
        if (r.bool()) {
          qx += r.sbits(8);
          qy += r.sbits(8);
          qz += r.sbits(8);
        } else {
          qx = r.bits(22);
          qy = r.bits(20);
          qz = r.bits(22);
        }
      }
      if (r.bool()) yaw = r.bits(10);
      if (r.bool()) flags = r.bits(4);
      let anim = base!.anim[i]!;
      let stride = base!.stride[i]!;
      if (r.bool()) {
        anim = (anim & ~ANIM_MOTION_MASK) | r.bits(ANIM_MOTION_BITS);
        if (r.bool()) stride = r.u8();
      }
      if (r.bool()) anim = (anim & ~(LOOK_MASK << ANIM_LOOK_SHIFT)) | (r.bits(ANIM_LOOK_BITS) << ANIM_LOOK_SHIFT);
      let cue = base!.cue[i]!;
      let emote = base!.emote[i]!;
      let react = part & 8 ? word : base!.react[i]!;
      if (r.bool()) {
        anim = (anim & ((1 << ANIM_ACTION_SHIFT) - 1)) | (r.bits(ANIM_ACTION_BITS) << ANIM_ACTION_SHIFT);
        if (r.bool()) cue = r.bits(CUE_BITS);
        if (r.bool()) emote = r.bits(EMOTE_BITS);
        if (r.bool()) {
          if (part & 8) return false;
          react = r.bits(REACT_BITS);
          if (reactKind(react) === REACT_SEAT) return false;
        }
      }
      const parts = scratchParts;
      if (r.bool()) readVehicleParts(r, base!, i, parts);
      else vehicleParts(base!, i, parts);
      const [vehiclePose, vehicleWheel, vehicleRide, vehicleDoors, vehicleDrive, vehicleRotor, vehicleSystems, vehicleAttitudeA, vehicleAttitudeB, vehicleWater] = parts;
      if (!next.push(id, base!.gen[i]!, base!.kind[i]!, qx, qy, qz, yaw, flags, anim >>> 0, 0, cue, vehiclePose, vehicleWheel, vehicleRide, vehicleDoors, vehicleDrive, vehicleRotor, vehicleSystems, vehicleAttitudeA, vehicleAttitudeB, vehicleWater, emote, react, stride)) return false;
      next.appear(base!.rev[i]!, base!.level[i]!, base!.colors, i * 6, base!.name[i]!, base!.look[i]!, base!.gear[i]!, base!.on[i]!, base!.radio[i]!);
      next.belong(part & 1 ? team : base!.team[i]!, part & 2 ? seat : base!.seat[i]!, base!.span[i]!, base!.grown[i]!,
        part & 2 ? seatSlot : base!.seatSlot[i]!, part & 2 ? seatGen : base!.seatGen[i]!);
      next.dress(base!.hairFrom[i]!, base!.wardrobe[i]!);
      if (drawn) drawn.copyFrom(next, next.count - 1);
      i++;
    } else return false;
    if (r.overflow) return false;
    tally?.(op, kind, r.pos - at);
  }
  while (i < nb) {
    if (!next.copyFrom(base!, i++)) return false;
    if (drawn) l = untold(drawn, before, l, next);
  }
  if (drawn) carry(drawn, before, l, NONE);
  return true;
}
