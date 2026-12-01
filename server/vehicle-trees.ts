// Native vehicle impacts spend kinetic energy to fracture wood nodes. The resource lifecycle owns every disappearance.
// A street lamp or pole hit as hard falls the same way: the same account, then its fallen kind swapped in where it stood.
// A city piece is rammed through by the same account: its panes, then one half, at its material's energy (server/city-breaks.ts).
import { streetTopples } from "../shared/content/street.ts";
import { spendImpact } from "../shared/sim/street-impact.ts";
import { CHUNK_SIZE, TICK_DT } from "../shared/coords.ts";
import { Body } from "../shared/sim/character.ts";
import { stepVehicleBody } from "../shared/sim/vehicle-body.ts";
import { TreeFracture } from "../shared/sim/vehicle-tree.ts";
import { isWheelVehicle, type VehicleContact, type VehicleSpec, type VehicleState } from "../shared/sim/vehicle.ts";
import { StaticVehicleWorld } from "../shared/world/vehicle.ts";
import type { CityBreaks } from "./city-breaks.ts";
import type { EntityRecord } from "./records.ts";
import { VehicleNodeCache } from "./vehicle-node-cache.ts";
import type { Harvest } from "./harvest.ts";
import type { ServerWorld } from "./world.ts";

export class VehicleTrees extends StaticVehicleWorld {
  private readonly forest: { harvest: Harvest; fracture: TreeFracture; nodes: VehicleNodeCache } | null;
  private readonly authority: ServerWorld;
  private readonly sleeping = new Body();
  /** A street piece a car can knock down, by its kind: the kind it falls as and the work its foot takes. */
  private readonly topples: ReturnType<typeof streetTopples>;
  /** What a city piece does when rammed, and who drives the car being stepped (null for one that rolls by itself). */
  private readonly city: CityBreaks | null;
  private readonly driver: () => EntityRecord | null;
  constructor(authority: ServerWorld, harvest: Harvest | null, city: CityBreaks | null = null, driver: () => EntityRecord | null = () => null) {
    super(authority); this.authority = authority;
    this.city = city; this.driver = driver;
    this.forest = harvest ? { harvest, fracture: new TreeFracture(authority.reg, harvest.field.forms), nodes: new VehicleNodeCache(harvest.field.source) } : null;
    this.topples = streetTopples(authority.reg.index);
  }

  /** Cold nodes are retained only for the swept neighbourhood of this wheel step, then released symmetrically. */
  readonly step: typeof stepVehicleBody = (world, body, moveX, moveZ, buttons, definition, dt = TICK_DT, yaw = body.yaw, pilot = true, _environment, pitch = 0) => {
    if (!isWheelVehicle(definition)) { stepVehicleBody(world, body, moveX, moveZ, buttons, definition, dt, yaw, pilot, undefined, pitch); return; }
    if (!this.forest) { stepVehicleBody(world, body, moveX, moveZ, buttons, definition, dt, yaw, pilot, this); return; }
    const { harvest, nodes, fracture } = this.forest;
    // A sleeping chassis' support heartbeat tests terrain/structures, without filling cold forest chunks.
    const still = !pilot && moveX === 0 && moveZ === 0 && body.grounded && body.vx === 0 && body.vz === 0 &&
      Math.abs(body.vy) < .001 && Math.abs(body.vehicleYawRate) < .001 && Math.abs(body.vehiclePitchRate) < .001 &&
      Math.abs(body.vehicleRollRate) < .001 && Math.abs(body.vehicleRideVelocity) < .001;
    if (still) {
      this.sleeping.copy(body); stepVehicleBody(world, body, moveX, moveZ, buttons, definition, dt, yaw, pilot);
      if (body.grounded && body.x === this.sleeping.x && body.y === this.sleeping.y && body.z === this.sleeping.z) return;
      // A removed support or a car perched on cold wood may wake. Re-run that heartbeat with the native node view.
      body.copy(this.sleeping);
    }
    nodes.begin(this.authority.tick, this.authority.hf.changes.length);
    const dims = this.authority.dims, reach = Math.hypot(definition.spec.halfWidth, definition.spec.halfLength, definition.spec.height) + fracture.reach + 1;
    const endX = body.x + body.vx * dt, endZ = body.z + body.vz * dt;
    const minX = Math.max(0, Math.floor((Math.min(body.x, endX) - reach) / CHUNK_SIZE));
    const maxX = Math.min(dims.chunksX - 1, Math.floor((Math.max(body.x, endX) + reach) / CHUNK_SIZE));
    const minZ = Math.max(0, Math.floor((Math.min(body.z, endZ) - reach) / CHUNK_SIZE));
    const maxZ = Math.min(dims.chunksZ - 1, Math.floor((Math.max(body.z, endZ) + reach) / CHUNK_SIZE));
    for (let z = minZ; z <= maxZ; z++) for (let x = minX; x <= maxX; x++) harvest.retain(z * dims.chunksX + x, 0, 1, nodes);
    try { stepVehicleBody(world, body, moveX, moveZ, buttons, definition, dt, yaw, pilot, this); }
    finally { for (let z = minZ; z <= maxZ; z++) for (let x = minX; x <= maxX; x++) harvest.retain(z * dims.chunksX + x, 0, -1); }
  };

  breakContact(state: VehicleState, spec: VehicleSpec, hit: VehicleContact): number | null {
    if (hit.reason.startsWith("structure:")) return this.topple(state, spec, hit);
    if (!this.forest || !hit.reason.startsWith("node:") || hit.x === undefined || hit.y === undefined || hit.z === undefined) return null;
    const ref = Number(hit.reason.slice(5)), chunk = Math.floor(ref / 65536), index = ref & 65535;
    const { harvest, fracture } = this.forest;
    const field = harvest.field, row = field.store.chunks[chunk], form = row?.kind[index] ?? 0;
    if (harvest.crushed(chunk, index)) return null;
    const impulse = fracture.impulse(state, spec, hit, form);
    if (!Number.isFinite(impulse) || !harvest.breakTree(chunk, index)) return null;
    return fracture.apply(state, spec, hit, form, impulse);
  }

  /**
   * A lamp or a pole hit hard enough falls: its foot's work out of the impact as a trunk's, then its fallen kind in its
   * place. A city piece takes what ramming through it takes, if the impact has it, and is breached or opened.
   */
  private topple(state: VehicleState, spec: VehicleSpec, hit: VehicleContact): number | null {
    if (hit.x === undefined || hit.y === undefined || hit.z === undefined) return null;
    const ref = Number(hit.reason.slice(10)), structs = this.authority.structs;
    const t = this.topples.get(structs.chunks[Math.floor(ref / 65536)]?.kind[ref & 65535] ?? 0);
    const city = t ? null : this.city;
    if (!t && !city) return null;
    return spendImpact(state, spec, hit, energy => {
      if (t) return energy >= t.work && structs.swap(ref, t.into) ? t.work : 0;
      return city!.ram(this.driver(), ref, energy, hit.x!, hit.y!, hit.z!);
    });
  }
}
