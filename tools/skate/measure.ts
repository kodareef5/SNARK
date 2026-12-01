// Measures the live occupant pose on the shipped feet and the finest deck triangles.
import { readFileSync } from "node:fs";
import { writeBones } from "../../client/core/render/characters.ts";
import { BONE_FLOATS } from "../../client/core/render/packet.ts";
import { BOARD } from "../../content/vehicles/skateboard.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { B_TOE_L, B_TOE_R, HUMAN_BONES, HUMAN_PLANT } from "../../shared/anim/human.ts";
import { defaultLook, lookScales, LOOK_SEX } from "../../shared/anim/look.ts";
import { createOccupantSeat, poseSeated, seatOrigin } from "../../shared/anim/occupant.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { soleOffsets } from "../../shared/anim/rider-soles.ts";
import { SkateBlend } from "../../shared/anim/skate-rig.ts";
import { Solved } from "../../shared/anim/skeleton.ts";
import { quatRotate } from "../../shared/math/quat.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { Body } from "../../shared/sim/character.ts";
import { ROLL, SkateState } from "../../shared/sim/skate-state.ts";
import { PUSH_TICKS, PUSH_TOUCH, pushToeOff } from "../../shared/sim/skate-stroke.ts";
import { stepVehicleBody } from "../../shared/sim/vehicle-body.ts";
import { flatWorld } from "../../tests/fixtures/world.ts";
import { coreAnim } from "../../tests/fixtures/pack.ts";
import { skin } from "../art/measure.ts";
import { unpackMeshes, type SourceLod } from "../pack/write.ts";

type Vec = [number, number, number];
const degrees = 180 / Math.PI;
const boardRotation = new Float64Array([0, 0, 0, 1]);
const projected = new Float64Array(3);
function delta(a: Float32Array, end: number, start: number): Vec {
  return [a[end*3]!-a[start*3]!, a[end*3+1]!-a[start*3+1]!, a[end*3+2]!-a[start*3+2]!];
}
function unit([x,y,z]: Vec): Vec {
  const length = Math.hypot(x,y,z);
  if (!length) throw new Error("Zero bone axis");
  return [x/length,y/length,z/length];
}
function twist(pose: Pose, rest: Float32Array, bone: number, child: number): number {
  const [x,y,z] = unit(delta(rest,child,bone)), q = bone*4;
  const angle = 2*Math.atan2(x*pose.rot[q]! + y*pose.rot[q+1]! + z*pose.rot[q+2]!, pose.rot[q+3]!);
  return degrees*Math.abs(Math.atan2(Math.sin(angle),Math.cos(angle)));
}
function hinge(solved: Solved, rest: Float32Array, hip: number, knee: number, ankle: number): number {
  const [x,y,z] = unit(delta(rest,knee,hip));
  const axis = unit([1-x*x,-x*y,-x*z]);
  quatRotate(solved.rot, hip*4, ...axis, projected, 0);
  const [a,b,c] = delta(solved.pos,knee,hip), [d,e,f] = delta(solved.pos,ankle,knee);
  const normal = unit([b*f-c*e,c*d-a*f,a*e-b*d]);
  const dot = normal[0]*projected[0]! + normal[1]*projected[1]! + normal[2]*projected[2]!;
  return degrees*Math.acos(Math.max(-1,Math.min(1,dot)));
}

function deckSurface(lod: SourceLod): (x: number,z: number) => number {
  const v = lod.positions, index = lod.indices;
  const cell = .025, bins = new Map<string, number[]>();
  for (let i = 0; i < index.length; i += 3) {
    const corners = [index[i]!*3,index[i+1]!*3,index[i+2]!*3];
    if (corners.some(j => v[j+1]! < .075)) continue;
    const xs = corners.map(j => Math.floor(v[j]!/cell)), zs = corners.map(j => Math.floor(v[j+2]!/cell));
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++) for (let z = Math.min(...zs); z <= Math.max(...zs); z++) {
      const key = x+","+z;
      if (!bins.has(key)) bins.set(key,[]);
      bins.get(key)!.push(i);
    }
  }
  return (x,z) => {
    let top = -Infinity;
    for (const i of bins.get(Math.floor(x/cell)+","+Math.floor(z/cell)) ?? []) {
      const a = index[i]!*3, b = index[i+1]!*3, c = index[i+2]!*3;
      const bx = v[b]!-v[a]!, bz = v[b+2]!-v[a+2]!, cx = v[c]!-v[a]!, cz = v[c+2]!-v[a+2]!;
      const det = bx*cz-bz*cx;
      if (Math.abs(det) < 1e-12) continue;
      const u = ((x-v[a]!)*cz-(z-v[a+2]!)*cx)/det, t = (bx*(z-v[a+2]!)-bz*(x-v[a]!))/det;
      if (u >= 0 && t >= 0 && u+t <= 1) top = Math.max(top,v[a+1]!+u*(v[b+1]!-v[a+1]!)+t*(v[c+1]!-v[a+1]!));
    }
    return top;
  };
}
const body = parsePack(readFileSync("assets/source/core/humans/human-bodies/human-bodies.snpk"));
const shoes = unpackMeshes(body);
const mesh = unpackMeshes(parsePack(readFileSync("assets/source/core/vehicles/skateboard/skateboard.snpk")))[0]!;
const surface = deckSurface(mesh.lods[0]!);
const anim = coreAnim(), state = new AnimState(), seat = createOccupantSeat();
Object.assign(seat,{ role: "skate", driver: true, skateMove: ROLL, definition: BOARD.seats[0], vehicle: BOARD, y: BOARD.seats[0]!.anchor[1] });
const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
const scale = new Float32Array(HUMAN_BONES*3), soles = new Float64Array(6), origin = new Float64Array(3);
const mats = new Float32Array(BONE_FLOATS*HUMAN_BONES);
const bench = process.argv.includes("--bench");
seat.switched = process.argv.includes("--switch");
const rows = [];
const pushing = process.argv.includes("--push");
const street = pushing ? flatWorld() : null;
const strokes = [];
const deckSeat = { ...seat };

for (const rig of body.header.rigs!) {
  const rest = Float32Array.from(rig.rest!), look = defaultLook();
  look[LOOK_SEX] = Number(rig.id === "human_f");
  lookScales(look,scale,rest);
  for (const shoe of rig.soles!) {
    if (bench && (rig.id !== "human_m" || !shoe.mesh.includes("/cloth/"))) continue;
    const lod = shoes.find(s => s.id === shoe.mesh)!.lods[0]!, blend = new SkateBlend();
    blend.speed = 4;
    const vertices = new Float64Array(lod.positions.length), previous = new Float32Array(6);
    if (!soleOffsets(shoe.points,rest,scale,soles)) throw new Error("Missing calibration for "+shoe.mesh);
    if (street) {
      for (const initial of [0, 4, 8]) {
        const skater = Object.assign(new Body(), { x: 34, z: 20, grounded: true, vz: initial,
          skate: Object.assign(new SkateState(), { switched: seat.switched }), vehicleYaw: seat.switched ? Math.PI : 0 });
        blend.reset();
        let frontGap = 0, rearGap = 0, slip = 0, contactTicks = 0, touchX = 0, touchZ = 0;
        for (let tick = 0; tick < PUSH_TICKS; tick++) {
          stepVehicleBody(street, skater, 0, 127, 0, BOARD);
          const speed = Math.hypot(skater.vx, skater.vz), phase = skater.skate.ticks;
          Object.assign(seat, { x: skater.x, y: skater.y + BOARD.seats[0]!.anchor[1], z: skater.z, yaw: skater.vehicleYaw,
            skateMove: skater.skate.move, wheelAngle: skater.wheelAngle, skateSpeed: speed });
          blend.speed = speed;
          poseSeated(anim,state,tick,seat,rest,scale,pose,solved,undefined,undefined,rest,false,blend,soles);
          seatOrigin(solved,deckSeat,0,boardRotation,origin,rest);
          writeBones(mats,0,solved,rest,scale,origin[0]!,origin[1]!,origin[2]!,0);
          skin(lod,mats,vertices);
          let grip = Infinity, floor = Infinity;
          for (let j = 0; j < vertices.length; j += 3) {
            if ((lod.positions[j]! < 0) === seat.switched) {
              const deck = surface(vertices[j]!,vertices[j+2]!);
              if (Number.isFinite(deck)) grip = Math.min(grip,vertices[j+1]!-deck);
            } else floor = Math.min(floor,vertices[j+1]!+skater.y);
          }
          frontGap = Math.max(frontGap,Math.abs(grip));
          if (phase < PUSH_TOUCH || phase > pushToeOff(speed)) continue;
          const foot = (seat.switched ? B_TOE_L : B_TOE_R) * 3;
          const direction = seat.switched ? -1 : 1;
          const x = skater.x + direction*(solved.pos[foot]!+origin[0]!);
          const z = skater.z + direction*(solved.pos[foot+2]!+origin[2]!);
          if (!contactTicks) { touchX = x; touchZ = z; }
          contactTicks++;
          rearGap = Math.max(rearGap,Math.abs(floor));
          slip = Math.max(slip,Math.hypot(x-touchX,z-touchZ));
        }
        strokes.push({ mesh: shoe.mesh, initial, contactTicks, frontGapMm: frontGap*1000, groundGapMm: rearGap*1000, slipMm: slip*1000 });
      }
      continue;
    }
    const draw = (tick: number) => {
      seat.steer = Math.sin(tick * Math.PI/40);
      seat.steering = seat.steer*BOARD.spec.maxSteer;
      seat.roll = seat.steer*.20;
      seat.wheelAngle = tick*.14;
      poseSeated(anim,state,tick,seat,rest,scale,pose,solved,undefined,undefined,rest,false,blend,soles);
    };
    if (bench) {
      const runs = [], size = 15000;
      let checksum = 0;
      for (let run = 0; run < 12; run++) {
        const start = performance.now();
        for (let i = 0; i < size; i++) { draw(run*size+i); checksum += solved.pos[43]!; }
        if (run >= 3) runs.push((performance.now()-start)*1000/size);
      }
      const ordered = runs.slice().sort((a,b)=>a-b);
      console.log(JSON.stringify({ nsamples: size, medianUs: ordered[4], runsUs: runs, checksum }));
      continue;
    }
    let thigh = 0, shin = 0, plane = 0, drift = 0, minGap = Infinity, maxGap = -Infinity;
    for (let tick = 0; tick <= 80; tick += 2) {
      draw(tick);
      seatOrigin(solved,seat,0,boardRotation,origin,rest);
      writeBones(mats,0,solved,rest,scale,origin[0]!,origin[1]!,origin[2]!,0);
      skin(lod,mats,vertices);
      const gaps = [Infinity,Infinity];
      for (let j = 0; j < vertices.length; j += 3) {
        if (vertices[j+1]! > .18) continue;
        const side = Number(lod.positions[j]! < 0), height = surface(vertices[j]!,vertices[j+2]!);
        gaps[side] = Math.min(gaps[side]!,vertices[j+1]!-height);
      }
      if (!gaps.every(Number.isFinite)) throw new Error("Neither sole may miss the deck: "+shoe.mesh);
      minGap = Math.min(minGap,...gaps); maxGap = Math.max(maxGap,...gaps);
      for (const [side,leg] of HUMAN_PLANT.entries()) {
        thigh = Math.max(thigh,twist(pose,rest,leg.root,leg.knee));
        shin = Math.max(shin,twist(pose,rest,leg.knee,leg.end));
        plane = Math.max(plane,hinge(solved,rest,leg.root,leg.knee,leg.end));
        const offset = leg.end*3, at = side*3;
        if (!tick) previous.set(solved.pos.subarray(offset,offset+3),at);
        drift = Math.max(drift,Math.hypot(solved.pos[offset]!-previous[at]!,solved.pos[offset+1]!-previous[at+1]!,solved.pos[offset+2]!-previous[at+2]!));
      }
    }
    rows.push({ mesh: shoe.mesh, thighDeg: thigh, shinDeg: shin, hingeDeg: plane, driftMm: drift*1000, minGapMm: minGap*1000, maxGapMm: maxGap*1000 });
  }
}
if (pushing) {
  console.log(JSON.stringify(strokes,null,2));
  if (process.argv.includes("--verify") && strokes.some(r => !(r.contactTicks >= 2 && r.frontGapMm < 10 && r.groundGapMm < 10 && r.slipMm < 30))) {
    throw new Error("The planted sole missed its support or slid during the stroke");
  }
} else if (!bench) {
  console.log(JSON.stringify(rows,null,2));
  if (process.argv.includes("--verify")) {
    const failed = rows.filter(row => !(row.thighDeg < 35 && row.shinDeg < 10 && row.hingeDeg <= 5
      && row.minGapMm > -10 && row.maxGapMm < 10));
    if (failed.length) throw new Error("Rider fit outside review limits for "+failed.map(row=>row.mesh).join(", "));
  }
}
