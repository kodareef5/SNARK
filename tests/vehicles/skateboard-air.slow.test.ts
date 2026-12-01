import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { writeBones } from "../../client/core/render/characters.ts";
import { BONE_FLOATS } from "../../client/core/render/packet.ts";
import { BOARD } from "../../content/vehicles/skateboard.ts";
import { NO_CLIPS, Pose } from "../../shared/anim/clip.ts";
import { B_FINGERTIPS_L, B_FINGERTIPS_R, HUMAN_BONES } from "../../shared/anim/human.ts";
import { defaultLook, lookScales, LOOK_SEX } from "../../shared/anim/look.ts";
import { createOccupantSeat, poseSeated, seatOrigin } from "../../shared/anim/occupant.ts";
import { AnimState, HumanAnim } from "../../shared/anim/pose.ts";
import { soleOffsets } from "../../shared/anim/rider-soles.ts";
import { DECK_PIVOT_HEIGHT } from "../../shared/anim/skate-air.ts";
import { deckGrip } from "../../shared/anim/skate-grip.ts";
import { skateDeckRotation } from "../../shared/anim/skate.ts";
import { Solved } from "../../shared/anim/skeleton.ts";
import { quatRotate } from "../../shared/math/quat.ts";
import { TAU } from "../../shared/math/scalar.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { FLIP, GRAB, SPECIAL } from "../../shared/sim/skate-state.ts";
import { FAM_FLIP, FAM_GRAB, FAM_SPECIAL, SKATE_TRICKS, T_CHRIST_AIR } from "../../shared/sim/skate-tricks.ts";
import { skin } from "../../tools/art/measure.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { deckSurface } from "../../tools/skate/deck-surface.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";

const bodies = fromArt(() => parsePack(readFileSync("assets/source/core/humans/human-bodies/human-bodies.snpk")));
const seat = { ...createOccupantSeat(), role: "skate" as const, driver: true, definition: BOARD.seats[0]!,
  y: BOARD.seats[0]!.anchor[1], skateAir: .5, skateMove: GRAB, skateTrick: 0, skatePop: 5.5, switched: false, wheelAngle: 0 };
const state = new AnimState(), anim = new HumanAnim(NO_CLIPS), pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
const deck = new Float64Array(4), shift = new Float64Array(3), point = new Float64Array(3);

function onBoard(x: number, y: number, z: number): void {
  quatRotate(deck,0,x,y-DECK_PIVOT_HEIGHT,z,point,0);
  point[0]! += shift[0]!; point[1]! += DECK_PIVOT_HEIGHT+shift[1]!; point[2]! += shift[2]!;
}

test("each grab and held special puts the named hand on the moving deck", () => {
  const target = new Float64Array(3);
  for (const rig of bodies.header.rigs!) {
    const rest = Float32Array.from(rig.rest!);
    for (const row of SKATE_TRICKS.filter(r => r.family === FAM_GRAB || r.family === FAM_SPECIAL)) {
      seat.skateMove = row.family === FAM_GRAB ? GRAB : SPECIAL;
      seat.skateTrick = row.id; seat.skateAir = .5; seat.wheelAngle = TAU*(seat.skateMove === GRAB ? .99 : .48);
      for (const switched of [false,true]) {
        seat.switched = switched;
        poseSeated(anim,state,0,seat,rest,null,pose,solved);
        skateDeckRotation(seat.skateMove,row.id,seat.wheelAngle,deck,seat,shift);
        deckGrip(row.id,target);
        onBoard(target[0]!,target[1]!,target[2]!*(switched ? -1 : 1));
        const hand = row.id === T_CHRIST_AIR ? -1 : row.hand;
        const tip = ((hand === 1) !== switched ? B_FINGERTIPS_L : B_FINGERTIPS_R)*3;
        const gap = Math.hypot(solved.pos[tip]!-rest[0]!-point[0]!,solved.pos[tip+1]!-rest[1]!+seat.y-point[1]!,
          solved.pos[tip+2]!-rest[2]!-point[2]!);
        expect(gap,rig.id+" "+row.name).toBeLessThan(.001);
      }
    }
  }
});

test("every spinning deck stays clear of the skinned shoes in both stances", () => {
  const board = unpackMeshes(parsePack(readFileSync("assets/source/core/vehicles/skateboard/skateboard.snpk")))[0]!.lods[0]!;
  const shoes = unpackMeshes(bodies), turned = new Float64Array(board.positions.length);
  const soles = new Float64Array(6), scale = new Float32Array(HUMAN_BONES*3), origin = new Float64Array(3);
  const level = new Float64Array([0,0,0,1]);
  const matrices = new Float32Array(BONE_FLOATS*HUMAN_BONES);
  seat.skateMove = FLIP;
  for (const rig of bodies.header.rigs!) {
    const rest = Float32Array.from(rig.rest!), look = defaultLook();
    look[LOOK_SEX] = Number(rig.id === "human_f");
    lookScales(look,scale,rest);
    const shoe = rig.soles!.find(s => s.mesh.includes("/cloth/"))!;
    soleOffsets(shoe.points,rest,scale,soles);
    const lod = shoes.find(s => s.id === shoe.mesh)!.lods[0]!, vertices = new Float64Array(lod.positions.length);
    for (const row of SKATE_TRICKS.filter(r => r.family === FAM_FLIP)) for (const switched of [false,true]) {
      seat.skateTrick = row.id; seat.switched = switched;
      for (let frame = 0; frame <= 20; frame++) {
        const phase = frame/20;
        seat.wheelAngle = phase*TAU; seat.skateAir = .05+.78*phase;
        poseSeated(anim,state,frame,seat,rest,scale,pose,solved,undefined,undefined,rest,false,undefined,soles);
        seatOrigin(solved,seat,0,level,origin,rest);
        writeBones(matrices,0,solved,rest,scale,origin[0]!,origin[1]!,origin[2]!,0);
        skin(lod,matrices,vertices);
        skateDeckRotation(FLIP,row.id,seat.wheelAngle,deck,seat,shift);
        for (let j = 0; j < turned.length; j += 3) {
          onBoard(board.positions[j]!,board.positions[j+1]!,board.positions[j+2]!);
          turned.set(point,j);
        }
        const height = deckSurface(board,turned);
        let min = Infinity;
        for (let j = 0; j < vertices.length; j += 3) min = Math.min(min,vertices[j+1]!-height(vertices[j]!,vertices[j+2]!));
        const name = rig.id+" "+row.name+" at "+phase;
        expect(min,name).toBeGreaterThan(-.005);
        if (phase === 0 || phase === 1) expect(min,name).toBeLessThan(.008);
      }
    }
  }
});
