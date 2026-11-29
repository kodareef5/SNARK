import { handleGen, handleIndex } from "../../shared/ids.ts";
import { quatNlerp } from "../../shared/math/quat.ts";
import type { BitReader } from "../../shared/net/codec.ts";
import { S_ROAD_LIGHTS } from "../../shared/net/protocol.ts";
import { readRoadLight, ROAD_LIGHTS_EVERY, ROAD_LIGHTS_MOST, type RoadLightRow } from "../../shared/net/road-lights.ts";
import { vehicleRotation } from "../../shared/sim/vehicle-frame.ts";
import { messages } from "./readers.ts";
import type { RemoteSample } from "./session.ts";

type Visit = (id: number, gen: number, kind: number, x: number, y: number, z: number, yaw: number, pitch: number, roll: number, reverse: boolean) => void;

class LightFrame {
  tick = -1;
  count = 0;
  readonly rows = Array.from({ length: ROAD_LIGHTS_MOST }, (): RoadLightRow => ({
    handle: 0, kind: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, reverse: false,
  }));
}

const angleAt = (a: number, b: number, t: number): number => {
  const turn = b - a;
  return a + (turn - Math.round(turn / (2 * Math.PI)) * 2 * Math.PI) * t;
};

/** A jump beyond 120 m/s and three metres of correction cuts a track. */
const continuous = (span: number, dx: number, dy: number, dz: number) =>
  span > 0 && span <= 3 * ROAD_LIGHTS_EVERY && Math.hypot(dx, dy, dz) <= 4 * span + 3;

export class FarRoadLights {
  /** Ticks between the session's render clock and the full poses it sampled this frame. */
  delay = 0;
  private older = new LightFrame();
  private newer = new LightFrame();
  private inbox = new LightFrame();
  private readonly fromTurn = new Float64Array(4);
  private readonly toTurn = new Float64Array(4);

  clear(): void {
    this.delay = 0;
    this.older.tick = this.newer.tick = -1;
    this.older.count = this.newer.count = 0;
  }

  receive(r: BitReader): void {
    const tick = r.u32(), count = r.u8();
    if (r.overflow || tick <= this.newer.tick || count > ROAD_LIGHTS_MOST) return;
    const inbox = this.inbox;
    for (let i = 0; i < count; i++) readRoadLight(r, inbox.rows[i]!);
    if (r.overflow) return;
    inbox.tick = tick;
    inbox.count = count;
    this.inbox = this.older;
    this.older = this.newer;
    this.newer = inbox;
  }

  /** A first full snapshot arrives ahead of the time drawn. Approach it from the last lamp pose until its tick. */
  arriving(out: RemoteSample, i: number, to: number): void {
    const at = out.tick, frame = this.newer.tick <= at ? this.newer : this.older;
    if (frame.tick < 0 || frame.tick > at || at >= to) return;
    for (let j = 0; j < frame.count; j++) {
      const row = frame.rows[j]!;
      if (handleIndex(row.handle) !== out.id[i] || handleGen(row.handle) !== out.gen[i] || row.kind !== out.kind[i]) continue;
      const span = to - frame.tick, dx = out.x[i]! - row.x, dy = out.y[i]! - row.y, dz = out.z[i]! - row.z;
      if (!continuous(span, dx, dy, dz)) return;
      const t = (at - frame.tick) / span;
      out.x[i] = row.x + dx * t;
      out.y[i] = row.y + dy * t;
      out.z[i] = row.z + dz * t;
      out.yaw[i] = angleAt(row.yaw, out.yaw[i]!, t);
      out.vehiclePitch[i] = angleAt(row.pitch, out.vehiclePitch[i]!, t);
      out.vehicleRoll[i] = angleAt(row.roll, out.vehicleRoll[i]!, t);
      vehicleRotation(row, this.fromTurn);
      const q = this.toTurn;
      q[0] = out.vehicleQx[i]!; q[1] = out.vehicleQy[i]!; q[2] = out.vehicleQz[i]!; q[3] = out.vehicleQw[i]!;
      quatNlerp(q, 0, this.fromTurn, 0, q, 0, t);
      out.vehicleQx[i] = q[0]!; out.vehicleQy[i] = q[1]!; out.vehicleQz[i] = q[2]!; out.vehicleQw[i] = q[3]!;
      return;
    }
  }

  /** Sample at the full bodies' render time. After a lost update a pose travels at most one interval more. */
  sample(tick: number, visit: Visit): void {
    const a = this.older, b = this.newer;
    if (b.tick < 0 || tick - b.tick >= 3 * ROAD_LIGHTS_EVERY) return;
    const at = Math.min(tick - this.delay, b.tick + ROAD_LIGHTS_EVERY);
    const span = b.tick - a.tick;
    for (let i = 0; i < b.count; i++) {
      const row = b.rows[i]!;
      let old = row, t = 1;
      for (let j = 0; j < a.count; j++) {
        const prev = a.rows[j]!;
        if (prev.handle !== row.handle || prev.kind !== row.kind) continue;
        // A gap or teleport starts a track at its new position.
        if (continuous(span, row.x - prev.x, row.y - prev.y, row.z - prev.z)) {
          old = prev;
          t = Math.max(0, (at - a.tick) / span);
        }
        break;
      }
      visit(handleIndex(row.handle), handleGen(row.handle), row.kind,
        old.x + (row.x - old.x) * t, old.y + (row.y - old.y) * t, old.z + (row.z - old.z) * t,
        angleAt(old.yaw, row.yaw, t), angleAt(old.pitch, row.pitch, t), angleAt(old.roll, row.roll, t), t < .5 ? old.reverse : row.reverse);
    }
  }
}

messages.add({ kind: S_ROAD_LIGHTS, read: (s, r) => { if (s.state === "active") s.roadLights.receive(r); } });
