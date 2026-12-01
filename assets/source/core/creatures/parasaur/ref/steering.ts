// Camera follows the animal while its native pose turns over a fixed ground grid.
import { advanceCreature, creatureFootfallDomain, FOOTFALL_NONE, poseCreatureOn, type CreatureAnim } from "../../../../../../shared/anim/creature.ts";
import { PLANT_DROP, PLANT_EASE, PLANT_HOLD, Planted, plantTable } from "../../../../../../client/core/render/planted.ts";
import { solve } from "../../../../../../shared/anim/skeleton.ts";
import { Gait } from "../../../../../../shared/anim/gait.ts";
import { AnimState, turnSteps } from "../../../../../../shared/anim/pose.ts";
import { quatAxis, quatMul } from "../../../../../../shared/math/quat.ts";
import type { MoveParams } from "../../../../../../shared/sim/character.ts";

export class SteeringShot {
  readonly gait = new Gait();
  readonly state = new AnimState();
  private readonly rotation = new Float64Array(4);
  private steps = 0;
  private readonly planted = new Planted();
  x = 0;
  z = 0;
  yaw = 0;

  private readonly anim: CreatureAnim;
  private readonly move: MoveParams;

  constructor(anim: CreatureAnim, move: MoveParams) {
    this.anim = anim;
    this.move = move;
    this.state.grounded = true;
  }

  pose(name: string, frame: number): void {
    const sign = name.endsWith("right") ? -1 : 1;
    const moving = name.startsWith("corner");
    const sprint = name.startsWith("corner_run");
    const speed = moving ? this.move.walkSpeed * (sprint ? this.move.sprintMul : 1) : 0;
    const rate = this.move.turnRate;
    const elapsed = frame - 16;
    const u = Math.max(0, Math.min(1, elapsed / 39));
    const angle = moving ? rate * (2 * Math.PI / 65536) * Math.max(0, Math.min(40, elapsed)) : Math.PI / 2 * u * u * (3 - 2 * u);
    const yaw = sign * angle;
    const delta = yaw - this.yaw;
    this.x += Math.sin(yaw - delta / 2) * speed / 30;
    this.z += Math.cos(yaw - delta / 2) * speed / 30;
    this.steps = turnSteps(Math.round(delta * 65536 / (2 * Math.PI)), rate, this.steps);
    this.yaw = yaw;
    const st = this.state;
    st.setMotion(speed * Math.sin(yaw), speed * Math.cos(yaw), yaw, 0);
    st.setTurn(this.steps);
    const tick = frame + 16;
    advanceCreature(this.anim, this.gait, st, tick, this.x, this.z, yaw, 1);
    poseCreatureOn(this.anim, st, tick, null, this.x, 0, this.z, yaw, 1, this.gait);
    const rig = this.anim.rig, legs = plantTable(rig, rig.planted);
    if (legs) {
      const mode = creatureFootfallDomain(this.anim, st, tick) === FOOTFALL_NONE ? PLANT_DROP : st.speed ? PLANT_EASE : PLANT_HOLD;
      this.planted.turn(legs, yaw, tick, mode);
      if (this.planted.fit(legs, rig, rig.a, rig.solved, 0)) solve(rig, rig.a, rig.solved);
    }
    const { rot, pos } = rig.solved;
    const sn = Math.sin(yaw), cs = Math.cos(yaw);
    quatAxis(this.rotation, 0, 0, 1, 0, yaw);
    for (let b = 0; b < this.anim.rig.bones; b++) {
      const x = pos[b*3]!, z = pos[b*3+2]!;
      pos[b*3] = cs*x + sn*z;
      pos[b*3+2] = cs*z - sn*x;
      quatMul(rot, b*4, this.rotation, 0, rot, b*4);
    }
  }
}
