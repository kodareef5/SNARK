// A grab closes the chosen hand on the actual rim of the moving deck, with the rider's own arm lengths.
import { quatAxis, quatMul, quatMulConj, quatNlerp, quatRotate, quatUnrotate } from "../math/quat.ts";
import { PI } from "../math/scalar.ts";
import type { SkateMotionState } from "../sim/skate-state.ts";
import { T_CHRIST_AIR, T_MCTWIST, trickOf } from "../sim/skate-tricks.ts";
import type { Pose } from "./clip.ts";
import { B_FINGERTIPS_L, B_FINGERTIPS_R, B_HAND_L, B_HAND_R, B_HEAD, B_NECK, B_SPINE, B_UPPER_ARM_L, B_UPPER_ARM_R, HUMAN, HUMAN_BONES } from "./human.ts";
import { aimBone, toward, twoBone } from "./ik.ts";
import { airDeckRotation, airShoeRotation, DECK_PIVOT_HEIGHT, grabShare, heldDeckOffset } from "./skate-air.ts";
import { solve, Solved } from "./skeleton.ts";

const solved = new Solved(HUMAN_BONES), offset = new Float64Array(3), target = new Float64Array(3);
const deck = new Float64Array(4), palm = new Float64Array(4), swing = new Float64Array(4), upperTurn = new Float64Array(4);
const head = new Float64Array(4), point = new Float64Array(3), chain = new Float64Array(6);

/** The contact is on the rounded rim: the nose and tail are narrower and higher than the waist. */
export function deckGrip(id: number, out: Float64Array): void {
  const row = trickOf(id), tip = Math.abs(row.along) === 1;
  out[0] = id === T_CHRIST_AIR ? -.095 : -(row.across || .13)* (tip ? .062 : .098);
  out[1] = tip ? .120 : .087;
  out[2] = id === T_CHRIST_AIR ? -.045 : row.along*.374;
}

export function fitSkateGrip(move: number, id: number, t: number, state: SkateMotionState, pose: Pose,
  rest: Float32Array, scale: Float32Array | null, anchor: number): void {
  const share = grabShare(move,t,state);
  if (share <= 0) return;
  const christ = id === T_CHRIST_AIR, hand = christ ? -1 : trickOf(id).hand;
  const left = (hand === 1) !== !!state.switched, side = left ? 1 : -1;
  const upper = left ? B_UPPER_ARM_L : B_UPPER_ARM_R, lower = upper+1, wrist = left ? B_HAND_L : B_HAND_R;
  const finger = left ? B_FINGERTIPS_L : B_FINGERTIPS_R, u = upper*3, l = lower*3, w = wrist*3, f = finger*3;
  if (id === T_MCTWIST) airShoeRotation(move,id,t,deck,state);
  else airDeckRotation(move,id,t,deck,state);
  heldDeckOffset(move,id,t,offset,state);
  deckGrip(id,target);
  quatRotate(deck,0,target[0]!,target[1]!-DECK_PIVOT_HEIGHT,state.switched ? -target[2]! : target[2]!,target,0);
  target[0]! += rest[0]!+offset[0]!; target[1]! += rest[1]!-anchor+DECK_PIVOT_HEIGHT+offset[1]!; target[2]! += rest[2]!+offset[2]!;
  solve(HUMAN,pose,solved,rest,scale);
  const p = solved.pos, r = solved.rot;
  quatAxis(palm,0,0,0,1,-side*(PI/2-.12));
  quatMul(palm,0,deck,0,palm,0);
  quatNlerp(palm,0,r,wrist*4,palm,0,share);
  quatUnrotate(r,wrist*4,p[f]!-p[w]!,p[f+1]!-p[w+1]!,p[f+2]!-p[w+2]!,point,0);
  quatRotate(palm,0,point[0]!,point[1]!,point[2]!,point,0);
  const gx = p[w]!+(target[0]!-point[0]!-p[w]!)*share;
  const gy = p[w+1]!+(target[1]!-point[1]!-p[w+1]!)*share;
  const gz = p[w+2]!+(target[2]!-point[2]!-p[w+2]!)*share;
  const a = length(p,u,l), b = length(p,l,w), reach = a+b-.005;
  const dx = gx-p[u]!, dy = gy-p[u+1]!, dz = gz-p[u+2]!;
  if (dx*dx+dy*dy+dz*dz > reach*reach) {
    // Fold the torso only far enough for this rider's arm to reach without stretching.
    const pivot = B_SPINE*3, sx = p[u]!-p[pivot]!, sy = p[u+1]!-p[pivot+1]!, sz = p[u+2]!-p[pivot+2]!;
    const tx = gx-p[pivot]!, ty = gy-p[pivot+1]!, tz = gz-p[pivot+2]!;
    const radius = Math.sqrt(sx*sx+sy*sy+sz*sz), d = Math.sqrt(tx*tx+ty*ty+tz*tz);
    const nx = tx/d, ny = ty/d, nz = tz/d, dot = sx*nx+sy*ny+sz*nz;
    const ax = sx-nx*dot, ay = sy-ny*dot, az = sz-nz*dot, aside = Math.sqrt(ax*ax+ay*ay+az*az);
    const along = Math.min(radius,(radius*radius+d*d-reach*reach)/(2*d));
    const k = Math.sqrt(Math.max(0,radius*radius-along*along))/Math.max(aside,.00001);
    for (let i = 0; i < 4; i++) head[i] = r[B_HEAD*4+i]!;
    aimBone(HUMAN,pose,solved,B_SPINE,sx,sy,sz,nx*along+ax*k,ny*along+ay*k,nz*along+az*k);
    solve(HUMAN,pose,solved,rest,scale);
    quatMulConj(pose.rot,B_HEAD*4,r,B_NECK*4,head,0);
  }
  const ux = p[l]!-p[u]!, uy = p[l+1]!-p[u+1]!, uz = p[l+2]!-p[u+2]!;
  const lx = p[w]!-p[l]!, ly = p[w+1]!-p[l+1]!, lz = p[w+2]!-p[l+2]!;
  if (twoBone(chain,0,p[u]!,p[u+1]!,p[u+2]!,gx,gy,gz,a,b,.40,-.18,side*(state.switched ? -.72 : .72)) < 0) return;
  toward(swing,0,ux,uy,uz,chain[3]!-p[u]!,chain[4]!-p[u+1]!,chain[5]!-p[u+2]!);
  quatMul(upperTurn,0,swing,0,r,upper*4);
  quatMulConj(pose.rot,upper*4,r,HUMAN.parent[upper]!*4,upperTurn,0);
  toward(swing,0,lx,ly,lz,chain[0]!-chain[3]!,chain[1]!-chain[4]!,chain[2]!-chain[5]!);
  quatMul(swing,0,swing,0,r,lower*4);
  quatMulConj(pose.rot,lower*4,upperTurn,0,swing,0);
  quatMulConj(pose.rot,wrist*4,swing,0,palm,0);
}

function length(p: Float32Array, from: number, to: number): number {
  const x = p[to]!-p[from]!, y = p[to+1]!-p[from+1]!, z = p[to+2]!-p[from+2]!;
  return Math.sqrt(x*x+y*y+z*z);
}
