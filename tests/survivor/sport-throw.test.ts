import { expect, test } from "bun:test";
import { ownArms } from "../../client/core/render/own-arms.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { B_FINGERS_L, B_FINGERS_R, B_HAND_L, B_HAND_R, B_LOWER_ARM_L, B_LOWER_ARM_R, B_UPPER_ARM_L, B_UPPER_ARM_R, HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { AnimState, HumanAnim, humanPose } from "../../shared/anim/pose.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { sportCenter } from "../../shared/anim/sport-throw.ts";
import { quatRotate } from "../../shared/math/quat.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { readBody, writeBody } from "../../shared/net/protocol.ts";
import { Body, BTN_MELEE, BTN_PRIMARY, BTN_RELOAD, MF_DOWN, MODE_SWIM, STANCE_CROUCH } from "../../shared/sim/character.ts";
import { cancelSportThrow, quickSportThrow, sportCharge, sportTimings } from "../../shared/sim/sport-action.ts";
import { SPORT_CHEST, SPORT_HEAVE, SPORT_OVERARM, SPORT_UNDERHAND, sportGripOffset } from "../../shared/sim/sport-profile.ts";
import { ACT_COOL, ACT_DRAW, ACT_HOLD, ACT_NONE, ACT_SWING, FISTS, HOLD_THROW, actionOut, stepAction } from "../../shared/sim/weapon.ts";
import { readFileSync } from "node:fs";
import { parsePack } from "../../shared/pack/pack.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const item = reg.index.get("core:basketball")!, weapon = reg.weapon[item]!, ball = weapon.sport!;
const pack = parsePack(readFileSync(new URL("../fixtures/art/human-clips.snpk", import.meta.url)));
const anim = new HumanAnim(pack.clips);

test("a tap and a full windup each release one ball at the grip's marker", () => {
  for (const charge of [0,1]) {
    const b = new Body();
    b.held = item;
    stepAction(b, BTN_PRIMARY, BTN_PRIMARY, weapon);
    const timing = sportTimings(SPORT_CHEST);
    expect(b.act).toBe(ACT_DRAW);
    for (let t = 0; t < charge * timing.draw; t++) stepAction(b, BTN_PRIMARY, 0, weapon);
    expect(sportCharge(b, ball)).toBe(charge);
    stepAction(b, 0, 0, weapon);
    for (let t = 1; t <= timing.release; t++) {
      stepAction(b, 0, 0, weapon);
      expect(actionOut.fire).toBe(t === timing.release);
    }
    expect(actionOut.draw).toBe(charge);
    expect(b.act).toBe(ACT_COOL);
    b.held = 0;
    for (let t = 0; t < timing.recover; t++) {
      stepAction(b, 0, 0, FISTS);
      expect(actionOut.fire).toBe(false);
    }
    expect([b.act,b.sportGrip]).toEqual([ACT_NONE,0]);
  }
});

test("a grip cycles while ready and an interrupt drops the windup", () => {
  const b = new Body();
  b.held = item;
  stepAction(b, BTN_RELOAD, BTN_RELOAD, weapon);
  expect(b.sportGrip).toBe(SPORT_OVERARM + 1);
  stepAction(b, BTN_PRIMARY, BTN_PRIMARY, weapon);
  stepAction(b, BTN_PRIMARY | BTN_RELOAD, BTN_RELOAD, weapon);
  expect(b.sportGrip).toBe(SPORT_OVERARM + 1);
  stepAction(b, BTN_MELEE, BTN_MELEE, weapon);
  expect(b.act).toBe(ACT_NONE);
  expect(quickSportThrow(b, ball)).toBe(true);
  expect(quickSportThrow(b, ball)).toBe(false);
  expect(b.sportPower).toBe(128);
  cancelSportThrow(b);
  expect([b.act,b.sportPower]).toEqual([ACT_NONE,0]);
  b.mflags = MF_DOWN;
  expect(quickSportThrow(b, ball)).toBe(false);
  b.mflags = 0;
  b.mode = MODE_SWIM;
  expect(quickSportThrow(b, ball)).toBe(false);
});

test("the owner and watcher receive the grip and partial release charge", () => {
  const b = new Body();
  b.held = item;
  quickSportThrow(b, ball);
  stepAction(b, 0, 0, weapon);
  const w = new BitWriter(2048), copy = new Body();
  writeBody(w, b);
  readBody(new BitReader(w.bytes()), copy);
  expect([copy.act,copy.actTicks,copy.sportGrip,copy.sportPower]).toEqual([b.act,1,SPORT_CHEST+1,128]);
  const mine = new AnimState(), watcher = new AnimState();
  mine.setAction(b.act, HOLD_THROW, 101-b.actTicks, b.sportGrip, b.sportPower);
  watcher.unpack(mine.pack(), mine.packCue());
  expect([watcher.action,watcher.actionStart,watcher.sportGrip,watcher.sportPower]).toEqual([mine.action,100,b.sportGrip,128]);
});

type Point = [number, number, number];
const sub = (a: Point,b: Point): Point => [a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const unit = (a: Point): Point => { const m = Math.hypot(...a); return [a[0]/m,a[1]/m,a[2]/m]; };
const dot = (a: ArrayLike<number>,b: ArrayLike<number>) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const angle = (a: Point,b: Point) => Math.acos(Math.max(-1,Math.min(1,dot(unit(a),unit(b))))) * 180 / Math.PI;

test("the throwing palms cup the ball with flexed elbows in both views", () => {
  const state = new AnimState(), pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  const at = (b: number): Point => [solved.pos[b*3]!,solved.pos[b*3+1]!,solved.pos[b*3+2]!];
  const right = [B_UPPER_ARM_R,B_LOWER_ARM_R,B_HAND_R,B_FINGERS_R] as const;
  const left = [B_UPPER_ARM_L,B_LOWER_ARM_L,B_HAND_L,B_FINGERS_L] as const;
  for (const style of [SPORT_OVERARM,SPORT_UNDERHAND,SPORT_CHEST,SPORT_HEAVE]) {
    const { release,recover } = sportTimings(style);
    state.sportRadius = [.037,.108,.12,.108][style]!;
    for (const fp of [false,true]) for (const [act,age] of [[ACT_NONE,0],[ACT_HOLD,0],[ACT_SWING,release*.55],[ACT_SWING,release-.1],[ACT_COOL,recover*.3]] as const) {
      const eye = fp ? { y:1.62, ahead:.12, pitch:0 } : undefined, tick = 100+age;
      state.setAction(act,HOLD_THROW,100,style+1,255);
      humanPose(anim,state,tick,pose,null,fp);
      if (eye) ownArms(pose,state,tick,eye.y,eye.ahead,eye.pitch,0,0);
      solve(HUMAN,pose,solved);
      const center: Point = [0,0,0];
      sportCenter(state,tick,center,eye);
      for (const [upper,lower,hand,fingers] of style >= SPORT_CHEST ? [left,right] : [right]) {
        const a=at(upper), b=at(lower), c=at(hand), d=at(fingers), where = `grip ${style}, act ${act}, age ${age}, eye ${fp}, hand ${hand}`;
        const elbow = angle(sub(a,b),sub(c,b)), wrist = angle(sub(c,b),sub(d,c));
        expect(elbow,where).toBeGreaterThan(39);
        expect(elbow,where).toBeLessThan(165);
        expect(wrist,where).toBeLessThan(65);
        if (act === ACT_COOL) continue;
        const normal = new Float64Array(3);
        quatRotate(solved.rot,hand*4,0,-1,0,normal,0);
        expect(dot(normal,unit(sub(center,d))),where).toBeGreaterThan(.62);
        expect(Math.abs(Math.hypot(...sub(center,d)) - state.sportRadius),where).toBeLessThan(.045);
      }
    }
  }
});

test("the standing and crouched hand release at the world's marker", () => {
  for (const [stance,h] of [[0,1.62],[STANCE_CROUCH,1.08]] as const) {
    const st = new AnimState();
    st.stance = stance;
    st.sportRadius = .108;
    for (const style of [SPORT_OVERARM,SPORT_UNDERHAND,SPORT_CHEST,SPORT_HEAVE]) {
      const pos: Point = [0,0,0], marker = sportGripOffset(style,h,st.sportRadius);
      st.setAction(ACT_COOL,HOLD_THROW,100,style+1,255);
      for (const eye of [undefined,{ y:h,ahead:.12,pitch:.31 }]) {
        sportCenter(st,100,pos,eye);
        expect(pos[0]).toBeCloseTo(-marker.right,5);
        expect(pos[1]).toBeCloseTo(marker.up,5);
        expect(pos[2]).toBeCloseTo(marker.forward + (eye?.ahead ?? 0),5);
      }
    }
  }
});

test("the two-hand loads keep a beach ball clear of the aim line", () => {
  for (const [name, style] of [["beach_ball", SPORT_CHEST], ["bowling_ball", SPORT_HEAVE]] as const) {
    const st = new AnimState(), r = reg.sportBall[reg.index.get("core:" + name)!]!.radius;
    st.sportRadius = r;
    st.setAction(ACT_HOLD, HOLD_THROW, 100, style+1, 255);
    const pos: Point = [0,0,0];
    for (const pitch of [-.2,0,.2,.45]) {
      sportCenter(st,100,pos,{ y:1.62, ahead:.12, pitch });
      expect(pos[0]+r).toBeLessThan(-.07);
      expect(pos[2]).toBeGreaterThan(r+.15);
    }
  }
});
