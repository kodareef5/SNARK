// Items: anything that is carried. What a weapon or a round has besides is in weapons.ts.

import { BTN_MELEE, BTN_SECONDARY } from "../../sim/character.ts";
import { SPORT_GRIPS, type SportBallProfile } from "../../sim/sport-profile.ts";
import { TICK_RATE } from "../../coords.ts";
import { BALL_RELEASE, BALL_TICKS } from "../../sim/balls.ts";
import { GAME_HOUR_TICKS } from "../../sim/lazy.ts";
import { validateSeats, type Seat } from "../../sim/seats.ts";
import { WARDROBE_NAMES, type WardrobeName } from "../../sim/items.ts";
import { SKIN_ZONE_COUNT } from "../../anim/skin-zones.ts";
import { HAIR_COLORS } from "../../pack/palette.ts";
import type { StatName } from "../../sim/genome.ts";
import type { Content } from "../defs.ts";
import { f, f32, i8, icon, list, mesh, row, stub, u16, u32, u8, type Fields, type Kind, type Named } from "../kind.ts";
import { MAX_BURN_SECONDS } from "./stations.ts";
import { WEAPON_FIELDS, ammoFaults, weaponFaults, weaponParams, type WeaponFields } from "./weapons.ts";

/** The most an optic may magnify (OpticFacet): the Meridian visor's digital zoom is the far end (D1076). */
export const MAX_ZOOM = 2000;
/** The longest an item may keep before it spoils, in game hours. The spoil clock holds this with room to spare. */
export const MAX_SPOIL_HOURS = 1e6;
/** The stats a use may change at once, and the ones it may change over time, which buffs carry (server/use.ts). */
export const USE_AT_ONCE: readonly string[] = ["health", "stamina", "oxygen", "food", "water", "torpidity"];
export const USE_OVER_TIME: readonly string[] = ["health", "torpidity"];
export const WEAR_SLOTS: readonly string[] = ["head", "torso", "hands", "legs", "feet"];

interface SaddlePulse<Id, Trigger = "secondary" | "special"> {
  /** The tick a braced secondary fires both apertures together. */
  readonly volley?: number;
  readonly trigger?: Trigger;
  readonly sockets: readonly [string, string];
  readonly ammo: Id;
  readonly fuel: Id;
  readonly engram: Id;
  readonly interval: number;
}

export interface ItemDef extends Named, WeaponFields {
  readonly type: "item";
  readonly class: "resource" | "consumable" | "weapon" | "ammo" | "attachment" | "armor" | "saddle" | "structure" | "vehicle" | "egg" | "feces" | "shield" | "costume" | "skin" | "dye" | "artifact" | "glider" | "ball" | "instrument" | "garment" | "scissors" | "heavy";
  readonly id: string;
  /** Largest stack. 1 for things that carry their own quality and durability. */
  readonly stack: number;
  readonly sportBall?: SportBallProfile;
  /** Kilograms each. Defaults to 0.1. */
  readonly weight?: number;
  /** In-game hours one lasts before it spoils. Omitted for things that keep. */
  readonly spoilHours?: number;
  /** In-game hours one lies on the ground before it is gone (the reference's "decomposes in"). Omitted, as long as any dropped stack. */
  readonly decomposeHours?: number;
  /** A young body gives this in place of the item named, as a young creature gives prime meat in place of meat. */
  readonly youngFor?: string;
  /** What eating one restores, in points. */
  readonly eat?: { readonly food?: number; readonly water?: number; readonly health?: number };
  /** Seconds one of it keeps a fire going. */
  readonly fuel?: number;
  /** When one piece of it has burnt out in a fire, the fire gets one of this, as wood leaves charcoal (M4); with no room it is lost. */
  readonly burnsInto?: string;
  /**
   * Another material that a recipe takes in this one's place, and this one in its: ARK's "chitin or keratin". A recipe
   * that asks for either is made from both together, the one it names first (Registry.alike, shared/sim/alike.ts).
   */
  readonly standsFor?: string;
  /**
   * The species it fits, the armor it gives the creature that wears it (the reference's rating), and the seats it puts on
   * that creature (shared/sim/seats.ts): the rider's, who steers, and any passengers'. Each names the socket of the
   * creature's rig it moves with, and its anchor is that socket at rest.
   */
  readonly saddle?: { readonly fits: string; readonly armor: number; readonly seats: readonly Seat[]; readonly pulse?: SaddlePulse<string> };
  /** Fed to an unconscious creature, it adds this much torpor over this many seconds. */
  readonly dose?: { readonly torpor: number; readonly seconds: number };
  /** Over a fire it becomes `into` after `seconds`. */
  readonly cooks?: { readonly into: string; readonly seconds: number };
  /** Name shown in the interface. Defaults to the id without its namespace. */
  readonly label?: string;
  /** Palette index of its swatch in the interface. */
  readonly color?: number;
  /** What it works on ("wood", "stone", "plant"), how many times stronger than bare hands it is, and how many uses it lasts. */
  readonly tool?: { readonly on: string; readonly power: number; readonly uses: number };
  readonly wear?: WearFacet;
  /** Clothing worn in a wardrobe slot, over the body and under any armor. It gives no armor. */
  readonly garment?: GarmentFacet;
  /** What it does to a survivor's hair, used on itself or a tribe mate near it (server/people/look.ts). */
  readonly groom?: GroomFacet;
  /**
   * A weapon lists the attachment items it takes in `fits`. What each does (planning/reference/weapons-plan.md, M10): a
   * scope zooms about 3 times with a reticle and sways the weapons that sway; a holo-scope zooms about 1.25 times with a
   * night tint and a crosshair coloured by what it is on (its view is built; no item is one until the fabricator's wave);
   * a silencer hides the shot's flash and, from a survivor it hits, its side; a light and a laser are switched on and off
   * (FLAG_ON), the laser drawing a dot where the weapon points and the light waiting for local lights (D436).
   */
  readonly attachment?: "scope" | "silencer" | "light" | "laser" | "holo";
  /** A sight, glass or visor looked through: how many times it magnifies the view (OpticFacet, D1076). */
  readonly optic?: OpticFacet;
  /** The structures it may be set down as. The first is the usual form. The rest are other forms (a wall as a doorframe), chosen as it is placed. */
  readonly places?: readonly string[];
  /** A completed vehicle assembly. Deployment consumes one only after the named vehicle fits on a supporting surface. */
  readonly deploys?: string;
  /** How it is made. An item without this cannot be crafted. */
  readonly craft?: CraftFacet;
  // Stubs, read by nothing yet.
  readonly description?: string;
  /** Where it sits in the inventory and crafting lists: "Structures/Wood". */
  readonly folder?: string;
  /** The item a spoiled one becomes, one for one, as ARK's meat becomes spoiled meat (server/items.ts). Omitted, it is gone. */
  readonly spoilsInto?: string;
  /**
   * Whether it may be a blueprint: a slot flagged FLAG_BLUEPRINT (shared/sim/items.ts) that crafts it at the blueprint's
   * quality, from the blueprint's own ingredients, with no engram and at any level, as often as wanted, and is never used up
   * (ark.wiki.gg Blueprint, 2026-11-15: unlimited uses, except ARK's fishing rod and Tek blueprints, 3 each). Omitted, an
   * item that is crafted may be one; false keeps it from ever being one; only an item with `craft` may be.
   */
  readonly blueprint?: boolean;
  /** What using one does beyond what eating gives (planning/reference/items-plan.md, task C). */
  readonly use?: UseFacet;
  /** A glider, flown from anywhere in the bag (planning/workstreams/glider.md). */
  readonly glide?: GlideFacet;
  /**
   * A soul ball (planning/workstreams/soul-ball.md): on the empty one, `full` names the item it becomes when a tame is
   * kept in it; on the full one, `empty` names the item it is again once the tame is loosed or lost. A full one stands
   * for its tame's record (Inventory.ref) and stacks to 1.
   */
  readonly ball?: { readonly full?: string; readonly empty?: string };
  /**
   * Its spoil clock is a charge: where it lies does not stretch it (a structure's `keeps`), a structure that `charges`
   * holds it full, and taken out of one it runs down from full. Only an item that spoils and stacks to 1 has one.
   */
  readonly charge?: boolean;
  /**
   * False for a thing that may not leave its server, as ARK's Element, tributes and boss trophies may not: a survivor carrying
   * one is refused travel until it puts it down (ark.wiki.gg CrossARK Transfers, 2026-11-15). Omitted, it travels.
   */
  readonly travels?: boolean;
  /** Too heavy to carry: it lies in the world as its prop, and is dragged (server/heavy.ts). It never enters an inventory. */
  readonly heavy?: HeavyFacet;
}

/**
 * A thing too heavy to carry, as the greatsword is. It lies in the world as its prop and is never in an inventory, a box,
 * a body or a trade. A survivor drags it by a drag point with the use key, and so does a ridden creature with its mouth.
 * Lengths are in its own frame, its grip's centre at the origin and its length along +Z.
 */
export interface HeavyFacet {
  /** Kilograms, as its body falls and settles. A game value. */
  readonly mass: number;
  /** The capsule it collides as: from `from` to `to` along +Z, of `radius`, which is also how high it lies. */
  readonly capsule: { readonly from: number; readonly to: number; readonly radius: number };
  /** Where a survivor's hand takes it to drag it, as [x, y, z]: the hilt's end, so the length trails behind the hand. */
  readonly hand: readonly (readonly [number, number, number])[];
  /** Where a ridden creature's mouth takes it to drag it, as [x, y, z]. */
  readonly mouth: readonly (readonly [number, number, number])[];
  /** The part of its length a wielder's blows land with, along +Z. Who may lift it says so in its own wields (SpeciesDef.wields). */
  readonly blade?: { readonly from: number; readonly to: number };
  /** The prop it lies in the world as (prop/heavy). */
  readonly prop: string;
}

/**
 * What using an item does to the body that uses it, as ARK's UseItemAddCharacterStatusValues and the buffs a consumable gives
 * (server/use.ts). Using one burns it, after what eating it gives, unless it is a vessel, which is kept.
 */
export interface UseFacet {
  /**
   * A stat changed by `amount`: at once (health, stamina, oxygen, food, water, torpidity), or spread over `seconds`
   * (health and torpidity only, and only adding, carried by a buff as a meal's health and a dose's torpor are).
   */
  readonly adds?: readonly { readonly stat: StatName; readonly amount: number; readonly seconds?: number }[];
  /** Buffs given on use. */
  readonly buffs?: readonly string[];
  /**
   * A vessel that holds water: `water` points when full, `each` drunk a use, filled again by a use while standing in water
   * and not swimming. It stacks to 1 and holds its water as the slot's durability. Made, it is empty.
   */
  readonly holds?: { readonly water: number; readonly each: number };
}

/**
 * A glider (planning/workstreams/glider.md), which stands where ARK's Parachute does and flies as no parachute does. The
 * best serviceable one a survivor carries, anywhere in its inventory, is the one it flies: opened in the air with Crouch, or
 * with Jump out of the cuirass, and flown by the numbers of its grade (shared/sim/character.ts). It wears as it is flown
 * and is charged as it folds, never in the air: one use for each `seconds` it was open, and at least one a flight.
 */
export interface GlideFacet {
  /** 1 to 3. Only 1, the frond glider's, has numbers today. */
  readonly grade: number;
  readonly uses: number;
  readonly seconds: number;
}

/**
 * What looking through an item does to the view (client/core/optics.ts): the view narrows on the tangent of its half,
 * `min` times at first, as far as `max` for one that zooms. A fixed sight gives `min` alone. `steps`, inside the two in
 * order, are the magnifications one that clicks stops at; one with none zooms smoothly.
 */
export interface OpticFacet {
  readonly min: number;
  readonly max?: number;
  readonly steps?: readonly number[];
  /**
   * The share of the screen's height its window spans at its least zoom and at its most, tightening between them; the
   * rest is masked and not drawn (D1077). A whole height, [1, 1], where it gives none.
   */
  readonly window?: readonly [number, number];
  /** One round lens, two merged side by side, or a visor's wide window. Round where it gives none. */
  readonly shape?: "round" | "twin" | "visor";
  /** A scope's reticle: the German post (the default), or lines marked in milliradians that grow with the zoom (D1083). */
  readonly reticle?: "post" | "mil";
}

/** How an item is made. ARK keeps this on the item too. */
export interface CraftFacet {
  /** What one crafting uses up. */
  readonly needs: readonly { readonly item: string; readonly count: number }[];
  /** Seconds to make one. */
  readonly seconds: number;
  readonly xp: number;
  /** The core shelter recipes whose experience scales with EarlyBuildingXPMultiplier. */
  readonly earlyBuilding?: boolean;
  /** How many one crafting makes. One, where not given. */
  readonly count?: number;
  /**
   * The station it is made at: only there, from what lies in the station, and the product lands there. Omitted, it is made
   * in the hands from the survivor's own inventory.
   */
  readonly at?: string;
  /** The level below which it cannot be made, engram or no. */
  readonly level?: number;
  /**
   * Made by the fire it is `at` while that burns and its ingredients lie in it, with no job, engram or experience
   * (planning/reference/stations-plan.md, M3). Only at a station that `lights`.
   */
  readonly fired?: boolean;
}

export interface WearFacet {
  /** A closed helmet includes its own neck seal and conceals the face and beard while its mesh is loaded. */
  readonly sealed?: boolean;
  /** Optional artwork deployed by an airborne torso piece, under the same fitted model directory. */
  readonly vents?: string;
  readonly slot: "head" | "torso" | "hands" | "legs" | "feet";
  /** Armor rating at primitive quality. Damage is multiplied by 100 / (100 + armor). */
  readonly armor: number;
  /** Durability at primitive quality. */
  readonly uses: number;
  /** Mesh set drawn in place of the body's slot. Its meshes are "<body>/armor/<set>/<slot>". */
  readonly set: string;
  /** Palette colours of its three colour regions: main, second, trim. */
  readonly colors: readonly [number, number, number];
  /** A piece of a flight suit: worn and not worn out, it lends its slot's part of flight (shared/sim/character.ts). */
  readonly jet?: boolean;
  /** Times the wearer's carrying capacity while it is worn and not worn out. */
  readonly carry?: number;
  /**
   * The skin zones (SKIN_ of shared/anim/skin-zones.ts) it covers in every pose, of the body parts it leaves drawn: the
   * other slots', and the head's under an open head piece. A body wearing it does not draw them.
   */
  readonly covers?: readonly number[];
}

/**
 * A garment: what it covers and how it is drawn. Which edition it is and how it is
 * dyed belong to the slot that holds it (Inventory.edition and dye), so two of one garment may look unlike.
 */
export interface GarmentFacet {
  readonly slot: WardrobeName;
  /** The skin zones it covers (SKIN_ of shared/anim/skin-zones.ts), which a body under it does not draw. */
  readonly covers: readonly number[];
  /** Whether it takes dye. */
  readonly dyes?: boolean;
  /** The mesh of its cut. Absent, it is not drawn yet. */
  readonly cut?: string;
}

/** Scissors cut hair or a beard to a shorter stage; a hair dye colours hair. */
export interface GroomFacet {
  /** Cuts, and is kept. */
  readonly cut?: boolean;
  /** The hair colour it dyes (shared/pack/palette.ts HAIR_COLORS), and is used up. */
  readonly hair?: number;
}

const FIELDS = {
  stack: f("number", "MaxItemQuantity"),
  weight: f("number", "BaseItemWeight"),
  spoilHours: f("number", "SpoilingTime"),
  decomposeHours: f("number", "the time a dropped item decomposes in"),
  youngFor: f("text", "prime meat from the young in place of raw meat", { refs: { "": "item" } }),
  eat: f("facet", "UseItemAddCharacterStatusValues"),
  fuel: f("number"),
  // The stations wave's (planning/reference/stations-plan.md, S0, read since S1): what a piece of fuel leaves when it burns out.
  burnsInto: f("text", "the charcoal a fire leaves for each piece of wood burnt out", { refs: { "": "item" } }),
  standsFor: f("text", "an alternative ingredient, as chitin and keratin are one to a recipe", { refs: { "": "item" } }),
  saddle: f("facet", "equipment type DinoSaddle", { refs: { fits: "species/creature", "pulse.ammo": "item/ammo", "pulse.fuel": "item", "pulse.engram": "engram" } }),
  dose: f("facet", "UseItemAddCharacterStatusValues"),
  cooks: f("facet", "", { refs: { into: "item" } }),
  label: f("text", "DescriptiveNameBase"),
  color: f("number"),
  tool: f("facet"),
  ...WEAPON_FIELDS,
  sportBall: f("facet", "A recoverable sports ball", { refs: { prop: "prop/sport" } }),
  wear: f("facet", "equipment type and ItemStatInfos"),
  garment: f("facet", "none: ARK's shirts, pants and hats are armor; here clothing gives none"),
  groom: f("facet", "the scissors and dyes used on a survivor's hair"),
  attachment: f("text", "item type WeaponAttachment"),
  optic: f("facet", "the scope's zoom (ScopeOverlay, FOV)"),
  places: f("list", "StructureToBuild", { refs: { "[]": "structure" }, open: true }),
  deploys: f("text", "the vehicle an assembly deploys", { refs: { "": "species/vehicle" } }),
  craft: f("facet", "BaseCraftingResourceRequirements, BlueprintTimeToCraft, BaseCraftingXP", { refs: { "needs[].item": "item", at: "structure/station" } }),
  description: stub("polish", "text", "ItemDescription"),
  folder: stub("polish", "text", "DefaultFolderPaths"),
  spoilsInto: f("text", "SpoilingItem", { refs: { "": "item" } }),
  blueprint: f("switch", "whether it may be a blueprint (a crafted item may, unless false)"),
  use: f("facet", "UseItemAddCharacterStatusValues and the buffs a consumable gives", { refs: { "buffs[]": "buff" } }),
  glide: f("facet", "none of its own: the Parachute's slow fall and the Glider Suit's glide, as one thing carried"),
  ball: f("facet", "PrimalItem_WeaponEmptyCryopod and the creature it holds", { refs: { full: "item", empty: "item" } }),
  charge: f("switch", "a cryopod's charge, which only a powered cryofridge holds"),
  travels: f("switch", "bPreventUpload, inverted"),
  heavy: f("facet", "none: ARK has nothing too heavy to carry", { refs: { prop: "prop/heavy" } }),
} satisfies Fields<ItemDef>;

const ITEM_SLOTS = { icon, dropped: mesh("may", "{id}/dropped", "core:bag") };
/**
 * An item in the hand that is not a weapon (whose held mesh is its `weapon.mesh`): a pieces asset's held piece, named for
 * its item (tools/art/build.ts, heldOn). ARK holds a shield in the other hand; anything else on the hotbar is taken in
 * hand here when chosen (CMD_SELECT), so a food, a drink or an egg chosen shows in the hand when it has a piece.
 */
const HELD = mesh("may", "{id}", "none");
const ANY_ITEM = ["weight", "label", "color", "craft", "description", "folder", "blueprint", "decomposeHours", "travels"] as const;

/** Every definition by its id. */
const defsById = (input: readonly Content[]): Map<string, Content> => new Map(input.map((d) => [d.id, d]));
/** The item given in place of each, of those met so far (ItemDef.youngFor). */
const youngItems = (): Map<string, string> => new Map();
const sportProps = (): Map<string, string> => new Map();
const heavyProps = (): Map<string, string> => new Map();

const columns = (n: number) => ({
  /** Item columns, zero for content that is not an item. See shared/sim/items.ts. */
  stack: u16(n),
  bulkResource: u8(n),
  weight: f32(n),
  spoilTicks: u32(n),
  /** Per item: 1 where its spoil clock is a charge (ItemDef.charge). A structure that holds one full has `charges`. */
  charge: u8(n),
  /**
   * Soul balls (ItemDef.ball): per item, the item an empty one becomes when it holds a tame, and the item a full one is
   * again when it holds none. 0 for anything else.
   */
  sportBall: list<SportBallProfile>(n),
  sportProp: u16(n),
  sportItem: u16(n),
  /** Per heavy item (ItemDef.heavy): its facet and the prop it lies as; per such prop, its item. 0 or null for anything else. */
  heavy: list<HeavyFacet>(n),
  heavyProp: u16(n),
  heavyItem: u16(n),
  ballFull: u16(n),
  ballEmpty: u16(n),
  /** The armor slot an item is worn in (0 head, 1 torso, 2 hands, 3 legs, 4 feet), or -1. */
  wearSlot: i8(n, -1),
  /** Per item: 1 for a worn piece that flies (WearFacet.jet), and the skin zones it covers, one bit each (WearFacet.covers). */
  wearJet: u8(n),
  wearZones: u32(n),
  /** Per item: what it multiplies the wearer's carrying capacity by (WearFacet.carry), or 0 for none. */
  wearCarry: f32(n),
  /** The wardrobe slot a garment is worn in (WARDROBE_NAMES), or -1. */
  garmentSlot: i8(n, -1),
  /** Per garment: the skin zones it covers, one bit each (shared/anim/skin-zones.ts), and 1 if it takes dye. */
  garmentZones: u32(n),
  garmentDyes: u8(n),
  /** Per item: 1 for scissors (GroomFacet.cut), and the hair colour a hair dye gives (GroomFacet.hair), or -1. */
  groomCut: u8(n),
  groomHair: i8(n, -1),
  /** Per item: a glider's grade, 0 for anything else, and the ticks in the air that cost it one use (GlideFacet). */
  glide: u8(n),
  glideTicks: u32(n),
  /** Uses a tool, weapon or worn piece has at primitive quality. 0 for things that do not wear out. */
  uses: u16(n),
  /** Armor rating of a worn piece at primitive quality. */
  armor: f32(n),
  /** Per placeable item: the structures it may be set down as, the usual one first. Null for everything else. */
  places: list<Uint16Array>(n),
  /** Per assembly item: deployed vehicle kind, or 0. */
  vehicleDeploy: u16(n),
  /** Per item: the species it is a saddle for (0 if it is no saddle), and the armor it gives. */
  saddleFits: u16(n),
  saddleArmor: f32(n),
  /** Per item: the seats a saddle puts on the creature that wears it, or null for an item that is no saddle. */
  saddleSeats: list<readonly Seat[]>(n),
  /** A powered saddle's input button, ammunition and unlock. */
  saddlePulse: list<SaddlePulse<number, number>>(n),
  /** Rounds fired by paired saddle apertures. */
  saddleAmmo: new Set<number>(),
  /** Per item: the torpor a dose gives and the seconds it takes (0 if it is no dose). */
  doseTorpor: f32(n),
  doseSeconds: f32(n),
  /** Per item: the ticks one burns (0 if it is no fuel), what it becomes over a fire (0 for nothing), and the ticks that takes. */
  fuelTicks: u32(n),
  cooksInto: u16(n),
  cookTicks: u32(n),
  /** Per item: what it becomes when it spoils (ItemDef.spoilsInto), or 0 for nothing. */
  spoilsInto: u16(n),
  /** Per item that can be made: the ingredients as pairs of item and count, and how many one crafting makes. Null for everything else. */
  recipeOf: list<Uint16Array>(n),
  recipeMakes: u16(n),
  /** Per item: the station it is made at (a structure's content index), or 0 for one made in the hands. */
  craftAt: u16(n),
  /** Per item: 1 if it may be a blueprint (ItemDef.blueprint), which takes a craft facet. */
  blueprints: u8(n),
  /**
   * Per item: the ticks one lies on the ground before it is gone, or 0 for as long as any dropped stack; and what a young
   * body gives in its place (0 for itself).
   */
  decomposeTicks: u32(n),
  youngItem: u16(n),
  /** Per item: what one piece leaves in the fire when it has burnt out (0 for nothing). */
  burnsInto: u16(n),
  /** Per item: the other materials a recipe takes in its place (ItemDef.standsFor, both ways). Null for most. */
  alike: list<Uint16Array>(n),
  /** Per item: the material it says it stands for (ItemDef.standsFor), or 0: the one name a count of the group goes by. */
  standsFor: u16(n),
});

export const items: Kind<ItemDef, ReturnType<typeof columns>> = {
  type: "item",
  fields: FIELDS,
  rows: [
    row("item", "item", FIELDS, { abstract: true, ark: "PrimalItem", shelf: "items", doc: "Anything that is carried." }),
    row("item/resource", "item", FIELDS, { parent: "item", ark: "PrimalItemResource_", shelf: "items/resources", must: ["stack"], may: [...ANY_ITEM, "fuel", "burnsInto", "standsFor", "spoilHours", "spoilsInto", "youngFor", "ammo"], slots: { shot: { ...mesh("may", "{ammo.mesh}", "core:tracer"), when: "ammo" }, flash: { ...mesh("may", "{ammo.bolt.flash}", "none"), when: "ammo" }, burst: { ...mesh("may", "{ammo.bolt.burst}", "none"), when: "ammo" }, ...ITEM_SLOTS }, doc: "A material: gathered, stacked, and spent in crafting. One a weapon fires, as a slingshot fires stone, has an ammo facet." }),
    row("item/consumable", "item", FIELDS, { parent: "item", ark: "PrimalItemConsumable_", shelf: "items/consumables", must: ["stack"], may: [...ANY_ITEM, "eat", "dose", "spoilHours", "spoilsInto", "cooks", "fuel", "burnsInto", "youngFor", "use"], any: ["eat", "dose", "use"], slots: { held: HELD, ...ITEM_SLOTS }, doc: "Something eaten, drunk or fed for what it does to a body." }),
    row("item/weapon", "item", FIELDS, { parent: "item", ark: "PrimalItem_Weapon", shelf: "items/weapons", must: ["stack", "weapon"], may: [...ANY_ITEM, "tool", "ammo", "optic", "sportBall"], slots: { held: mesh("must", "{weapon.mesh}", "none"), shot: { ...mesh("may", "{ammo.mesh}", "core:tracer"), when: "ammo" }, flash: { ...mesh("may", "{ammo.bolt.flash}", "none"), when: "ammo" }, burst: { ...mesh("may", "{ammo.bolt.burst}", "none"), when: "ammo" }, ...ITEM_SLOTS }, doc: "Held in the hand to strike, shoot or throw. A hatchet or pick is a weapon that is also a tool. A thrown one with an ammo facet of its own flies and hits as an arrow does (the bola)." }),
    row("item/ball", "item", FIELDS, { parent: "item/weapon", ark: "PrimalItem_WeaponEmptyCryopod", shelf: "items/balls", must: ["stack", "weapon", "ball"], may: [...ANY_ITEM, "spoilHours", "spoilsInto", "charge"], slots: { held: mesh("must", "{weapon.mesh}", "none"), ...ITEM_SLOTS }, doc: "Held in the hand: a click keeps the tame looked at in it, or looses the one it holds." }),
    row("item/ammo", "item", FIELDS, { parent: "item", ark: "PrimalItemAmmo_", shelf: "items/ammo", must: ["stack", "ammo"], may: [...ANY_ITEM, "spoilHours", "spoilsInto"], slots: { shot: mesh("may", "{ammo.mesh}", "core:tracer"), flash: mesh("may", "{ammo.bolt.flash}", "none"), burst: mesh("may", "{ammo.bolt.burst}", "none"), ...ITEM_SLOTS }, doc: "What a bow or gun fires." }),
    row("item/attachment", "item", FIELDS, { parent: "item", ark: "item type WeaponAttachment", shelf: "items/attachments", must: ["stack", "attachment"], may: [...ANY_ITEM, "optic"], slots: ITEM_SLOTS, doc: "Fitted to a weapon that takes it. A sight has an optic facet: how many times it magnifies." }),
    row("item/equipment", "item", FIELDS, { parent: "item", abstract: true, ark: "item type Equipment", shelf: "items/equipment", doc: "Worn by a body, in a slot." }),
    row("item/armor", "item", FIELDS, { parent: "item/equipment", ark: "PrimalItemArmor_, hat to boots", shelf: "items/armor", must: ["stack", "wear"], may: [...ANY_ITEM, "optic"], slots: { worn: mesh("must", "{body}/armor/{wear.set}/{wear.slot}", "{body}/{wear.slot}"), vents: mesh("may", "{body}/armor/{wear.set}/{wear.vents}", "none"), ...ITEM_SLOTS }, doc: "A piece worn on the head, torso, hands, legs or feet." }),
    row("item/saddle", "item", FIELDS, { parent: "item/equipment", ark: "PrimalItemArmor_, DinoSaddle", shelf: "items/saddles", must: ["stack", "saddle"], may: ANY_ITEM, slots: { worn: mesh("may", "{id}/worn", "none"), ...ITEM_SLOTS }, doc: "Worn by a tamed creature so that it can be ridden. Drawn as its worn mesh on the creature's bones, unless the creature has a saddled model, which is drawn in place of both." }),
    row("item/structure", "item", FIELDS, { parent: "item", ark: "PrimalItemStructure_", shelf: "items/structures", must: ["stack", "places"], may: ANY_ITEM, slots: { preview: mesh("may", "{id}/preview", "#mesh"), ...ITEM_SLOTS }, doc: "Set down as a structure." }),
    row("item/vehicle", "item", FIELDS, { parent: "item", ark: "a deployable vehicle assembly", shelf: "items/vehicles", must: ["stack", "deploys"], may: ANY_ITEM, slots: { preview: mesh("may", "{deploys}", "box"), ...ITEM_SLOTS }, doc: "A completed assembly placed as a vehicle on a clear supporting surface." }),
    row("item/egg", "item", FIELDS, { parent: "item/consumable", ark: "PrimalItemConsumable_Egg_", shelf: "items/eggs", must: ["stack"], may: [...ANY_ITEM, "eat", "spoilHours", "spoilsInto"], slots: { held: HELD, ...ITEM_SLOTS }, doc: "An egg in the hand, eaten or set down. A fertilised one stacks to 1, keeps its young and does not hatch while held." }),
    row("item/feces", "item", FIELDS, { parent: "item/resource", ark: "the feces items, small to massive", shelf: "items/feces", must: ["stack"], may: [...ANY_ITEM, "spoilHours", "spoilsInto", "fuel"], slots: ITEM_SLOTS, doc: "What a creature leaves when it defecates, a size for each kind of creature." }),
    row("item/glider", "item", FIELDS, { parent: "item", ark: "PrimalItemConsumable_Parachute, and the Glider Suit skin", shelf: "items/gliders", must: ["stack", "glide"], may: ANY_ITEM, slots: { held: HELD, wing_r: mesh("may", "{id}/wing_r", "none"), wing_l: mesh("may", "{id}/wing_l", "none"), ...ITEM_SLOTS }, doc: "Carried anywhere in the bag, and opened in the air to glide: a wing for each hand, and folded in the hand when chosen." }),
    row("item/shield", "item", FIELDS, { parent: "item/equipment", ark: "equipment type Shield", status: "stub", waits: "cosmetics", shelf: "items/shields", must: ["stack"], may: ANY_ITEM, slots: { held: HELD, ...ITEM_SLOTS }, doc: "Held in the other hand to block." }),
    row("item/garment", "item", FIELDS, { parent: "item/equipment", ark: "the cloth and hide pieces' look, without their armor", shelf: "items/garments", must: ["stack", "garment"], may: ANY_ITEM, slots: ITEM_SLOTS, doc: "Clothing worn in a wardrobe slot (top, bottom, outer, shoes, hat): drawn over the body, under any armor, giving none. Each one carries its edition and dye in its slot." }),
    row("item/costume", "item", FIELDS, { parent: "item/equipment", ark: "equipment types Costume and Trophy", status: "stub", waits: "cosmetics", shelf: "items/costumes", must: ["stack"], may: ANY_ITEM, slots: ITEM_SLOTS, doc: "Worn for its look alone." }),
    row("item/skin", "item", FIELDS, { parent: "item", ark: "PrimalItemSkin_", status: "stub", waits: "cosmetics", shelf: "items/skins", must: ["stack"], may: ANY_ITEM, slots: ITEM_SLOTS, doc: "Changes the look of the item it is put on." }),
    row("item/dye", "item", FIELDS, { parent: "item", ark: "PrimalItemDye_", status: "partial", waits: "cosmetics", shelf: "items/dyes", must: ["stack"], may: [...ANY_ITEM, "groom"], slots: ITEM_SLOTS, doc: "Colours a region of what it is used on. A hair dye (groom.hair) colours a survivor's hair and is used up; dyeing what is built or worn waits." }),
    row("item/scissors", "item", FIELDS, { parent: "item", ark: "PrimalItem_WeaponScissors", shelf: "items/scissors", must: ["stack", "groom"], may: ANY_ITEM, slots: ITEM_SLOTS, doc: "Cuts a survivor's hair or beard to a shorter stage, its own or a tribe mate's near it. It is kept." }),
    row("item/instrument", "item", FIELDS, { parent: "item", ark: "PrimalItem_WeaponSpyglass, _WeaponCompass, _WeaponGPS, _WeaponMagnifyingGlass, PrimalItemRadio", status: "partial", waits: "instruments", shelf: "items/instruments", must: ["stack"], may: [...ANY_ITEM, "optic"], slots: { held: HELD, ...ITEM_SLOTS }, doc: "Held to look through or to read. Blocked out: it is made, carried and dropped, and does nothing in the hand yet." }),
    row("item/heavy", "item", FIELDS, { parent: "item", ark: "none: ARK has nothing too heavy to carry", shelf: "items/heavy", must: ["stack", "heavy"], may: ["label", "color", "description", "folder"], slots: { world: mesh("may", "{id}", "none"), icon }, doc: "Too heavy to carry: it lies in the world as its prop, and a survivor or a ridden creature drags it. It is never in an inventory." }),
    row("item/artifact", "item", FIELDS, { parent: "item", ark: "PrimalItemArtifact_", status: "stub", waits: "bosses", shelf: "items/artifacts", must: ["stack"], may: ANY_ITEM, slots: ITEM_SLOTS, doc: "Found once in its place and spent to call a boss." }),
  ],
  check(d, cx) {
    const { errors, positive, once } = cx;
    if (!(Number.isInteger(d.stack) && d.stack >= 1 && d.stack <= 65535)) errors.push(`${d.id}: stack must be a whole number from 1 to 65535`);
    if (d.sportBall) {
      const ball = d.sportBall;
      if (d.weapon?.kind !== "thrown" || !d.weapon.draw || d.ammo || d.weapon.fuse !== undefined) errors.push(`${d.id}: a sports ball needs a charged throw`);
      if (!Array.isArray(ball.grips) || !ball.grips.length || new Set(ball.grips).size !== ball.grips.length ||
          !ball.grips.every(g => Number.isInteger(g) && g >= 0 && g < SPORT_GRIPS.length)) errors.push(`${d.id}: a sports ball needs distinct supported grips`);
      positive(d, "sportBall.radius", ball.radius, 2);
      positive(d, "sportBall.mass", ball.mass, 50);
      positive(d, "sportBall.speed", ball.speed, 80);
      for (const key of ["drag", "rolling", "balance", "damage", "rebound"] as const) {
        if (!Number.isFinite(ball[key]) || ball[key] < 0 || (key === "rebound" && ball[key] > 1)) errors.push(`${d.id}: invalid sportBall.${key}`);
      }
    }
    if (d.heavy) {
      const h = d.heavy, c = h.capsule;
      if (d.stack !== 1 || d.craft || d.blueprint === true) errors.push(`${d.id}: a heavy thing stacks to 1 and is never made`);
      positive(d, "heavy.mass", h.mass, 100000);
      positive(d, "heavy.capsule.radius", c?.radius, 2);
      if (!(Number.isFinite(c?.from) && Number.isFinite(c?.to) && c.to - c.from > 0 && c.to - c.from <= 64)) errors.push(`${d.id}: heavy.capsule runs from \`from\` up to \`to\`, at most 64 m`);
      for (const key of ["hand", "mouth"] as const) {
        const points = h[key];
        if (!Array.isArray(points) || points.length === 0 || !points.every((p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite))) errors.push(`${d.id}: heavy.${key} needs at least one point [x, y, z]`);
      }
      const b = h.blade;
      if (b && !(Number.isFinite(b.from) && Number.isFinite(b.to) && b.to > b.from && b.from >= c.from - c.radius - 1e-6 && b.to <= c.to + c.radius + 1e-6)) errors.push(`${d.id}: heavy.blade runs from \`from\` up to \`to\`, within its capsule`);
    }
    if (d.deploys !== undefined && (d.stack !== 1 || d.places !== undefined || d.weapon !== undefined || d.eat !== undefined)) errors.push(`${d.id}: a vehicle assembly stacks to 1 and has no other use`);
    if (d.craft) {
      if (d.craft.count !== undefined) positive(d, "craft.count", d.craft.count, 1000);
      positive(d, "craft.seconds", d.craft.seconds, 86400);
      if (!Array.isArray(d.craft.needs) || d.craft.needs.length === 0) errors.push(`${d.id}: craft needs at least one ingredient`);
      if (d.craft.level !== undefined) positive(d, "craft.level", d.craft.level, 1000);
    }
    if (d.weight !== undefined && !(d.weight >= 0)) errors.push(`${d.id}: weight must not be negative`);
    if (d.saddle) {
      const pulse = d.saddle.pulse;
      if (pulse) {
        if (pulse.trigger !== undefined && pulse.trigger !== "secondary" && pulse.trigger !== "special") errors.push(d.id + ": unknown saddle pulse trigger");
        if (pulse.volley !== undefined && (!Number.isInteger(pulse.volley) || pulse.volley <= 0 || pulse.volley >= pulse.interval)) errors.push(d.id + ": volley must precede reload");
        positive(d, "saddle.pulse.interval", pulse.interval, 600);
        if (!Number.isInteger(pulse.interval) || pulse.sockets.length !== 2 || !pulse.sockets.every(Boolean) || pulse.sockets[0] === pulse.sockets[1]) errors.push(d.id + ": saddle pulse needs two distinct sockets and a whole tick interval");
      }
      try {
        if (d.saddle.seats?.length !== 0 || d.saddle.fits !== "core:hyaenodon") validateSeats(d.saddle.seats, 0, "saddle");
      } catch (e) { errors.push(`${d.id}: ${(e as Error).message}`); }
    }
    if (d.optic) {
      // At least 1x, at most MAX_ZOOM; a zooming one's steps rise inside its range.
      const { min, max = min, steps = [] } = d.optic;
      if (!(min >= 1 && max >= min && max <= MAX_ZOOM)) errors.push(`${d.id}: optic must magnify from at least 1 to at most ${MAX_ZOOM}, min first`);
      if (steps.some((z, k) => !(z >= min && z <= max && (k === 0 || z > steps[k - 1]!)))) errors.push(`${d.id}: optic.steps must rise from optic.min to optic.max`);
      if (d.optic.window && !d.optic.window.every((w) => w > 0 && w <= 1)) errors.push(`${d.id}: optic.window must be two shares of the screen's height, above 0 and at most 1`);
    }
    if (d.fuel !== undefined) positive(d, "fuel", d.fuel, MAX_BURN_SECONDS);
    if (d.cooks !== undefined) positive(d, "cooks.seconds", d.cooks.seconds, MAX_BURN_SECONDS);
    if (d.spoilHours !== undefined && !(d.spoilHours > 0 && d.spoilHours <= MAX_SPOIL_HOURS)) errors.push(`${d.id}: spoilHours must be above 0 and at most ${MAX_SPOIL_HOURS}`);
    if (d.decomposeHours !== undefined && !(d.decomposeHours > 0 && d.decomposeHours <= MAX_SPOIL_HOURS)) errors.push(`${d.id}: decomposeHours must be above 0 and at most ${MAX_SPOIL_HOURS}`);
    // Anything that wears out, holds rounds or takes an attachment cannot stack.
    if ((d.weapon || d.wear || d.tool) && d.stack !== 1 && d.weapon?.kind !== "thrown") errors.push(`${d.id}: a tool, weapon or worn piece must have stack 1`);
    if (d.glide) {
      if (!(Number.isInteger(d.glide.grade) && d.glide.grade >= 1 && d.glide.grade <= 3)) errors.push(`${d.id}: glide.grade must be 1, 2 or 3`);
      positive(d, "glide.uses", d.glide.uses, 60000);
      positive(d, "glide.seconds", d.glide.seconds, 3600);
      // Its wear is the slot's durability, which one of a kind has.
      if (d.stack !== 1 || d.weapon || d.wear || d.tool || d.use?.holds) errors.push(`${d.id}: a glider stacks to 1 and wears no other durability`);
    }
    if (d.charge && (d.spoilHours === undefined || d.stack !== 1)) errors.push(`${d.id}: only an item that spoils and stacks to 1 has a charge`);
    if (d.ball) {
      // An empty ball names its full form and a full one its empty, and each is the other's.
      const other = d.ball.full ?? d.ball.empty;
      const o = other === undefined ? undefined : once(defsById).get(other);
      if ((d.ball.full === undefined) === (d.ball.empty === undefined)) errors.push(`${d.id}: a ball names its full item or its empty one, and not both`);
      else if (o?.type !== "item" || !o.ball || (d.ball.full !== undefined ? o.ball.empty : o.ball.full) !== d.id) errors.push(`${d.id}: ${other} is not the ball that names it back`);
      if (d.stack !== 1 || d.weapon?.kind !== "thrown") errors.push(`${d.id}: a ball stacks to 1 and is thrown`);
      if (d.ball.empty !== undefined && (!d.charge || d.spoilsInto !== d.ball.empty || d.craft)) errors.push(`${d.id}: a full ball has a charge, spoils into its empty item and is never made`);
      // The client draws every ball's show on one timeline, so an empty ball and its full one time alike.
      const act = d.weapon ? weaponParams(d.weapon) : null;
      if (!act || act.swingTicks !== BALL_TICKS || act.strikeTick !== BALL_RELEASE || act.once !== true) errors.push(`${d.id}: a ball's act is ${BALL_TICKS} ticks, leaves the hand at tick ${BALL_RELEASE} and is once a press`);
    }
    weaponFaults(d, cx);
    if (d.wear) {
      if (!WEAR_SLOTS.includes(d.wear.slot)) errors.push(`${d.id}: wear.slot must be one of ${WEAR_SLOTS.join(", ")}`);
      if (!(d.wear.armor >= 0)) errors.push(`${d.id}: wear.armor must not be negative`);
      positive(d, "wear.uses", d.wear.uses, 60000);
      const c = d.wear.covers;
      if (c !== undefined && (!Array.isArray(c) || c.some((z) => !Number.isInteger(z) || z < 0 || z >= SKIN_ZONE_COUNT))) errors.push(`${d.id}: wear.covers lists skin zones, 0 to ${SKIN_ZONE_COUNT - 1}`);
    }
    if (d.garment) {
      const g = d.garment;
      if (!(WARDROBE_NAMES as readonly string[]).includes(g.slot)) errors.push(`${d.id}: garment.slot must be one of ${WARDROBE_NAMES.join(", ")}`);
      if (!Array.isArray(g.covers) || g.covers.some((z) => !Number.isInteger(z) || z < 0 || z >= SKIN_ZONE_COUNT)) errors.push(`${d.id}: garment.covers lists skin zones, 0 to ${SKIN_ZONE_COUNT - 1}`);
      if (d.stack !== 1 || d.wear || d.weapon || d.tool) errors.push(`${d.id}: a garment stacks to 1 and is no armor, weapon or tool`);
    }
    if (d.groom) {
      const g = d.groom;
      if ((g.cut === true) === (g.hair !== undefined)) errors.push(`${d.id}: groom either cuts or gives a hair colour`);
      if (g.hair !== undefined && !(Number.isInteger(g.hair) && g.hair >= 0 && g.hair < HAIR_COLORS)) errors.push(`${d.id}: groom.hair is a hair colour, 0 to ${HAIR_COLORS - 1}`);
    }
    if (d.spoilsInto !== undefined && (d.spoilsInto === d.id || d.spoilHours === undefined)) errors.push(`${d.id}: spoilsInto names another item, and only something that spoils has it`);
    // A blueprint crafts what it is of, so only an item that is crafted may be one.
    if (d.blueprint === true && !d.craft) errors.push(`${d.id}: only an item that is crafted may be a blueprint`);
    // What using one does (server/use.ts). Over time only health and torpor, which buffs carry; the rest at once.
    const use = d.use;
    for (const a of use?.adds ?? []) {
      const timed = a.seconds !== undefined;
      if (!(timed ? USE_OVER_TIME : USE_AT_ONCE).includes(a.stat)) errors.push(`${d.id}: use.adds may change ${(timed ? USE_OVER_TIME : USE_AT_ONCE).join(", ")}${timed ? " over time" : ""}, not "${a.stat}"`);
      if (!(Number.isFinite(a.amount) && a.amount !== 0 && (!timed || a.amount > 0))) errors.push(`${d.id}: use.adds amount must be a number other than 0, and above 0 over time`);
      if (timed) positive(d, "use.adds seconds", a.seconds!, MAX_BURN_SECONDS);
    }
    if (use?.holds) {
      positive(d, "use.holds.water", use.holds.water, 60000);
      positive(d, "use.holds.each", use.holds.each, use.holds.water);
      // The water is held as the slot's durability, which one of a kind has.
      if (d.stack !== 1 || d.eat || d.dose || d.weapon || d.wear || d.tool) errors.push(`${d.id}: a vessel stacks to 1, wears no durability of its own, and is drunk from, not eaten`);
    }
  },
  among(d, cx) {
    const { errors, once } = cx;
    if (d.places && d.places.length === 0) errors.push(`${d.id}: places must name at least one structure`);
    // A recipe counts an ingredient together with what stands for it, so one that names both would count each twice.
    const defs = once(defsById), root = (id: string): string => { const it = defs.get(id); return it?.type === "item" && it.standsFor ? it.standsFor : id; };
    const named = d.craft?.needs.map((n) => root(n.item)) ?? [];
    if (new Set(named).size < new Set(d.craft?.needs.map((n) => n.item)).size) errors.push(`${d.id}: its recipe names an ingredient and what stands for it`);
    if (d.standsFor !== undefined && (d.standsFor === d.id || root(d.standsFor) !== d.standsFor)) errors.push(`${d.id}: standsFor names another item, which stands for none`);
    ammoFaults(d, cx);
    if (d.sportBall) {
      const ball = d.sportBall, prop = once(defsById).get(ball.prop);
      if (prop?.type !== "prop" || prop.class !== "sport" || prop.slots !== 1 || !prop.pitched ||
          prop.radius !== ball.radius || prop.height !== ball.radius * 2) errors.push(`${d.id}: its loose prop must fit one ball of the same radius`);
      const used = once(sportProps);
      if (used.has(ball.prop)) errors.push(`${d.id}: ${used.get(ball.prop)} already uses this loose ball`);
      used.set(ball.prop, d.id);
    }
    if (d.heavy) {
      const h = d.heavy;
      const prop = once(defsById).get(h.prop);
      if (prop?.type !== "prop" || prop.class !== "heavy") errors.push(`${d.id}: heavy.prop must be a prop/heavy`);
      const used = once(heavyProps);
      if (used.has(h.prop)) errors.push(`${d.id}: ${used.get(h.prop)} already lies as ${h.prop}`);
      used.set(h.prop, d.id);
    }
    if (d.youngFor !== undefined) {
      const young = once(youngItems);
      const other = young.get(d.youngFor);
      if (other !== undefined) errors.push(`${d.id}: ${other} is already given in place of "${d.youngFor}"`);
      young.set(d.youngFor, d.id);
    }
  },
  columns,
  fill(d, i, reg) {
    reg.stack[i] = d.stack;
    if (d.class === "resource" && d.stack > 1 && !d.spoilHours) reg.bulkResource[i] = 1;
    reg.weight[i] = d.weight ?? 0.1;
    // At least 1 tick, because 0 means the item never spoils.
    reg.spoilTicks[i] = d.spoilHours !== undefined ? Math.max(1, Math.round(d.spoilHours * GAME_HOUR_TICKS)) : 0;
    reg.decomposeTicks[i] = d.decomposeHours !== undefined ? Math.max(1, Math.round(d.decomposeHours * GAME_HOUR_TICKS)) : 0;
    if (d.charge) reg.charge[i] = 1;
    if (d.wear) reg.wearSlot[i] = WEAR_SLOTS.indexOf(d.wear.slot);
    if (d.wear?.jet) reg.wearJet[i] = 1;
    if (d.wear?.carry) reg.wearCarry[i] = d.wear.carry;
    if (d.wear?.covers) reg.wearZones[i] = d.wear.covers.reduce((m, z) => (m | (1 << z)) >>> 0, 0);
    if (d.garment) {
      reg.garmentSlot[i] = WARDROBE_NAMES.indexOf(d.garment.slot);
      reg.garmentZones[i] = d.garment.covers.reduce((m, z) => (m | (1 << z)) >>> 0, 0);
      reg.garmentDyes[i] = d.garment.dyes ? 1 : 0;
    }
    if (d.groom?.cut) reg.groomCut[i] = 1;
    if (d.groom?.hair !== undefined) reg.groomHair[i] = d.groom.hair;
    reg.uses[i] = d.wear?.uses ?? d.weapon?.uses ?? d.tool?.uses ?? d.glide?.uses ?? 0;
    if (d.glide) {
      reg.glide[i] = d.glide.grade;
      reg.glideTicks[i] = Math.max(1, Math.round(d.glide.seconds * TICK_RATE));
    }
    reg.armor[i] = d.wear?.armor ?? 0;
  },
  link(d, i, reg) {
    if (d.places) {
      reg.places[i] = Uint16Array.from(d.places, (id) => reg.index.get(id)!);
      // Every form of a piece maps back to the one item.
      for (const s of reg.places[i]!) if (reg.pieceItem[s] === 0) reg.pieceItem[s] = i;
    }
    if (d.youngFor !== undefined) reg.youngItem[reg.index.get(d.youngFor)!] = i;
    if (d.saddle) {
      reg.saddleFits[i] = reg.index.get(d.saddle.fits)!;
      reg.saddleArmor[i] = d.saddle.armor;
      reg.saddleSeats[i] = d.saddle.seats.length ? d.saddle.seats : null;
      const pulse = d.saddle.pulse;
      if (pulse) {
        const ammo = reg.index.get(pulse.ammo)!;
        reg.saddleAmmo.add(ammo);
        reg.saddlePulse[i] = { ...pulse, trigger: pulse.trigger === "special" ? BTN_MELEE : BTN_SECONDARY, ammo, fuel: reg.index.get(pulse.fuel)!, engram: reg.index.get(pulse.engram)! };
        reg.power[i] = 1;
      }
    }
    if (d.deploys !== undefined) reg.vehicleDeploy[i] = reg.index.get(d.deploys)!;
    if (d.dose) {
      reg.doseTorpor[i] = d.dose.torpor;
      reg.doseSeconds[i] = d.dose.seconds;
    }
    // At least 1 tick, because 0 means it is no fuel.
    reg.fuelTicks[i] = d.fuel !== undefined ? Math.max(1, Math.round(d.fuel * TICK_RATE)) : 0;
    if (d.cooks) {
      reg.cooksInto[i] = reg.index.get(d.cooks.into)!;
      reg.cookTicks[i] = Math.max(1, Math.round(d.cooks.seconds * TICK_RATE));
    }
    if (d.spoilsInto !== undefined) reg.spoilsInto[i] = reg.index.get(d.spoilsInto)!;
    if (d.sportBall) {
      const prop = reg.index.get(d.sportBall.prop)!;
      reg.sportBall[i] = d.sportBall;
      reg.sportProp[i] = prop;
      reg.sportItem[prop] = i;
    }
    if (d.heavy) {
      const prop = reg.index.get(d.heavy.prop)!;
      reg.heavy[i] = d.heavy;
      reg.heavyProp[i] = prop;
      reg.heavyItem[prop] = i;
    }
    if (d.ball?.full !== undefined) reg.ballFull[i] = reg.index.get(d.ball.full)!;
    if (d.ball?.empty !== undefined) reg.ballEmpty[i] = reg.index.get(d.ball.empty)!;
    if (d.burnsInto !== undefined) reg.burnsInto[i] = reg.index.get(d.burnsInto)!;
    if (d.standsFor !== undefined) {
      // One group of all that stand for one another: each member's row lists the rest.
      const other = reg.index.get(d.standsFor)!;
      reg.standsFor[i] = other;
      const group =[...new Set([i, other, ...(reg.alike[i] ?? []), ...(reg.alike[other] ?? [])])];
      for (const m of group) reg.alike[m] = Uint16Array.from(group.filter((k) => k !== m));
    }
    if (d.craft) {
      reg.recipeOf[reg.index.get(d.id)!] = Uint16Array.from(d.craft.needs.flatMap((need) => [reg.index.get(need.item)!, need.count]));
      reg.recipeMakes[reg.index.get(d.id)!] = d.craft.count ?? 1;
      if (d.craft.at !== undefined) reg.craftAt[reg.index.get(d.id)!] = reg.index.get(d.craft.at)!;
      // What a fire makes by itself is made from no blueprint.
      if (d.blueprint !== false && !d.craft.fired) reg.blueprints[reg.index.get(d.id)!] = 1;
    }
  },
};
