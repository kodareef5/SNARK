// Per-vehicle prediction omits fractures without mutating native nodes. Only the local driver consumes reversible presentation events.
import type { Registry } from "../../shared/content/registry.ts";
import { streetTopples } from "../../shared/content/street.ts";
import { spendImpact } from "../../shared/sim/street-impact.ts";
import { VehicleForms } from "../../shared/world/vehicle-forms.ts";
import { TreeFracture } from "../../shared/sim/vehicle-tree.ts";
import type { VehicleContact, VehicleSpec, VehicleState } from "../../shared/sim/vehicle.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import type { NodeField } from "../../shared/world/nodes.ts";
import { StaticVehicleWorld } from "../../shared/world/vehicle.ts";

export interface TreePresentationEvent {
  action: "break" | "revoke" | "confirm"; ref: number; kind: number; form: number; x: number; y: number; z: number; yaw: number; dx: number; dz: number; tick: number;
  /** The word of a blade's cut (shared/world/nodes.ts cutWord): only the top over it falls. */
  word?: number;
}
const MOST_PREDICTED = 32, WAIT_TICKS = 15;
export class PredictedTrees extends StaticVehicleWorld {
  private readonly topples: ReturnType<typeof streetTopples>;
  declare readonly forms: VehicleForms;
  private readonly fracture: TreeFracture | null;
  private readonly broken: Map<number, number>;
  private readonly field: NodeField | null;
  private readonly pending = new Map<number, TreePresentationEvent>();
  private readonly shown = new Map<number, TreePresentationEvent>();
  private readonly presented: TreePresentationEvent[] = [];
  private readonly spot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 };
  presentationVersion = 0;
  private tick = 0;
  private handle = 0;

  constructor(world: CollisionWorld, reg: Registry, field: NodeField | null) {
    const broken = new Map<number, number>();
    super(world, undefined, ref => broken.has(ref), new VehicleForms());
    this.topples = streetTopples(reg.index);
    this.broken = broken; this.field = field; this.fracture = field ? new TreeFracture(reg, field.forms) : null;
  }

  /** Replays must encounter each still-unconfirmed tree again and pay its work exactly once in that timeline. */
  begin(tick: number, handle: number): void {
    if (handle !== this.handle) { this.broken.clear(); this.pending.clear(); this.forms.clear(); }
    this.handle = handle; this.tick = tick;
    for (const [ref, form] of this.forms) {
      const native = this.world.structs.chunks[Math.floor(ref / 65536)]?.kind[ref & 65535];
      if (form.tick >= tick || tick - form.tick > WAIT_TICKS || native !== form.from) this.forms.delete(ref);
    }
    for (const [ref, at] of this.broken) if (at >= tick || tick - at > WAIT_TICKS) this.broken.delete(ref);
    for (const [ref] of this.pending) if (!this.broken.has(ref) && !this.shown.has(ref)) this.pending.delete(ref);
  }

  /** A later authoritative body without a matching depletion rejects the speculation after a small feed-order grace. */
  acknowledge(tick: number): void {
    for (const [ref, form] of this.forms) if (tick >= form.tick + 3) this.forms.delete(ref);
    for (const [ref, at] of this.broken) if (tick >= at + 3) this.broken.delete(ref);
  }

  /** Reliable authoritative depletion always wins; the rendered/shared field is changed by its ordinary receiver only. */
  confirm(chunk: number, gone: readonly number[], crushed: readonly number[] = gone): void {
    for (const [ref] of this.broken) if (Math.floor(ref / 65536) === chunk && gone.includes(ref & 65535)) this.broken.delete(ref);
    // The body acknowledgement may precede its reliable node packet in this same frame. Preserve the fall when the
    // eventual authoritative packet confirms it, even if acknowledge() already removed the collision-only omission.
    for (const entries of [this.pending, this.shown]) for (const [ref, event] of entries) {
      if (Math.floor(ref / 65536) === chunk && gone.includes(ref & 65535)) event.action = crushed.includes(ref & 65535) ? "confirm" : "revoke";
    }
  }

  /** Collision-only view of this vehicle's current prediction/replay timeline. */
  omits(ref: number): boolean { return this.broken.has(ref); }

  /** Only presentation reads this state. Shared collision/node data is never changed speculatively. */
  hidden(ref: number): boolean { return this.shown.has(ref); }
  /** Consume once after all simulation/replay in a frame. Re-fracturing during replay is not another effect. */
  present(): readonly TreePresentationEvent[] {
    const events = this.presented; events.length = 0;
    for (const [ref, event] of this.shown) if (!this.broken.has(ref)) {
      events.push({ ...event, action: event.action === "confirm" ? "confirm" : "revoke" });
      this.shown.delete(ref); this.pending.delete(ref); this.presentationVersion++;
    }
    for (const [ref] of this.broken) if (!this.shown.has(ref)) {
      const event = this.pending.get(ref); if (!event) continue;
      this.shown.set(ref, event); events.push({ ...event, action: "break" }); this.presentationVersion++;
    }
    for (const [ref] of this.pending) if (!this.broken.has(ref) && !this.shown.has(ref)) this.pending.delete(ref);
    return events;
  }

  breakContact(state: VehicleState, spec: VehicleSpec, hit: VehicleContact): number | null {
    if (hit.reason.startsWith("structure:") && this.forms.size < MOST_PREDICTED) {
      const ref = Number(hit.reason.slice(10)), kind = this.world.structs.chunks[Math.floor(ref / 65536)]?.kind[ref & 65535];
      if (!kind) return null;
      const topple = this.topples.get(this.forms.kind(ref, kind));
      if (!topple) return null;
      return spendImpact(state, spec, hit, energy => {
        if (energy < topple.work) return 0;
        this.forms.set(ref, { from: kind, into: topple.into, tick: this.tick });
        return topple.work;
      });
    }
    if (!this.field || !this.fracture || !hit.reason.startsWith("node:") || this.broken.size >= MOST_PREDICTED) return null;
    const ref = Number(hit.reason.slice(5)), row = this.field.store.chunks[Math.floor(ref / 65536)], form = row?.kind[ref & 65535] ?? 0;
    const impulse = this.fracture.impulse(state, spec, hit, form);
    if (!Number.isFinite(impulse)) return null;
    this.broken.set(ref, this.tick);
    if (!this.shown.has(ref)) {
      const spot = this.spot; this.field.source.at(Math.floor(ref / 65536), ref & 65535, spot);
      this.pending.set(ref, { action: "break", ref, kind: spot.kind, form, x: spot.x, y: spot.y, z: spot.z, yaw: spot.yaw, dx: -hit.nx, dz: -hit.nz, tick: this.tick });
    }
    return this.fracture.apply(state, spec, hit, form, impulse);
  }
}
