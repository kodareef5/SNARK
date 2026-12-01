import { expect, test } from "bun:test";
import { NO_CLIPS, Pose } from "../../shared/anim/clip.ts";
import { B_FINGERTIPS_L, B_FINGERTIPS_R, B_FOOT_L, B_FOOT_R, B_HAND_L, B_HEAD, B_HIPS, B_LOWER_LEG_L, B_LOWER_LEG_R, B_TOE_L, B_TOE_R, B_UPPER_LEG_L, B_UPPER_LEG_R, HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { createMountMotion, mountOrigin, mountPose } from "../../shared/anim/mount.ts";
import { BOARD } from "../../content/vehicles/skateboard.ts";
import { createOccupantSeat, poseSeated, type OccupantSeat } from "../../shared/anim/occupant.ts";
import { AnimState, HumanAnim } from "../../shared/anim/pose.ts";
import { SkateBlend } from "../../shared/anim/skate-rig.ts";
import { readFileSync } from "node:fs";
import { parsePack } from "../../shared/pack/pack.ts";
import { soleOffsets } from "../../shared/anim/rider-soles.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { skateDeckRotation } from "../../shared/anim/skate.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { quatRotate, quatUnrotate } from "../../shared/math/quat.ts";
import { TAU } from "../../shared/math/scalar.ts";
import { FLIP, GRAB, OLLIE, PUSH, ROLL, SPECIAL } from "../../shared/sim/skate-state.ts";
import { PUSH_TICKS, PUSH_TOUCH, pushToeOff } from "../../shared/sim/skate-stroke.ts";
import { vehicleRotation } from "../../shared/sim/vehicle-frame.ts";
import { T_HEELFLIP, T_INDY, T_KICKFLIP, T_MCTWIST, T_MELON } from "../../shared/sim/skate-tricks.ts";

const motion = createMountMotion(), anim = new HumanAnim(NO_CLIPS), state = new AnimState();
function joints(move: number, phase: number, switched = false, trick = 0, crouch = 0) {
  const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  const seat = { ...createOccupantSeat(), role: "skate" as const, driver: true, skateMove: move, skateTrick: trick, skateSpeed: 2.4, wheelAngle: phase*TAU, switched, crouch };
  poseSeated(anim, state, 0, seat, HUMAN.rest, null, pose, solved);
  return solved;
}

test("a push turns toward travel and strokes on the toe side of the board", () => {
  const start = joints(PUSH,0), lift = joints(PUSH,3/PUSH_TICKS), touch = joints(PUSH,PUSH_TOUCH/PUSH_TICKS);
  const drive = joints(PUSH,13/PUSH_TICKS), trail = joints(PUSH,17/PUSH_TICKS), finish = joints(PUSH,.999);
  const front = B_FOOT_L*3, back = B_FOOT_R*3;
  for (const frame of [lift,touch,drive,trail,finish]) for (let k = 0; k < 3; k++) {
    expect(frame.pos[front+k]).toBeCloseTo(start.pos[front+k]!, 5);
  }
  expect(lift.pos[back+1]!).toBeGreaterThan(start.pos[back+1]!+.07);
  expect(touch.pos[back]!).toBeLessThan(-.20);
  expect(start.pos[back+1]!-touch.pos[back+1]!).toBeGreaterThan(.085);
  expect(touch.pos[back+2]!-drive.pos[back+2]!).toBeGreaterThan(.45);
  expect(trail.pos[back+1]!).toBeGreaterThan(touch.pos[back+1]!+.14);
  const knees = [0,1,2].map(k => touch.pos[B_LOWER_LEG_L*3+k]!-touch.pos[B_LOWER_LEG_R*3+k]!);
  expect(Math.hypot(...knees)).toBeGreaterThan(.14);
  const forward = new Float64Array(3);
  quatRotate(touch.rot,B_FOOT_R*4,0,0,1,forward,0);
  expect(forward[2]!).toBeGreaterThan(.99);
  quatRotate(drive.rot,B_FOOT_R*4,0,0,1,forward,0);
  expect(forward[1]!).toBeLessThan(-.30);
  quatRotate(drive.rot,B_TOE_R*4,0,0,1,forward,0);
  expect(Math.abs(forward[1]!)).toBeLessThan(.005);
  expect(drive.pos[1]!).toBeLessThan(start.pos[1]!-.14);
  for (let k = 0; k < 3; k++) expect(finish.pos[back+k]).toBeCloseTo(start.pos[back+k]!, 3);
});

test("charging a jump keeps the push foot planted through the drive", () => {
  const at = 10/PUSH_TICKS, ordinary = joints(PUSH,at), charged = joints(PUSH,at,false,0,1);
  expect(charged.pos[B_HIPS*3+1]!).toBeLessThan(ordinary.pos[B_HIPS*3+1]!);
  for (const bone of [B_FOOT_L,B_TOE_R]) for (let k = 0; k < 3; k++) {
    expect(charged.pos[bone*3+k]).toBeCloseTo(ordinary.pos[bone*3+k]!,5);
  }
  const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  mountPose(motion,{role:"skate",tick:10,startTick:0,durationTicks:PUSH_TICKS,skateMove:PUSH,
    skateSpeed:2.4,skatePhase:at*TAU},pose);
  solve(HUMAN,pose,solved);
  expect(solved.pos[B_FOOT_R*3]!).toBeLessThan(-.21);
});

test("the pushing toe holds the road under an accelerating and banking board", () => {
  const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES), q = new Float64Array(4);
  for (const switched of [false,true]) {
    const history = new SkateBlend(), road = new Float64Array(3);
    const seat = { ...createOccupantSeat(), role: "skate" as const, driver: true, skateMove: PUSH,
      definition: BOARD.seats[0]!, groundPitch: 0, groundRoll: 0, skateSpeed: 2, switched };
    const toe = (switched ? B_TOE_L : B_TOE_R)*3, front = (switched ? B_FOOT_R : B_FOOT_L)*3;
    const result = (tick: number) => {
      seat.wheelAngle = tick*TAU/PUSH_TICKS;
      seat.yaw = (switched ? Math.PI : 0)+(tick-6)*.014;
      seat.roll = (tick-6)*.022;
      vehicleRotation(seat,q);
      quatRotate(q,0,0,seat.definition.anchor[1],0,road,0);
      seat.x = 11+tick*.016+road[0]!; seat.y = road[1]!; seat.z = 20+.065*tick+.001*tick*tick+road[2]!;
      seat.skateSpeed = 1.95+.06*tick;
      poseSeated(anim,state,tick,seat,HUMAN.rest,null,pose,solved,motion,undefined,HUMAN.rest,false,history);
      quatRotate(q,0,solved.pos[toe]!-HUMAN.rest[0]!,solved.pos[toe+1]!-HUMAN.rest[1]!,solved.pos[toe+2]!-HUMAN.rest[2]!,road,0);
      road[0]! += seat.x; road[1]! += seat.y; road[2]! += seat.z;
    };
    result(4); result(PUSH_TOUCH);
    const planted = road.slice(), board = solved.pos.slice(front,front+3);
    result(7.5); result(10.25); result(12);
    expect(pushToeOff(seat.skateSpeed)).toBeGreaterThan(12);
    for (let k = 0; k < 3; k++) {
      expect(road[k]).toBeCloseTo(planted[k]!,4);
      expect(solved.pos[front+k]).toBeCloseTo(board[k]!,5);
    }
  }
});

test("a melon reaches the heel edge and an indy reaches the toe edge", () => {
  const origin = new Float64Array(3), q = new Float64Array(4), shift = new Float64Array(3), tip = new Float64Array(3);
  for (const [id, hand, edge] of [[T_MELON,B_FINGERTIPS_L,1],[T_INDY,B_FINGERTIPS_R,-1]] as const) {
    const grabbed = joints(GRAB,.99,false,id);
    mountOrigin(grabbed,[0,.935,0],[0,0,0,1],origin,HUMAN.rest);
    skateDeckRotation(GRAB,id,.99*TAU,q,undefined,shift);
    const f = hand*3;
    quatUnrotate(q,0,grabbed.pos[f]!+origin[0]!-shift[0]!,grabbed.pos[f+1]!+origin[1]!-shift[1]!-.08,
      grabbed.pos[f+2]!+origin[2]!-shift[2]!,tip,0);
    expect(tip[0]).toBeCloseTo(edge*.098,4);
    expect(tip[1]!+.08).toBeCloseTo(.087,4);
    expect(tip[2]).toBeCloseTo(0,4);
  }
});

test("a kickflip turns the deck about its length one way and a heelflip the other", () => {
  const kick = new Float64Array(4), heel = new Float64Array(4);
  skateDeckRotation(FLIP, T_KICKFLIP, .25*TAU, kick);
  skateDeckRotation(FLIP, T_HEELFLIP, .25*TAU, heel);
  const edge = new Float64Array(3);
  quatRotate(kick,0,0,1,0,edge,0);
  expect(edge[0]!).toBeLessThan(-.65);
  quatRotate(heel,0,0,1,0,edge,0);
  expect(edge[0]!).toBeGreaterThan(.65);
  // A wrapped observer phase gives the same turn.
  const wrapped = new Float64Array(4);
  skateDeckRotation(FLIP, T_KICKFLIP, -.75*TAU, wrapped);
  for (let i = 0; i < 4; i++) expect(wrapped[i]).toBeCloseTo(kick[i]!, 5);
});

test("the ollie levels at the apex and absorbs a faster landing more deeply", () => {
  const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  const seat: OccupantSeat = { ...createOccupantSeat(), role:"skate" as const, driver:true, skateMove:OLLIE, skateAir:.14,
    skatePop:5.8, wheelAngle:.999*TAU, skateLanding:0, skateImpact:0 };
  const draw = () => poseSeated(anim,state,0,seat,HUMAN.rest,null,pose,solved);
  const lead = B_FOOT_L*3+1, rear = B_FOOT_R*3+1;
  draw();
  expect(solved.pos[lead]!-solved.pos[rear]!).toBeGreaterThan(.14);
  seat.skateAir = .52; draw();
  const apex = solved.pos[1]!;
  expect(Math.abs(solved.pos[lead]!-solved.pos[rear]!)).toBeLessThan(.045);
  seat.skateAir = .94; draw();
  expect(solved.pos[1]!-apex).toBeGreaterThan(.15);
  seat.skateMove = ROLL; seat.skateLanding = .8; seat.skateImpact = 3; draw();
  const soft = solved.pos[1]!, feet = [solved.pos[lead]!,solved.pos[rear]!];
  seat.skateImpact = 8; draw();
  expect(solved.pos[1]!).toBeLessThan(soft-.10);
  expect(solved.pos[lead]).toBeCloseTo(feet[0]!,5);
  expect(solved.pos[rear]).toBeCloseTo(feet[1]!,5);
});

test("rolling off a lip tucks in flight and keeps both feet against the deck", () => {
  const seat = { ...createOccupantSeat(), role: "skate" as const, skateMove: ROLL, skateAir: .5, skatePop: 1 };
  const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  const draw = () => poseSeated(anim,state,0,seat,HUMAN.rest,null,pose,solved);
  draw();
  const smallDrop = solved.pos[B_HIPS*3+1]!;
  seat.skatePop = 6;
  draw();
  expect(smallDrop-solved.pos[B_HIPS*3+1]!).toBeGreaterThan(.035);
  expect(Math.abs(solved.pos[B_FOOT_L*3+1]!-solved.pos[B_FOOT_R*3+1]!)).toBeLessThan(.055);
});

test("the camera and mount both follow the inverted McTwist rider", () => {
  const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES), mounted = new Solved(HUMAN_BONES);
  const seat = { ...createOccupantSeat(), role: "skate" as const, skateMove: SPECIAL, skateTrick: T_MCTWIST,
    skateAir: .55, skatePop: 5.5, wheelAngle: .48*TAU, switched: true };
  poseSeated(anim,state,0,seat,HUMAN.rest,null,pose,solved);
  const expected = solved.pos.slice(B_HEAD*3,B_HEAD*3+3);
  expect(expected[1]!).toBeLessThan(solved.pos[B_FOOT_R*3+1]!-.24);
  poseSeated(anim,state,0,seat,HUMAN.rest,null,pose,solved,undefined,undefined,HUMAN.rest,true);
  mountPose(motion,{ ...seat, tick: 0, startTick: 0, durationTicks: 1, skatePhase: seat.wheelAngle },pose);
  solve(HUMAN,pose,mounted);
  for (let k = 0; k < 3; k++) {
    expect(solved.pos[B_HEAD*3+k]).toBeCloseTo(expected[k]!,4);
    expect(mounted.pos[B_HEAD*3+k]).toBeCloseTo(expected[k]!,4);
  }
});

test("a held pop crouches the rider and riding switch plants the opposite foot", () => {
  const ride = joints(ROLL, 0), crouched = joints(ROLL, 0, false, 0, 1);
  expect(crouched.pos[B_HIPS*3+1]!).toBeLessThan(ride.pos[B_HIPS*3+1]! - .15);
  const switchRide = joints(ROLL, 0, true), push = joints(PUSH, .625, true);
  for (let axis = 0; axis < 3; axis++) {
    expect(push.pos[B_FOOT_R*3+axis]).toBeCloseTo(switchRide.pos[B_FOOT_R*3+axis]!, 4);
  }
  expect(push.pos[B_FOOT_L*3]!).toBeLessThan(switchRide.pos[B_FOOT_L*3]! - .17);
  expect(push.pos[B_FOOT_L*3+2]!).toBeGreaterThan(switchRide.pos[B_FOOT_L*3+2]! + .08);
});

test("a change of move crosses the ankle targets before fitting the knees", () => {
  const history = new SkateBlend(), pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  const seat = { ...createOccupantSeat(), role: "skate" as const, driver: true, skateMove: ROLL, wheelAngle: 0 };
  const draw = (tick: number) => poseSeated(anim, state, tick, seat, HUMAN.rest, null, pose, solved, motion, undefined, HUMAN.rest, false, history);
  draw(0);
  const front = solved.pos.slice(B_FOOT_L*3, B_FOOT_L*3+3), back = solved.pos[B_FOOT_R*3]!;
  seat.skateMove = PUSH; seat.wheelAngle = .625*TAU;
  draw(1); expect(solved.pos[B_FOOT_R*3]).toBeCloseTo(back, 5);
  draw(2); const mid = solved.pos[B_FOOT_R*3]!;
  expect(mid).toBeLessThan(back-.01);
  draw(5); expect(solved.pos[B_FOOT_R*3]!).toBeLessThan(mid-.08);
  for (let k = 0; k < 3; k++) expect(solved.pos[B_FOOT_L*3+k]).toBeCloseTo(front[k]!, 5);
});

artTest("a carving rider loads the inside leg with both boot soles on the deck", () => {
  const pack = parsePack(readFileSync(new URL("../../assets/source/core/humans/human-bodies/human-bodies.snpk", import.meta.url)));
  const rig = pack.header.rigs.find(r => r.id === "human_f")!, rest = Float32Array.from(rig.rest);
  const boots = rig.soles!.find(s => s.mesh.endsWith("/cloth/feet"))!, soles = new Float64Array(6);
  expect(soleOffsets(boots.points, rest, null, soles)).toBe(true);
  const seat = { ...createOccupantSeat(), role: "skate" as const, driver: true, definition: BOARD.seats[0]!, steer: 0 };
  const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  const draw = () => poseSeated(anim, state, 0, seat, rest, null, pose, solved, motion, undefined, rest, false, undefined, soles);
  draw();
  const straight = solved.pos.slice();
  seat.steer = 1; seat.roll = -.18;
  draw();
  expect(solved.pos[0]!).toBeGreaterThan(straight[0]!+.04);
  expect(solved.pos[1]!).toBeLessThan(straight[1]!-.025);
  const lateral = new Float64Array(3);
  for (const thigh of [B_UPPER_LEG_L, B_UPPER_LEG_R]) {
    const shin = thigh+1, foot = shin+1, side = thigh === B_UPPER_LEG_L ? 0 : 3;
    const at = foot*3, heel = solved.pos[at+1]! + .935 - rest[1]! + soles[side+1]!;
    expect(Math.abs(heel-.093)).toBeLessThan(.01);
    for (let k = 0; k < 3; k++) expect(solved.pos[at+k]).toBeCloseTo(straight[at+k]!, 4);
    for (const bone of [thigh, shin]) {
      const axis = [0,1,2].map(k => rest[(bone+1)*3+k]!-rest[bone*3+k]!);
      const norm = Math.hypot(...axis), q = bone*4;
      const twist = 2*Math.atan2(Math.abs((pose.rot[q]!*axis[0]!+pose.rot[q+1]!*axis[1]!+pose.rot[q+2]!*axis[2]!)/norm), Math.abs(pose.rot[q+3]!));
      expect(twist*360/TAU).toBeLessThan(bone === thigh ? 35 : 10);
    }
    quatRotate(solved.rot, thigh*4, 1, 0, 0, lateral, 0);
    const dx = solved.pos[at]!-solved.pos[shin*3]!, dy = solved.pos[at+1]!-solved.pos[shin*3+1]!, dz = solved.pos[at+2]!-solved.pos[shin*3+2]!;
    const outside = Math.abs(dx*lateral[0]!+dy*lateral[1]!+dz*lateral[2]!)/Math.hypot(dx,dy,dz);
    expect(outside).toBeLessThan(Math.sin(5*TAU/360));
  }
});

artTest("cached coasting agrees with fresh leg and body fits after a look change", () => {
  const body = parsePack(readFileSync(new URL("../../assets/source/core/humans/human-bodies/human-bodies.snpk", import.meta.url)));
  const rig = body.header.rigs.find(r => r.id === "human_m")!, rest = Float32Array.from(rig.rest);
  const shoes = rig.soles!.find(s => s.mesh.endsWith("/cloth/feet"))!, soles = new Float64Array(6);
  const scale = Float32Array.from({ length: HUMAN_BONES*3 }, (_, k) => .94+(k%7)*.02);
  const history = new SkateBlend(), cached = new Pose(HUMAN_BONES), fresh = new Pose(HUMAN_BONES);
  const bound = new Solved(HUMAN_BONES), rebuilt = new Solved(HUMAN_BONES), direct = new Solved(HUMAN_BONES);
  const seat = { ...createOccupantSeat(), role: "skate" as const, driver: true, steer: .5, definition: BOARD.seats[0]! };
  const check = () => {
    expect(soleOffsets(shoes.points, rest, scale, soles)).toBe(true);
    poseSeated(anim, state, 0, seat, rest, scale, cached, bound, motion, undefined, rest, false, history, soles);
    poseSeated(anim, state, 0, seat, rest, scale, fresh, direct, motion, undefined, rest, false, undefined, soles);
    solve(HUMAN, cached, rebuilt, rest, scale);
    expect(bound.pos).toEqual(rebuilt.pos);
    expect(bound.rot).toEqual(rebuilt.rot);
    for (let k = B_UPPER_LEG_L*4; k < (B_FOOT_R+1)*4; k++) expect(cached.rot[k]).toBeCloseTo(fresh.rot[k]!, 6);
    for (const foot of [B_FOOT_L, B_FOOT_R]) for (let k = 0; k < 3; k++) {
      expect(bound.pos[foot*3+k]).toBeCloseTo(direct.pos[foot*3+k]!, 6);
    }
  };
  check();
  const first = bound.pos[B_HAND_L*3+1]!;
  scale.fill(1.04);
  history.reset();
  check();
  expect(Math.abs(bound.pos[B_HAND_L*3+1]!-first)).toBeGreaterThan(.001);
  seat.steer = -.75; seat.switched = true;
  check();
});

artTest("the captured upper body eases in when the skate bank arrives", () => {
  const data = parsePack(readFileSync(new URL("../../assets/source/core/humans/human-skate/human-skate.snpk", import.meta.url)));
  const live = new HumanAnim(NO_CLIPS), history = new SkateBlend(), pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  const seat = { ...createOccupantSeat(), role: "skate" as const, driver: true, steer: -1 };
  const draw = (tick: number) => poseSeated(live, state, tick, seat, HUMAN.rest, null, pose, solved, motion, undefined, HUMAN.rest, false, history);
  draw(0);
  const before = solved.pos.slice();
  live.addSkate(data.clips);
  expect(live.skateCoast && live.skateCarveLeft && live.skateCarveRight).toBeTruthy();
  draw(1);
  const wrist = B_HAND_L*3;
  for (let k = 0; k < 3; k++) expect(solved.pos[wrist+k]).toBeCloseTo(before[wrist+k]!, 6);
  draw(5);
  const recorded = solved.pos.slice();
  expect(Math.hypot(...[0,1,2].map(k => before[wrist+k]!-recorded[wrist+k]!))).toBeGreaterThan(.04);
  for (const foot of [B_FOOT_L, B_FOOT_R]) for (let k = 0; k < 3; k++) {
    expect(recorded[foot*3+k]).toBeCloseTo(before[foot*3+k]!, 5);
  }
});

test("the upper body balances over distance and holds still when parked", () => {
  const history = new SkateBlend(), pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  const seat = { ...createOccupantSeat(), role: "skate" as const, driver: true };
  const draw = (tick: number) => poseSeated(anim, state, tick, seat, HUMAN.rest, null, pose, solved, motion, undefined, HUMAN.rest, false, history);
  draw(0);
  const parked = solved.pos.slice();
  draw(6);
  expect(solved.pos).toEqual(parked);
  history.speed = 4;
  draw(12);
  const wrist = B_HAND_L*3, travel = Math.hypot(...[0,1,2].map(k => solved.pos[wrist+k]!-parked[wrist+k]!));
  expect(travel).toBeGreaterThan(.004);
  expect(travel).toBeLessThan(.04);
  for (const foot of [B_FOOT_L, B_FOOT_R]) for (let k = 0; k < 3; k++) {
    expect(solved.pos[foot*3+k]).toBeCloseTo(parked[foot*3+k]!, 5);
  }
});
