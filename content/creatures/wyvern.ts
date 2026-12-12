import type { SpeciesDef, CreatureAttackDef, TravelDef } from "../../shared/content/defs.ts";
import { BREATHS, ELEMENTS, type Element } from "../../shared/sim/wyvern.ts";
import { region } from "../creature-traits.ts";

// Heritable swatches in the same six channels as the game masks. Crystal
// kin have opalescent scales, lighter spars and a high-value mineral crest.
const paints = {
  fire: [0x813732, 0xffb361, 0x402236, 0xf45625, 0xffcd87, 0xff942c],
  ice: [0x78b8d2, 0xe3fcf6, 0x235585, 0x99edec, 0xfafafa, 0x67ffff],
  lightning: [0x48346f, 0xa4acfe, 0x211f46, 0x6851cb, 0xd3b4fa, 0x65ddff],
  poison: [0x256257, 0xbfde50, 0x302047, 0x89cd4c, 0xcd97b4, 0xcbff38],
};
function tint(c: number, light: number): number {
  const mix = (v: number) => Math.round((v & 255) * (1 - Math.abs(light)) + 255 * Math.max(light, 0));
  return mix(c >> 16) << 16 | mix(c >> 8) << 8 | mix(c);
}
export function wyvernRegions(element: Element, crystal = false) {
  return ["Scales", "Throat plates", "Wing fingers and mantle", "Sails", "Horns and hooks", "Storm veins"].map((name, i) => {
    const rgb = tint(paints[element][i]!, crystal ? [.54, .65, .27, .25, .83, .22][i]! : 0);
    return region(name, rgb, tint(rgb, -.16), tint(rgb, .13));
  });
}

function wyvern(element: Element, crystal: boolean): SpeciesDef {
  const regions = wyvernRegions(element, crystal);
  const tag = (crystal ? "crystal_" : "") + "wyvern_" + element;
  return {
    type: "species", class: "creature", id: "core:" + tag, tag: "wyvern_" + element, aliases: [element + (crystal ? "_crystal" : "") + "_wyvern"],
    mesh: "core:wyvern", skeleton: "wyvern", color: regions[0]!.colors[0][0], regions,
    ...(crystal && { family: { base: "core:wyvern_" + element, chance: .06, levelScale: 1.1 } }),
    playable: true, radius: .95, height: 3.28, eyeHeight: 2.97, mass: 620, drag: 310,
    footprint: { back: -.76, front: 1.69, radius: .95, head: { ahead: 2.64, up: 2.95, radius: .43 } },
    walkSpeed: 2.2, sprintMul: 6.4 / 2.2, swimSpeed: 2.5, swimDepth: 2.1, swimEyeHeight: 2.9, turn: 99, strafe: false, jumpSpeed: 0,
    stamina: { sprint: 6, regen: 10, jump: 8 },
    fists: 48, bite: { harvest: "carrion", reach: 3.7, ticks: 31, lands: 14, stamina: 8 },
    combat: {
      primary: { name: "Fangs", clip: "attack", heights: { high: "bite_high", low: "bite_low", above: 6, below: -19 },
        socket: "fang", radius: .48, reach: 5.5, damage: 48, type: "melee", ticks: 31, lands: 13, through: 17, stamina: 8 },
      secondary: { name: "Tail spin", clip: "tail_spin", socket: "barb", radius: .84, reach: 7.6, damage: 85, type: "melee",
        ticks: 55, lands: 26, through: 39, stamina: 22, knockback: 5 },
    },
    fly: { speed: 9, sprintMul: 2, accel: 9, turn: 73, stamina: { fly: .42, sprint: 6, roll: 0, grab: 60 }, wait: 8,
      soar: {
        breath: BREATHS[element],
        whip: { name: "Barb vault", clip: "whip", socket: "barb", radius: .93, reach: 9, damage: 117, type: "melee",
          ticks: 57, lands: 28, through: 39, stamina: 27, knockback: 6 },
        takeOff: { ticks: 68, lifts: 17, travel: { every: 4,
          forward: [0,0,0,0,0,.02,.14,.33,.57,.83,1.13,1.43,1.71,1.99,2.22,2.42,2.56,2.6],
          up: [0,0,0,0,0,.02,.14,.4,.72,1.02,1.32,1.56,1.78,1.94,2.05,2.11,2.14,2.15] } },
        alight: { ticks: 72, touch: 40, sink: 5.4, travel: { every: 4,
          forward: [0,.39,.77,1.13,1.46,1.77,2.04,2.28,2.47,2.63,2.75,2.83,2.87,2.89,2.9,2.9,2.9,2.9,2.9],
          up: [2.45,2.36,2.18,1.91,1.56,1.18,.83,.53,.28,.12,0,0,0,0,0,0,0,0,0] } },
        glide: { slow: 1.28, sink: 1.1 }, strafe: 3.7, brake: 18, steer: 53,
        stoop: { enter: 31, exit: 11, pull: 15, top: 39, keep: 2.8, fold: 22, open: 33, ticks: 56 },
        rake: { name: "Hook rake", clip: "attack_air", socket: "claw_l", alternateSocket: "claw_r", radius: .7, reach: 4.8, damage: 54, type: "melee", ticks: 47, lands: 16, through: 27, stamina: 10 },
        swoop: { damage: 204, stamina: 30, from: 10, lands: 6, through: 17 },
        slam: { speed: 20, radius: 3.6, damage: 105 }, bare: ["idle_scent", "idle_scratch"],
      } },
    seats: [{ id: "rider", driver: true, socket: "seat", anchor: [0,2.065,.74], entry: [1.92,0,.74],
      rider: { hands: ["grip_l","grip_r"], feet: ["rest_l","rest_r"], knees: ["knee_l","knee_r"] } }],
    temper: "hunts", sight: 38, takes: { bullet: 0.7 }, zones: { head: 1.45, arms: .52 }, slots: 300, keeps: 4, killXp: 19,
    torporDrain: 3, taming: { a0: 3100, a1: 116, foodBase: .0025, proneMult: 145, k: 3.125 },
    eats: [{ item: "core:meat_prime", food: 50, affinity: 150 }, { item: "core:meat", food: 50, affinity: 50 }],
    food: { max: 2100, perHour: .35 }, feces: "core:feces_small", size: "large",
    corpse: { health: 480, roll: 12 },
    drops: [{ item: "core:meat", min: 1, max: 4, weight: 6, favoured: "stone" }, { item: "core:hide", min: 1, max: 3, weight: 4, favoured: "wood" }, { item: "core:meat_prime", min: 1, max: 2, weight: 1 }],
    stats: { health: [1180,.15,.0432], stamina: [300,.05,.06], oxygen: [150,.1,.1], food: [2100,.1,.1], weight: [365,.02,.04],
      melee: [1,.05,.017], speed: [1,0,0], torpidity: [1800,.06,0] },
  };
}
export const ROYAL_SCALE = { alpha: 1.35, queen: 1.7 };
function wild(element: Element, rank: keyof typeof ROYAL_SCALE): SpeciesDef {
  const base = wyvern(element, false), q = rank === "queen", scale = ROYAL_SCALE[rank], power = q ? 2.35 : 1.65;
  const { taming, seats, eats, tameBonus, ...body } = base;
  const f = body.fly!, s = f.soar!, b = s.breath!;
  const tag = rank + "_wyvern_" + element;
  const regions = wyvernRegions(element, q);
  regions[2] = q ? region("Regal mantle", 0x9e702b, 0xebae52, 0x613c26) : region("Basalt mantle", 0x231c24, 0x341f29, 0x192131);
  regions[4] = q ? region("Ivory diadem", 0xffe9ba, 0xfffcdf, 0xffcf6c) : region("Blood horns", 0xea3520, 0xff6432, 0xec6832);
  const hit = (a: CreatureAttackDef) => ({ ...a, damage: Math.round(a.damage * power), radius: a.radius * scale, reach: a.reach * scale });
  const travel = (t: TravelDef) => ({ every: t.every, up: t.up.map(x => x*scale), forward: t.forward.map(x => x*scale) });
  const footprint = body.footprint!, head = footprint.head!;
  return {
    ...body, id: "core:" + tag, aliases: [element + "_wyvern_" + rank], mesh: "core:wyvern_" + rank,
    wildOnly: true, playable: false, knockable: false, regions, color: regions[2]!.colors[0][0],
    family: { base: base.id, chance: q ? .025 : .08, levelScale: q ? 1.4 : 1.2 },
    height: body.height*scale, eyeHeight: body.eyeHeight*scale, radius: body.radius*scale, mass: 620*scale**3,
    drag: q ? 1450 : 890, sight: q ? 60 : 49, walkSpeed: body.walkSpeed*scale, turn: q ? 81 : 111,
    footprint: { back: footprint.back*scale, front: footprint.front*scale, radius: footprint.radius*scale,
      head: { ahead: head.ahead*scale, up: head.up*scale, radius: head.radius*scale } },
    swimDepth: 2.1*scale, swimEyeHeight: 2.9*scale,
    killXp: q ? 1400 : 480, fists: Math.round(48*power), bite: { ...body.bite!, reach: 3.7*scale },
    combat: { primary: hit(body.combat!.primary!), secondary: hit(body.combat!.secondary!) },
    fly: { ...f, speed: q ? 11 : 12, soar: { ...s,
      takeOff: { ...s.takeOff, travel: travel(s.takeOff.travel) }, alight: { ...s.alight, travel: travel(s.alight.travel) },
      rake: hit(s.rake), whip: hit(s.whip!), swoop: { ...s.swoop, damage: 204*power },
      slam: { ...s.slam, damage: 105*power, radius: s.slam.radius*scale },
      breath: { ...b, damage: b.damage*power, radius: b.radius*scale, reach: b.reach*1.18, cooldown: b.ticks + (q ? 9 : 17) },
    } },
    takes: { bullet: q ? .53 : .69, melee: q ? .72 : .88 }, zones: { head: 1.4, arms: .48 },
    stats: { ...body.stats, health: [q ? 18500 : 7400,.12,0], stamina: [q ? 1100 : 700,.03,0], torpidity: [100000,.1,0] },
    corpse: { health: q ? 860 : 580, roll: q ? 18 : 13 },
    drops: [
      { item: "core:meat_prime", min: 2, max: 4, weight: 3 },
      { item: "core:crystal", min: q ? 8 : 4, max: q ? 16 : 8, weight: 5 },
      { item: "core:polymer", min: 3, max: q ? 10 : 6, weight: 3 },
      { item: "core:electronics", min: 2, max: q ? 9 : 5, weight: 2 },
      ...(q ? [{ item: "core:element", min: 1, max: 2, weight: 1 }] : []),
    ],
  };
}
export const WYVERNS = ELEMENTS.flatMap(e => [wyvern(e, false), wyvern(e, true), wild(e, "alpha"), wild(e, "queen")]);
