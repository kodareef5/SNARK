import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { BOARD } from "../../content/vehicles/skateboard.ts";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { B_FOOT_L, B_FOOT_R, HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { createOccupantSeat, poseSeated } from "../../shared/anim/occupant.ts";
import { AnimState, HumanAnim } from "../../shared/anim/pose.ts";
import { soleOffsets } from "../../shared/anim/rider-soles.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { BOARD_ON, BOARD_OFF, BOARD_ON_TICKS, boardOffTicks, ROLL, boardFrom, boardFromX, boardOnTicks } from "../../shared/sim/skate-state.ts";
import { artTest } from "../fixtures/needs-art.ts";

artTest("each boot takes its weight in turn before settling into the riding stance", () => {
  const pack = parsePack(readFileSync(new URL("../../assets/source/core/humans/human-bodies/human-bodies.snpk", import.meta.url)));
  const library = parsePack(readFileSync(new URL("../../assets/source/core/humans/human-clips/human-clips.snpk", import.meta.url)));
  const anim = new HumanAnim(library.clips), state = new AnimState();
  for (const body of ["human_m", "human_f"]) {
    const rig = pack.header.rigs.find(r => r.id === body)!, rest = Float32Array.from(rig.rest);
    const shoes = rig.soles!.find(s => s.mesh.endsWith("/cloth/feet"))!, soles = new Float64Array(6);
    expect(soleOffsets(shoes.points, rest, null, soles)).toBe(true);
    const seat = { ...createOccupantSeat(), role: "skate" as const, definition: BOARD.seats[0]!,
      boardFrom: boardFrom(-.34, 0, 0, 0), skateMove: BOARD_ON, wheelAngle: 0 };
    const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
    const draw = (phase: number) => {
      seat.wheelAngle = phase * Math.PI * 2;
      poseSeated(anim, state, 0, seat, rest, null, pose, solved, undefined, undefined, rest, false, undefined, soles);
      const foot = (bone: number, offset: number) => [solved.pos[bone * 3]! - rest[0]!,
        solved.pos[bone * 3 + 1]! + .935 - rest[1]! + soles[offset]!, solved.pos[bone * 3 + 2]! - rest[2]!];
      return { left: foot(B_FOOT_L, 1), right: foot(B_FOOT_R, 4), hips: pose.root[0]! };
    };
    const start = draw(0), first = draw(.33), transfer = draw(.58), second = draw(.75), settled = draw(.999);
    expect(start.left[1]!).toBeCloseTo(0, 3);
    expect(start.right[1]!).toBeCloseTo(0, 3);
    expect(first.left[1]!).toBeGreaterThan(.19);
    expect(first.hips).toBeLessThan(start.hips - .025);
    for (let k = 0; k < 3; k++) {
      expect(first.right[k]).toBeCloseTo(start.right[k]!, 3);
      expect(transfer.right[k]).toBeCloseTo(start.right[k]!, 3);
      expect(transfer.left[k]).toBeCloseTo(settled.left[k]!, 3);
      expect(second.left[k]).toBeCloseTo(settled.left[k]!, 3);
    }
    expect(transfer.hips).toBeGreaterThan(start.hips + .18);
    expect(second.right[1]!).toBeGreaterThan(.19);
    expect(settled.left[1]).toBeCloseTo(.096, 3);
    expect(settled.right[1]).toBeCloseTo(.096, 3);
    seat.skateMove = ROLL;
    expect(draw(0)).toEqual(settled);
    seat.skateMove = BOARD_OFF;
    for (const brake of [0, 15]) {
      seat.boardFrom = (boardFrom(-.55, 0, 0, 0) | brake << 25) >>> 0;
      const ticks = boardOffTicks(seat.boardFrom);
      const riding = draw(0), trailing = draw(4/ticks), braking = draw(7/ticks);
      const stopped = draw((7 + brake)/ticks), lead = draw((16 + brake)/ticks), standing = draw(.999);
      expect(trailing.right[1]!).toBeGreaterThan(.15);
      for (let k = 0; k < 3; k++) expect(trailing.left[k]).toBeCloseTo(riding.left[k]!, 4);
      expect(braking.right[1]).toBeCloseTo(0, 2);
      for (let k = 0; k < 3; k++) expect(stopped.left[k]).toBeCloseTo(riding.left[k]!, 4);
      expect(lead.left[1]!).toBeGreaterThan(.16);
      expect(lead.right[1]).toBeCloseTo(0, 2);
      expect(standing.hips).toBeLessThan(riding.hips - .3);
      for (const boot of [standing.left, standing.right]) expect(boot[1]).toBeCloseTo(0, 2);
    }
    seat.skateMove = BOARD_ON;
    seat.boardFrom = boardFrom(-.52, 0, 0, 0);
    expect(boardOnTicks(seat.boardFrom)).toBe(BOARD_ON_TICKS);
    const acquired = draw(4 / BOARD_ON_TICKS), onFoot = new Pose(HUMAN_BONES), standing = new Solved(HUMAN_BONES);
    sampleClip(anim.idle!, 0, onFoot); solve(HUMAN, onFoot, standing, rest);
    for (const [boot, bone] of [[acquired.left, B_FOOT_L], [acquired.right, B_FOOT_R]] as const) {
      expect(boot[0]).toBeCloseTo(boardFromX(seat.boardFrom) + standing.pos[bone * 3]!, 2);
      expect(boot[2]).toBeCloseTo(standing.pos[bone * 3 + 2]!, 2);
    }
    seat.skateMove = BOARD_OFF;
    for (const [switched, yaw] of [[false, Math.PI/2], [true, -Math.PI/2]] as const) {
      seat.switched = switched; seat.aimYaw = yaw;
      seat.boardFrom = boardFrom(.55, 0, 0, 0);
      const landed = draw(.999), sin = Math.sin(yaw), cos = Math.cos(yaw);
      for (const [foot, bone] of [[landed.left, B_FOOT_L], [landed.right, B_FOOT_R]] as const) {
        const x = standing.pos[bone*3]!, z = standing.pos[bone*3+2]!;
        expect(foot[0]).toBeCloseTo(.55 + x*cos + z*sin, 2);
        expect(foot[2]).toBeCloseTo(z*cos - x*sin, 2);
      }
    }
  }
});
