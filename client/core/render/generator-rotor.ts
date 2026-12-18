import { INSTANCE_BYTES } from "../../../shared/pack/pack.ts";
import type { ChunkTable } from "../../../shared/world/structures.ts";
import type { FireLights } from "./fire-lights.ts";
import type { Mirage } from "./mirage.ts";
import { BONE_FLOATS, DRAW_PIECE, DRAW_SKINNED, MAX_BONES, TRANSIENT_BUFFER } from "./packet.ts";
import type { Frame } from "./pass.ts";
import { PIECE_STATE_AT } from "./piece-fit.ts";
import { stageOfHealth } from "./piece-state.ts";

const TAU = 2 * Math.PI;
const STOWED_Y = -.62, STOWED_SIZE = .4;
// A vertical spindle uses a Z offset. A horizontal one uses the height of the axle.
const drives = [
  { name: "tek_generator", vertical: false, offset: .063, idle: 1, load: 1 },
  { name: "forge", vertical: true, offset: .06, idle: .44, load: .92 },
  { name: "forge_industrial", vertical: false, offset: .96, idle: 1.15, load: 3.48 },
  { name: "forge_tek", vertical: true, offset: 0, idle: .19, load: 1.05 },
] as const;
type Drive = typeof drives[number];

/** Integrate the previous drive speed up to the instant power or health changes. */
export class GeneratorRotor {
  private last: number;
  private target = 0;
  private feeding = false;
  drawn = -1;
  instance = -1;
  speed = 0;
  angle = 0;
  charge = 0;

  readonly drive: Drive;

  constructor(now: number, drive: Drive = drives[0]) {
    this.last = now;
    this.drive = drive;
  }

  step(now: number, lit: boolean, health: number, working = false): void {
    const dt = Math.max(0, now - this.last) / 1000;
    this.last = now;
    const tau = this.target ? .48 : .78;
    const gain = -Math.expm1(-dt / tau);
    const change = (this.target - this.speed) * gain;
    this.angle = (this.angle + this.target * dt - tau * change) % TAU;
    this.speed += change;
    if (this.drive.name === "forge_tek") {
      this.charge += ((this.feeding ? 1 : 0) - this.charge) * gain;
      this.feeding = lit && working;
    }
    const rate = working ? this.drive.load : this.drive.idle;
    this.target = lit ? (.6 + 2 * Math.min(1, Math.max(0, health))) * rate : 0;
    if (!lit && this.speed < .0001) this.speed = 0;
  }
}

/** The casing keeps the foundation yaw. Each moving part turns about its own local pivot. */
function pose(m: Float32Array, bone: number, x: number, y: number, z: number, yaw: number, angle: number, drive: Drive, charge: number): void {
  const c = Math.cos(yaw), s = Math.sin(yaw), u = Math.cos(angle), v = Math.sin(angle);
  let b = bone * BONE_FLOATS;
  m[b] = c; m[b+1] = 0; m[b+2] = s; m[b+3] = x;
  m[b+4] = 0; m[b+5] = 1; m[b+6] = 0; m[b+7] = y;
  m[b+8] = -s; m[b+9] = 0; m[b+10] = c; m[b+11] = z;
  b += BONE_FLOATS;
  const axle = drive.offset;
  if (!drive.vertical) {
    m[b] = c*u; m[b+1] = -c*v; m[b+2] = s; m[b+3] = x + c*v*axle;
    m[b+4] = v; m[b+5] = u; m[b+6] = 0; m[b+7] = y + (1-u)*axle;
    m[b+8] = -s*u; m[b+9] = s*v; m[b+10] = c; m[b+11] = z - s*v*axle;
    return;
  }
  const a = c*u - s*v, d = s*u + c*v;
  m[b] = a; m[b+1] = 0; m[b+2] = d; m[b+3] = x + (s-d)*axle;
  m[b+4] = 0; m[b+5] = 1; m[b+6] = 0; m[b+7] = y;
  m[b+8] = -d; m[b+9] = 0; m[b+10] = a; m[b+11] = z + (c-a)*axle;
  if (drive.name !== "forge_tek") return;

  // The melt rises out of the lower pole and circulates against the induction shoes.
  b += BONE_FLOATS;
  const size = 1 + (1/STOWED_SIZE - 1)*charge;
  const lift = STOWED_Y + (.07 - STOWED_Y + .032*v)*charge;
  const cx = (c*u+s*v)*size, sz = (s*u-c*v)*size;
  m[b] = cx; m[b+1] = 0; m[b+2] = sz; m[b+3] = x;
  m[b+4] = 0; m[b+5] = size; m[b+6] = 0; m[b+7] = y + lift - STOWED_Y*size;
  m[b+8] = -sz; m[b+9] = 0; m[b+10] = cx; m[b+11] = z;
}

/** A slot keeps its phase across damage and kind swaps, even if its chunk batch changes. */
export class GeneratorRotors {
  private readonly rows = new WeakMap<ChunkTable, Map<number, GeneratorRotor>>();
  private serial = 0;
  private readonly mounted: number[] = [];
  private mounts = 0;
  private readonly melts: number[] = [];
  private hot = 0;
  private frame!: Frame;
  private readonly drive: (Drive | undefined)[] = [];
  private readonly powered: boolean[] = [];

  private readonly maxHp: ArrayLike<number>;

  constructor(find: (id: string) => number, maxHp: ArrayLike<number>) {
    this.maxHp = maxHp;
    for (const drive of drives) {
      for (const on of [false, true]) {
        const mesh = find("core:" + drive.name + (on ? "_lit" : ""));
        if (mesh < 0) continue;
        this.drive[mesh] = drive;
        this.powered[mesh] = on;
      }
    }
  }

  has(mesh: number): boolean { return this.drive[mesh] !== undefined; }

  begin(f: Frame): void {
    this.frame = f;
    this.serial++;
    this.mounts = 0;
    this.hot = 0;
  }

  /** Apply the carrier suspension before sampling the centre of each melt. */
  decks(lights?: FireLights, mirage?: Mirage | null): void {
    if (!this.mounts && !this.hot) return;
    const p = this.frame.packet, m = p.bones;
    for (let k = 0; k < this.mounts; k += 3) {
      const deck = p.deckPose.get(this.mounted[k]!)!, base = this.mounted[k + 1]! * BONE_FLOATS;
      for (let b = base; b < base + this.mounted[k + 2]! * BONE_FLOATS; b += BONE_FLOATS) {
        for (let j = 0; j < 4; j++) {
          const x = m[b+j]!, y = m[b+j+4]!, z = m[b+j+8]!;
          for (let i = 0; i < 3; i++) {
            m[b+j+4*i] = deck[i]!*x + deck[i+4]!*y + deck[i+8]!*z + (j === 3 ? deck[i+12]! : 0);
          }
        }
      }
    }
    for (let k = 0; k < this.hot; k += 3) {
      const b = this.melts[k]!, charge = this.melts[k+1]!, seed = this.melts[k+2]!;
      const x = m[b+3]! + STOWED_Y*m[b+1]!, y = m[b+7]! + STOWED_Y*m[b+5]!, z = m[b+11]! + STOWED_Y*m[b+9]!;
      if (p.tier.lit) lights?.add(x, y, z, 2.1*charge, 1, .265, .048, .19, .12, seed);
      mirage?.over(x, y+.21, z, .52, .45, .45*charge, seed);
    }
  }

  /** A shadow can reuse a visible span. Off-screen casters keep their static silhouettes. */
  cast(mesh: number, level: number, chunk: number, slots: Uint16Array, first: number, count: number, bits: number): boolean {
    const f = this.frame, rows = this.rows.get(f.world.structs.chunks[chunk]!);
    if (!rows) return false;
    let base = 0;
    for (let i = 0; i < count; i++) {
      const row = rows.get(slots[first + i]!);
      if (!row || row.drawn !== this.serial) return false;
      if (!i) base = row.instance;
      else if (row.instance !== base + i) return false;
    }
    f.casting.cast(mesh, level, TRANSIENT_BUFFER, base, count, 0, 0, 0, DRAW_SKINNED, bits);
    return true;
  }

  draw(mesh: number, level: number, chunk: number, slots: Uint16Array, first: number, count: number, passes: number): boolean {
    const f = this.frame, p = f.packet, base = p.transientCount, lit = this.powered[mesh]!;
    const drive = this.drive[mesh]!;
    const joints = drive.name === "forge_tek" ? 3 : 2;
    const t = f.world.structs.chunks[chunk]!;
    let rotors = this.rows.get(t);
    if (!lit) {
      if (!rotors) return false;
      let i = 0;
      while (i < count && rotors.get(slots[first + i]!)?.drive !== drive) i++;
      if (i === count) return false;
    }
    if (p.boneCount + joints * count > Math.min(MAX_BONES, p.tier.bones) || base + count > p.transientIds.length) return false;
    const deck = p.deckSlots.get(chunk);
    if (!rotors) this.rows.set(t, rotors = new Map());
    const cam = f.cam;
    for (let i = 0; i < count; i++) {
      const slot = slots[first + i]!, hp = t.hp[slot]!, max = this.maxHp[t.kind[slot]!]!;
      let rotor = rotors.get(slot);
      if (rotor?.drive !== drive) rotor = undefined;
      if (!rotor && lit) rotors.set(slot, rotor = new GeneratorRotor(f.now, drive));
      if (rotor) {
        rotor.step(f.now, lit, max ? hp / max : 1, t.mountOnline?.has(slot));
        rotor.instance = base + i;
        rotor.drawn = this.serial;
      }
      const bone = p.boneCount;
      p.boneCount += joints;
      if (lit && rotor && rotor.charge > .05 && level < 2) {
        this.melts[this.hot++] = (bone + 2) * BONE_FLOATS;
        this.melts[this.hot++] = rotor.charge;
        this.melts[this.hot++] = ((slot+1)*.618 + chunk*.357) % 1;
      }
      const gid = deck?.[first + i];
      if (gid) {
        this.mounted[this.mounts++] = gid;
        this.mounted[this.mounts++] = bone;
        this.mounted[this.mounts++] = joints;
      }
      pose(p.bones, bone, t.x[slot]! - cam.x, t.y[slot]! - cam.y, t.z[slot]! - cam.z,
        t.yaw[slot]! * TAU / 65536, rotor?.angle ?? 0, drive, rotor?.charge ?? 0);
      f.transient.setSkinned(base + i, bone, 0);
      p.transient[(base + i) * INSTANCE_BYTES + PIECE_STATE_AT] = stageOfHealth(hp, max);
      p.transientIds[base + i] = 0;
    }
    p.transientCount += count;
    f.put.draw(mesh, level, TRANSIENT_BUFFER, base, count, 0, 0, 0, DRAW_SKINNED | DRAW_PIECE, passes);
    return true;
  }
}
