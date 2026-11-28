// Cast's verbs, as the catalogue sees them: for each kind of script step, what it needs of the engine, what makes one
// sound, and how long one takes. The stage runs each in server/cast/verbs/<verb>.ts. A new verb is a member of `Step`
// (catalogue.ts), a spec here, and a file there with its line in server/cast/verbs/index.ts.

import { MATERIALS, ORDERS, PIN_ATS, SPOT_TAGS, scriptsOf, type Archetype, type Capability, type Known, type Role, type Scene, type SpotTag, type Step } from "./catalogue.ts";

export type StepKind = Step["do"];
export type StepOf<K extends StepKind> = Extract<Step, { do: K }>;

/** What a verb's check may look up beside the step: the world's emotes, items and species, the archetypes and scenes,
 * and the steps of the role's script (in its beat) the step is one of. */
export interface CheckWith {
  known: Known;
  archetypes: ReadonlyMap<string, Archetype>;
  scenes: ReadonlyMap<string, Scene>;
  steps: readonly Step[];
}

export interface VerbSpec<S extends Step = Step> {
  do: S["do"];
  /** The capability a scene that uses it must list in its needs. */
  needs?: Capability;
  /** Whether a creature role's animal may use it ("yes"), only an animal may ("only"), or none may (unset). */
  beast?: "yes" | "only";
  /** Every problem with one step, as words after "scene s: role r: verb: ". */
  check(st: S, scene: Scene, role: Role, index: number, w: CheckWith): string[];
  /** Problems across a whole scene, as whole lines. */
  scene?(scene: Scene): string[];
  /** Seconds one takes on the whole, for a scene's timed length; `own` holds the steps' before it. */
  seconds?(st: S, own: readonly number[], index: number): number;
}

export const isTarget = (t: unknown): boolean =>
  t === "place" || t === "slot" || t === "player" || t === "culprit" || t === "out" || t === "wild" ||
  (typeof t === "object" && t !== null && (typeof (t as { role?: unknown }).role === "string" || SPOT_TAGS.includes((t as { spot?: SpotTag }).spot!)));

export const range = (r: unknown, lo = 0): boolean => Array.isArray(r) && r.length === 2 && r.every((n) => typeof n === "number" && n >= lo) && r[0] <= r[1];

const mid = (s: [number, number]) => (s[0] + s[1]) / 2;

/** An unknown target, or a role the scene does not have. */
function target(t: unknown, scene: Scene): string[] {
  const out: string[] = [];
  if (!isTarget(t)) out.push("an unknown target");
  if (t && typeof t === "object" && "role" in t && !scene.roles.some((r) => r.role === (t as { role: string }).role)) out.push(`role ${(t as { role: string }).role} is not in the scene`);
  return out;
}

const pace = (p: unknown, also?: string) => (p === undefined || p === "stroll" || p === "walk" || p === "run" || p === also ? [] : [`pace is stroll, walk${also ? ", run or " + also : " or run"}`]);
const seconds = (s: unknown) => (range(s) ? [] : ["s wants a range of seconds"]);

export const VERB_SPECS: { readonly [K in StepKind]: VerbSpec<StepOf<K>> } = {
  goto: { do: "goto", beast: "yes", check: (st, sc) => [...target(st.to, sc), ...pace(st.pace)] },
  wait: { do: "wait", beast: "yes", check: (st) => seconds(st.s), seconds: (st) => mid(st.s) },
  face: { do: "face", beast: "yes", check: (st, sc) => target(st.to, sc) },
  emote: {
    do: "emote",
    check: (st, _sc, _r, _i, w) => [...(w.known.emotes.has(st.emote) ? [] : [`${st.emote} is no emote`]), ...(st.s ? seconds(st.s) : [])],
    seconds: (st) => (st.s ? mid(st.s) : 0),
  },
  say: {
    do: "say",
    check: (st, sc, r, _i, w) => r.archetypes.filter((a) => w.archetypes.has(a) && !(w.archetypes.get(a)!.lines[st.line]?.length || sc.lines?.[st.line]?.length)).map((a) => `${a} has no lines for ${st.line}`),
  },
  hold: { do: "hold", check: (st, _sc, _r, _i, w) => (w.known.items.has(st.item) ? [] : [`${st.item} is no item`]) },
  queue: { do: "queue", needs: "queue", check: () => [] },
  serve: { do: "serve", needs: "queue", check: (st) => seconds(st.s), seconds: (st) => mid(st.s) },
  drive: { do: "drive", needs: "drive", check: (st, sc) => target(st.to, sc) },
  ride: {
    do: "ride",
    needs: "drive",
    check: (st, sc, r) =>
      !sc.roles.some((x) => x.role === st.with) || st.with === r.role ? [`rides with role ${st.with}, which is not another role of the scene`]
      : !scriptsOf(sc).some((s) => s[st.with]?.some((x) => x.do === "drive" || x.do === "sail" || x.do === "fly")) ? [`role ${st.with} never drives, sails or flies`]
      : [],
  },
  sail: { do: "sail", needs: "sail", check: (st, sc) => target(st.to, sc), seconds: () => 60 },
  fly: {
    do: "fly",
    needs: "fly",
    check: (st, sc) => [
      ...target(st.to, sc),
      ...(st.hover !== undefined ? seconds(st.hover) : []),
      ...(st.land !== undefined && typeof st.land !== "boolean" ? ["land is true or false"] : []),
      ...(st.land && st.hover ? ["lands or hovers, not both"] : []),
      ...(st.round === undefined || (typeof st.round === "number" && st.round >= 30 && st.round <= 600) ? [] : ["round is metres from 30 to 600"]),
    ],
    seconds: (st) => 45 + (st.hover ? mid(st.hover) : 0) + (st.round ? (st.round * Math.PI * 2) / 20 : 0),
  },
  attack: { do: "attack", beast: "yes", check: (st, sc) => target(st.target, sc) },
  shoot: {
    do: "shoot",
    needs: "shoot",
    check: (st, sc) => [
      ...target(st.target, sc),
      ...(st.target === "out" || st.target === "slot" ? ["shoots at a role, a player, the culprit, the place or a spot"] : []),
      ...(st.s ? seconds(st.s) : []),
    ],
    seconds: (st) => (st.s ? mid(st.s) : 10),
  },
  sync: {
    do: "sync",
    beast: "yes",
    check: () => [],
    // Within each beat: a role with no script there would never come to it.
    scene: (sc) => scriptsOf(sc).flatMap((script) => {
      const syncs = new Map<string, number>();
      for (const r of sc.roles) for (const st of script[r.role] ?? []) if (st.do === "sync") syncs.set(st.name, (syncs.get(st.name) ?? 0) + 1);
      return [...syncs].filter(([, n]) => n !== sc.roles.length).map(([name, n]) => `scene ${sc.id}: sync ${name} must be in every role's script once (it is in ${n} of ${sc.roles.length})`);
    }),
  },
  again: {
    do: "again",
    beast: "yes",
    check: (st, _sc, _r, i, w) => {
      const out: string[] = [];
      if (!Number.isInteger(st.from) || st.from < 0 || st.from >= i) out.push("from wants a step before it");
      if (!range(st.times)) out.push("times wants a range of at least 0");
      if (w.steps.slice(Math.max(0, st.from), i).some((x) => x.do === "sync")) out.push("a loop may not hold a sync");
      return out;
    },
    // The steps it loops over, again as many times as it means on the whole.
    seconds: (st, own, i) => own.slice(st.from, i).reduce((a, b) => a + b, 0) * mid(st.times),
  },
  leave: { do: "leave", beast: "yes", check: (st, _sc, r) => [...pace(st.pace, "drive"), ...(r.creature && st.pace === "drive" ? ["an animal does not drive off"] : [])] },
  give: { do: "give", beast: "yes", check: (st, _sc, _r, _i, w) => items(st.item, st.n, w) },
  take: { do: "take", beast: "yes", check: (st, _sc, _r, _i, w) => items(st.item, st.n, w) },
  set: { do: "set", beast: "yes", check: (st) => [...varName(st.name), ...scope(st.scope), ...(typeof st.to === "string" || (typeof st.to === "number" && Number.isFinite(st.to)) ? [] : ["to is a word or a number"])] },
  add: { do: "add", beast: "yes", check: (st) => [...varName(st.name), ...scope(st.scope), ...(typeof st.by === "number" && Number.isFinite(st.by) ? [] : ["by is a number"])] },
  follow_up: {
    do: "follow_up",
    beast: "yes",
    check: (st, sc, _r, _i, w) => {
      const out: string[] = [];
      const to = w.scenes.get(st.scene);
      if (!to) out.push(`${st.scene} is not a scene of the catalogue`);
      if (!range(st.after)) out.push("after wants a range of seconds");
      if (st.same !== undefined) {
        if (!sc.roles.some((r) => r.role === st.same)) out.push(`same names role ${st.same}, which is not in the scene`);
        else if (to && !to.roles.some((r) => r.role === st.same)) out.push(`${st.scene} has no role ${st.same} for the same person to play`);
      }
      return out;
    },
  },
  pin: { do: "pin", beast: "yes", check: (st) => [...text(st.label, 40, "label"), ...(st.at === undefined || PIN_ATS.includes(st.at) ? [] : [`at is ${PIN_ATS.join(", ")}`])] },
  notice: { do: "notice", beast: "yes", check: (st) => text(st.text, 200, "text") },
  luck: {
    do: "luck",
    beast: "yes",
    check: (st) => [...(Number.isInteger(st.by) && st.by !== 0 && Math.abs(st.by) <= 3 ? [] : ["by is a whole number from -3 to 3, not 0"]), ...(typeof st.s === "number" && st.s > 0 ? [] : ["s is seconds above 0"])],
  },
  follow: {
    do: "follow",
    needs: "follow",
    beast: "yes",
    check: (st, sc, r, _i, w) => {
      const out: string[] = [];
      const whom = st.whom as unknown;
      if (whom === "holder") {
        if (typeof st.item !== "string") out.push("a holder is whoever holds an item: name the item");
        else if (!w.known.items.has(st.item)) out.push(`${st.item} is no item`);
      } else if (whom && typeof whom === "object" && typeof (whom as { role?: unknown }).role === "string") {
        const role = (whom as { role: string }).role;
        if (!sc.roles.some((x) => x.role === role) || role === r.role) out.push(`follows role ${role}, which is not another role of the scene`);
      } else if (whom !== "player") out.push("whom is player, holder or a role");
      if (st.until !== undefined && !range(st.until, 1)) out.push("until wants a range of seconds");
      if (st.keep !== undefined && !(typeof st.keep === "number" && st.keep >= 1 && st.keep <= 20)) out.push("keep is metres from 1 to 20");
      return out;
    },
    seconds: (st) => (st.until ? mid(st.until) : 90),
  },
  carry: {
    do: "carry",
    needs: "carry",
    check: (st, sc, r, _i, w) => [
      ...items(st.item, st.n, w),
      ...target(st.to, sc),
      ...(st.hand === undefined || st.hand === "player" || (sc.roles.some((x) => x.role === st.hand) && st.hand !== r.role) ? [] : [`hands it to ${st.hand}, which is the player or another role of the scene`]),
    ],
    seconds: () => 30,
  },
  pick_up: {
    do: "pick_up",
    needs: "carry",
    check: (st, _sc, _r, _i, w) => [
      ...(st.item === undefined || w.known.items.has(st.item) ? [] : [`${st.item} is no item`]),
      ...(st.r === undefined || (typeof st.r === "number" && st.r >= 1 && st.r <= 30) ? [] : ["r is metres from 1 to 30"]),
    ],
    seconds: () => 10,
  },
  drop: { do: "drop", needs: "carry", check: (st, _sc, _r, _i, w) => items(st.item, st.n, w) },
  harvest: {
    do: "harvest",
    needs: "harvest",
    check: (st) => [...(MATERIALS.includes(st.material) ? [] : [`material is ${MATERIALS.join(", ")}`]), ...swings(st.n)],
    seconds: (st) => 15 + (st.n ?? 12),
  },
  mine: {
    do: "mine",
    needs: "harvest",
    check: (st) => [...(st.material === undefined || st.material === "stone" || st.material === "metal" ? [] : ["material is stone or metal"]), ...swings(st.n)],
    seconds: (st) => 15 + (st.n ?? 12),
  },
  hunt: {
    do: "hunt",
    needs: "hunt",
    check: (st, _sc, _r, _i, w) => [
      ...(st.kinds === undefined || (Array.isArray(st.kinds) && st.kinds.length > 0) ? [] : ["kinds is a list of species"]),
      ...(st.kinds ?? []).filter((k) => !w.known.species.has(k)).map((k) => `${k} is not in the content`),
      ...(st.r === undefined || (typeof st.r === "number" && st.r >= 10 && st.r <= 150) ? [] : ["r is metres from 10 to 150"]),
    ],
    seconds: () => 60,
  },
  butcher: { do: "butcher", needs: "hunt", check: (st) => swings(st.n), seconds: (st) => 10 + (st.n ?? 12) },
  menace: { do: "menace", beast: "yes", check: (st) => (typeof st.by === "number" && st.by !== 0 && Math.abs(st.by) <= 10 ? [] : ["by is a number from -10 to 10, not 0"]) },
  rumour: { do: "rumour", beast: "yes", check: (st) => (typeof st.by === "number" && st.by !== 0 && Math.abs(st.by) <= 10 ? [] : ["by is a number from -10 to 10, not 0"]) },
  guard: {
    do: "guard",
    needs: "creature",
    beast: "only",
    check: (st, sc) => [
      ...(st.at === undefined ? [] : target(st.at, sc)),
      ...(st.at === "out" || st.at === "wild" ? ["guards the place, a slot, a role, the player or a spot"] : []),
      ...(st.r === undefined || (typeof st.r === "number" && st.r >= 2 && st.r <= 30) ? [] : ["r is metres from 2 to 30"]),
      ...(st.s === undefined ? [] : seconds(st.s)),
      ...(st.tames === undefined || typeof st.tames === "boolean" ? [] : ["tames is true or false"]),
    ],
    seconds: (st) => (st.s ? mid(st.s) : 60),
  },
  sound: { do: "sound", needs: "creature", beast: "only", check: () => [], seconds: () => 2 },
  fetch: {
    do: "fetch",
    needs: "carry",
    beast: "only",
    check: (st, sc, r, _i, w) => [
      ...(st.item === undefined || w.known.items.has(st.item) ? [] : [`${st.item} is no item`]),
      ...(st.r === undefined || (typeof st.r === "number" && st.r >= 1 && st.r <= 30) ? [] : ["r is metres from 1 to 30"]),
      ...(sc.roles.some((x) => x.role === st.to && x.role !== r.role && !x.creature) ? [] : [`brings it to ${st.to}, which is another role of the scene, of people`]),
    ],
    seconds: () => 30,
  },
  command: {
    do: "command",
    needs: "creature",
    check: (st, sc) => [
      ...(sc.roles.some((x) => x.role === st.whom && x.creature) ? [] : [`commands ${st.whom}, which is not a creature role of the scene`]),
      ...(ORDERS.includes(st.order) ? [] : [`order is ${ORDERS.join(", ")}`]),
      ...(st.order === "attack" && st.target === undefined ? ["an attack names its target"] : []),
      ...(st.target === undefined ? [] : target(st.target, sc)),
      ...(st.s === undefined ? [] : seconds(st.s)),
    ],
  },
  mount: {
    do: "mount",
    needs: "mount",
    check: (st, sc, r, _i, w) => {
      const on = sc.roles.find((x) => x.role === st.on);
      if (!on?.creature) return [`gets on ${st.on}, which is not a creature role of the scene`];
      // The saddle comes with the rider: the scene's props for its role, or what each of its archetypes carries.
      const saddled = (items: Readonly<Record<string, number>> | undefined) => Object.keys(items ?? {}).some((i) => i.includes("saddle"));
      const every = r.archetypes.length > 0 && r.archetypes.every((a) => saddled(w.archetypes.get(a)?.items));
      return saddled(sc.props?.[r.role]) || every ? [] : [`nothing gives role ${r.role} a saddle for ${st.on}: a prop or its archetypes' items`];
    },
    seconds: () => 8,
  },
  dismount: {
    do: "dismount",
    needs: "mount",
    check: (_st, sc, r) => (scriptsOf(sc).some((s) => s[r.role]?.some((x) => x.do === "mount")) ? [] : [`role ${r.role} never mounts`]),
    seconds: () => 2,
  },
};

/** Swings or blows a worker gives at most. */
const swings = (n: unknown): string[] => (n === undefined || (Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 60) ? [] : ["n is a whole number from 1 to 60"]);

const VAR = /^[a-z][a-z0-9_]*$/;
/** A player's var: a word in lower case, and not luck or menace, which are their own. */
const varName = (n: unknown): string[] => (typeof n === "string" && VAR.test(n) && n !== "luck" && n !== "menace" ? [] : ["name is a word in lower case (and not luck or menace)"]);
const scope = (s: unknown): string[] => (s === undefined || s === "story" ? [] : ["scope is story, or none for the player's"]);
const items = (item: string, n: unknown, w: CheckWith): string[] => [
  ...(w.known.items.has(item) ? [] : [`${item} is no item`]),
  ...(n === undefined || (Number.isInteger(n) && (n as number) >= 1) ? [] : ["n is a whole number of at least 1"]),
];
const text = (t: unknown, most: number, what: string): string[] => (typeof t === "string" && t.trim().length > 0 && t.length <= most ? [] : [`${what} is words, ${most} characters at most`]);

/** The spec of a step's verb; undefined for a kind there is none of. */
export function specOf(st: Step): VerbSpec | undefined {
  return Object.hasOwn(VERB_SPECS, st.do) ? (VERB_SPECS[st.do] as VerbSpec) : undefined;
}
