import type { Def } from "../../shared/content/defs.ts";
import { TEK_ANKY_REGIONS, TEK_ANKY_RIDER, TEK_ANKY_SEAT_ANCHOR } from "./tek_anky-fit.ts";
import { making } from "../craft.ts";
import { ANKYLO_SPRINT, ANKYLO_WALK, miningRates } from "./ankylo.ts";

export const TEK_ANKY_YIELD = 1.2;
export const TEK_ANKY_WEIGHT = .8;
export const TEK_ANKY_SPEED = .8;
export const TEK_ANKY_HEALTH = 8000;

const mining = miningRates(TEK_ANKY_YIELD, TEK_ANKY_WEIGHT);
const color = TEK_ANKY_REGIONS[0]!.colors[0][0];
const club = { reach: 7.6, ticks: 60, lands: 20, stamina: 12 };
const bolt = "core:bolt_anky_siege";
const volley = 28, reload = 8 * 30;

export const TEK_ANKY: readonly Def[] = [
  { type: "item", class: "ammo", id: bolt, label: "Tek siege bolt", stack: 1, weight: 0, color: 14,
    ammo: { type: "energy", damage: 420, speed: 68, gravity: 0, reach: 150, mesh: "core:plasma_bolt",
      bolt: { flash: "core:plasma_flash", burst: "core:plasma_burst", size: 3.2 } } },
  {
    type: "species", class: "creature", id: "core:tek_anky", tag: "tek_anky",
    mesh: "core:tek_anky", skeleton: "tek_anky", color, regions: [...TEK_ANKY_REGIONS, null, null, null],
    radius: 1.46, height: 3.27, eyeHeight: 2.3, mass: 18000, drag: 1500, size: "large",
    footprint: { back: -2.3, front: 2.4, radius: 1.5, head: { ahead: 3.4, up: 2.16, radius: .7 },
      parts: [{ from: 1.64, to: 3.34, up: 2, radius: .66 }, { from: -1.78, to: -5.95, up: 1.91, radius: .48 }] },
    walkSpeed: ANKYLO_WALK * TEK_ANKY_SPEED, sprintMul: ANKYLO_SPRINT, turn: 32, jumpSpeed: 0, strafe: false, seabed: true,
    camera: { height: 4.15, distance: 9.5, forward: .65, avoidBody: true },
    playable: true, knockable: true, temper: "defends", stamina: { sprint: 12, regen: 9, jump: 0 }, slots: 160, keeps: 4,
    fists: 90, bite: club,
    takes: { bullet: .7 },
    combat: {
      protectsRider: true,
      ai: { primary: { bearing: 0, distance: 6.6, arc: 18 } },
      primary: { ...club, name: "Siege club", clip: "club", socket: "club_contact", radius: .92, braced: true,
        damage: 90, type: "melee", through: 40, harvest: mining.harvest },
      weight: mining.weight,
      secondary: { name: "Siege volley", clip: "cannon", socket: "muzzle", radius: .1, braced: true,
        reach: 5, damage: 0, type: "energy", ticks: 70, lands: volley, through: volley, stamina: 0, cooldown: reload },
    },
    eats: [{ item: "core:berry", food: 20, affinity: 20 }], food: { max: 3000, perHour: .44 },
    taming: { a0: 3000, a1: 150, foodBase: .003156, proneMult: 176, k: .2 },
    corpse: { health: 550, roll: 10 }, drops: [{ item: "core:electronics", min: 1, max: 2 }],
    stats: { health: [TEK_ANKY_HEALTH,.2,.054], stamina: [360,.1,.1], oxygen: [150,.1,.1], food: [3000,.1,.1],
      weight: [1450,.02,.04], melee: [1,.05,.017], speed: [1,0,.02], torpidity: [3600,.06,0] },
    tameBonus: { health: [.5,0], food: [0,.15], melee: [1,.4], torpidity: [.5,0] },
  },
  { type: "item", class: "saddle", id: "core:saddle_tek_anky", label: "Tek Anky controls",
    color, stack: 1, weight: 12, saddle: { fits: "core:tek_anky", armor: 45,
      pulse: { sockets: ["muzzle", "muzzle_r"], trigger: "secondary", ammo: bolt, fuel: "core:element",
        engram: "core:engram-saddle_tek_anky", interval: reload, volley },
      seats: [{ id: "rider", driver: true, socket: "seat", anchor: TEK_ANKY_SEAT_ANCHOR, entry: [2.3, 0, .08],
        rider: TEK_ANKY_RIDER }] } },
  ...making("saddle_tek_anky", "Tek Anky controls", 95, 0, 1, 10, [["ingot",45],["electronics",25],["crystal",10]], 70, "workstation"),
];
