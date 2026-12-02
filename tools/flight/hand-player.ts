// Review only: the look-ahead hand pilot (FlightSuitPolicy off) behind the learned players' keys() call, one gate at a time.
import { TICK_RATE } from "../../shared/coords.ts";
import type { BodyKeys, BodyState } from "../../shared/flight/body.ts";
import { Course, GATE_LAND, GATE_PASS } from "../../shared/flight/course.ts";
import { Budget, Crowd, Pilot } from "../../shared/flight/pilot.ts";
import { SuitCraft } from "../../shared/flight/suit.ts";
import type { NativeGoal } from "../../shared/flight/suit-native.ts";
import type { Body } from "../../shared/sim/character.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import { fitted } from "../../server/flight.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";

const reg = coreRegistry(), kind = reg.index.get("core:survivor")!, moves = reg.move[kind]!;
/** Server defaults: FlightStepsPerTick 300, FlightTurnRate 720. */
const STEPS = 300, TURN = Math.max(1, Math.round(((720 / 360) * 65536) / TICK_RATE));

export interface HandCourse { goalKind?: string; stage?: number; radius: number; world: CollisionWorld }

export class HandPlayer {
  private readonly craft = new SuitCraft(moves);
  private readonly gates: Course;
  private readonly pilot: Pilot<BodyState, BodyKeys>;
  private readonly budget = new Budget();
  private readonly crowd = new Crowd();
  private readonly goal = { x: NaN, y: NaN, z: NaN };
  private course: HandCourse | null = null;
  private vy0 = 0;
  private grounded0 = false;

  constructor() {
    this.craft.reach = reg.reach[kind] ?? this.craft.reach;
    this.gates = fitted(new Course(), moves, this.craft);
    this.pilot = new Pilot<BodyState, BodyKeys>(this.craft, this.gates, moves.radius, moves.height);
    this.pilot.fair.turn = TURN;
  }

  get decisions(): number { return this.pilot.counts.decisions; }

  begin(c: HandCourse): void {
    this.course = c;
    this.goal.x = NaN;
    const hf = c.world.hf;
    this.gates.minX = this.gates.minZ = 0;
    this.gates.maxX = hf.sizeX;
    this.gates.maxZ = hf.sizeZ;
  }

  keys(w: CollisionWorld, b: Body, goal: NativeGoal, _pitch: number, tick: number): BodyKeys {
    const c = this.course!;
    if (goal.x !== this.goal.x || goal.y !== this.goal.y || goal.z !== this.goal.z) {
      Object.assign(this.goal, goal);
      const g = this.gates.clear();
      g.loose = false;
      g.touch = true;
      // The original courses have no goal kind: stages 1 to 3 land, 0 and 4 fly through.
      const land = c.goalKind ? c.goalKind === "land" : c.stage !== 0 && c.stage !== 4;
      if (land) g.add(GATE_LAND, goal.x, goal.y, goal.z, 0, 1, 2, 2, c.radius);
      else {
        const dx = goal.x - b.x, dz = goal.z - b.z, d = Math.hypot(dx, dz) || 1;
        g.add(GATE_PASS, goal.x, goal.y + moves.height / 2, goal.z, dx / d, dz / d, c.radius, c.radius, c.radius);
      }
    }
    const now = this.pilot.now;
    now.body.copy(b);
    this.vy0 = b.vy;
    this.grounded0 = b.grounded;
    this.budget.left = this.budget.full = STEPS;
    return this.pilot.tick(w, tick, this.crowd, this.budget);
  }

  after(b: Body, buttons: number): void {
    const now = this.pilot.now;
    now.body.copy(b);
    this.pilot.struck(this.craft.after(now, buttons, this.vy0, this.grounded0));
  }
}
