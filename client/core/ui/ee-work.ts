// Keep the choices in one order until the player backs out of a page.
import { engramQuote } from "../../../shared/content/learning.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { EE_DEFAULTS, EE_ORDER_BYTES, EE_PATROL_MAX } from "../../../shared/net/ee.ts";
import { filledAt } from "../../../shared/world/plan.ts";
import { craftCounts } from "../craft-counts.ts";
import { eeNews } from "../hud/ee-late.ts";
import { PIN_TINT, type PinView } from "../pins.ts";
import { plansOf } from "../plans.ts";
import type { ClientSession } from "../session.ts";
import { itemLabel } from "./item-words.ts";

export interface Choice {
  text: string;
  note: string;
  run(): void;
  on: boolean;
  tint: number;
}

export interface WorkPage {
  title: string;
  lines: [string, string];
  choices: Choice[];
  append?: boolean;
  above?: Choice;
  below?: Choice;
  page?: number;
  row?: number;
  refresh?(): void;
}

export function row(text: string, note: string, run: () => void, on = true, tint = -1): Choice {
  return { text, note, on, tint, run };
}

const materials = [
  ["Wood", "Hatchet"], ["Stone", "Pick"], ["Thatch", "Hatchet"], ["Flint", "Pick"],
  ["Fiber", "By hand"], ["Berries", "By hand"], ["Metal", "Pick · Ore"],
] as const;

export type Section = "gather" | "make" | "build" | "store";

export function expeditions(s: ClientSession, open: (page: WorkPage) => void, send: (text: string, stay?: boolean) => void): void {
  function patrol(): void {
    const route: PinView[] = [];
    const live = (p: PinView) => s.pins.some(q => p.id === q.id && p.x === q.x && p.z === q.z);
    let order = "patrol";
    const full = (p: PinView) => route.length >= EE_PATROL_MAX || order.length + 1 + String(p.id).length > EE_ORDER_BYTES;
    const choices = s.pins.map(pin => ({ ...pin })).map(p => ({
      ...row(p.label || "Pin " + p.id, "", () => {
        const i = route.indexOf(p);
        if (i >= 0) route.splice(i, 1);
        else if (live(p) && !full(p)) route.push(p);
        order = "patrol " + route.map(q => q.id).join(" ");
      }, true, PIN_TINT[p.kind]),
      get on() { return route.includes(p) || live(p) && !full(p); },
      get note() {
        const i = route.indexOf(p);
        if (!live(p)) return i >= 0 ? "Changed · Deselect" : "Unavailable";
        if (i >= 0) return "Stop " + (i + 1);
        return full(p) ? "Route full" : Math.round(Math.hypot(s.own.x - p.x, s.own.z - p.z)) + " m";
      },
    }));
    open({
      title: "Patrol pins", choices,
      lines: choices.length < 2 ? ["Place at least two pins on the map.", "Reopen Patrol pins to select them."] :
        [`Choose 2–${EE_PATROL_MAX} pins. Tap again to remove.`, "Loop in that order until you take over."],
      above: {
        ...row("Start patrol", "", () => send(order)),
        get on() { return route.length >= 2 && route.every(live); },
        get note() { return route.every(live) ? route.length + " / " + EE_PATROL_MAX + " stops" : "Remove changed pins"; },
      },
    });
  }

  function loot(drops: boolean): void {
    const fly = () => (eeNews(s.ee).pilot?.policy ?? EE_DEFAULTS).fly;
    const choices = [row(drops ? "Start hunt" : "Check cars", "Unload on return", () => send(drops ? "hunt drops" : "check cars"))];
    if (drops) choices.push({
      ...row("Travel · Flying tames", "", () => send("auto fly " + (fly() ? "off" : "on"), true)),
      get note() { return fly() ? "Prefer your flyer" : "Off"; },
    });
    choices.push(row("Home storage", "Needs free space", () => {}, false), row("Empty pack first", "Keep gear and hotbar", () => {}, false));
    open({ title: drops ? "Hunt drops" : "Check cars", choices,
      lines: [drops ? "Visit 1–3 safe drops in up to 15 minutes." : "Search parked cars for loot.", "Store supplies at home before leaving."] });
  }

  open({
    title: "Expeditions", lines: ["Choose a manual trip.", "Take over at any time to stop."],
    choices: [
      row("Patrol pins…", "Repeat a route", patrol),
      row("Hunt drops…", "Up to 15 min", () => loot(true)),
      row("Check cars…", "Look for loot", () => loot(false)),
      row("Collect cars…", "Park at home", () => open({
        title: "Collect cars", lines: ["Bring available cars home to park.", "Leave tribe vehicles alone."],
        choices: [row("Collect cars", "Drive home", () => send("collect cars"))],
      })),
    ],
  });
}

export function workMenu(s: ClientSession, reg: Registry, section: Section, open: (page: WorkPage) => void, send: (text: string) => void, packup?: (interior: boolean) => void): void {
  const show = (title: string, first: string, second: string, choices: Choice[]) => open({ title, lines: [first, second], choices });
  const { work, home } = eeNews(s.ee);
  const label = (item: number) => itemLabel(reg, item).replaceAll("_", " ");
  const have = (item: number) => s.inventory?.total(item) ?? 0;
  const pins = (choose: (id: string, name: string) => void) => s.pins.map(p => {
    const name = p.label || "Pin " + p.id;
    const pin = row(name, Math.round(Math.hypot(p.x - s.own.x, p.z - s.own.z)) + " m", () => choose(" at #" + p.id, name));
    return { ...pin, get on() { return s.pins.some(q => q.id === p.id); } };
  });

  function gather(name: string, suffix = "", site = ""): void {
    const material = name.toLowerCase(), title = name === "All" ? "Gather everything" : "Gather " + material;
    const here = home && Math.hypot(home.x - s.own.x, home.z - s.own.z) <= 30 ? "Near home" : "Around you";
    const orders = ["", "100", "500", "1000"].map(n => row(n ? (n === "1000" ? "1,000" : n) : "Until I stop him",
      n ? "Deliver to storage" : "Wait for regrowth", () => send("gather " + material + (n ? " " + n : "") + suffix)));
    if (!suffix && (home || s.pins.length)) {
      orders.push(row("Somewhere else…", "Choose a site", () => {
        const at = (key: string, place: string) => gather(name, key, place);
        const sites = [row("Here", "Where I stand", () => at(" here", "Here")), ...pins(at)];
        if (home) sites.unshift(row("Home", "Search from home", () => at(" home", "Home")));
        show("Work site", title, "Choose the centre of the search.", sites);
      }));
    }
    show(title, (site || here) + " · Search up to 128 m", "Sir. EE uses nearby tribe storage.", orders);
  }

  // A recipe quotes one batch. A build deducts finished pieces in the pack before quoting.
  function review(name: string, order: string, pieces: Map<number, number>, recipe = 0): void {
    const need = new Map<number, number>(), missing: number[] = [];
    for (const [item, n] of pieces) {
      const def = reg.defs[item];
      const count = recipe ? n : Math.max(0, n - have(item));
      if (def?.type !== "item" || !def.craft || !count) continue;
      missing.push(item);
      const runs = Math.ceil(count / (def.craft.count ?? 1));
      for (const p of def.craft.needs) {
        const id = reg.index.get(p.item)!;
        need.set(id, (need.get(id) ?? 0) + p.count * runs);
      }
    }
    const quote = engramQuote(reg, craftCounts(reg).engramOf, s.progress, missing, work?.engram, s.inventory, undefined, true);
    const points = quote.cost && work?.engram !== "never" ? `Learn for ${quote.cost} pts` : "";
    const details: Choice[] = [];
    for (const id of quote.ids) {
      const eg = reg.defs[id];
      if (eg?.type === "engram") details.push(row(eg.label, `${eg.cost} pts · Lv ${eg.level}`, () => {}, false));
    }
    for (const [item, n] of need) {
      const short = n - have(item);
      details.push(row(label(item), recipe ? `${n} per batch` : short > 0 ? `${short} of ${n} needed` : `All ${n} packed`, () => {}, false));
    }
    const action = (n: number) => row("Make " + n, points || name, () => send(`make ${n} ${reg.ids[recipe]}`));
    const rows = recipe ? [action(1), action(2), action(5),
      row("More…", "10 to 50", () => show("How many?", name, points || "Gather missing supplies.", [10, 25, 50].map(action)))]
      : [row("Start building", points || "Use supplies first", () => send(order))];
    const def = reg.defs[recipe];
    const yieldCount = def?.type === "item" ? def.craft?.count ?? 1 : 1;
    const note = recipe ? `Base costs for a batch of ${yieldCount}.` : "Estimate after using your pack.";
    show("Review order", name, quote.why || (quote.train ? `Earn level ${quote.train} while gathering.` : note), [...rows, ...details]);
  }

  function keep(name: string, id: string, crafted = false): void {
    const sizes = crafted ? [1, 2, 5, 10, 25, 50] : [10, 50, 100, 250, 500, 1000];
    show("Keep stocked", name, "Check supplies and refill as needed.",
      sizes.map(n => row(n + " × " + name, "Maintain", () => send(`keep ${n} ${id}`))));
  }

  function recipes(stock = false): void {
    const counts = craftCounts(reg), cooked = new Set(reg.cooksInto);
    const groups = new Map<string, Choice[]>(), tools: Choice[] = [];
    for (let item = 1; item < reg.defs.length; item++) {
      const def = reg.defs[item];
      if (def?.type !== "item" || (!def.craft && !cooked.has(item))) continue;
      const eg = counts.engramOf[item]!, engram = reg.defs[eg];
      const title = engram?.type === "engram" ? engram.label : label(item);
      const station = reg.craftAt[item]!;
      const where = station ? label(station) : cooked.has(item) ? "Campfire" : "By hand";
      const group = def.tool ? "Tools" : def.class === "structure" ? "Building" : def.class === "consumable" ? "Food and supplies"
        : def.class === "resource" ? "Materials" : def.class.charAt(0).toUpperCase() + def.class.slice(1);
      const locked = engram?.type === "engram" && engram.cost && !s.progress.engrams.includes(eg) ? `${engram.cost} pts · Lv ${engram.level}` : "";
      const id = reg.ids[item]!;
      const pick = row(title, locked || where,
        () => stock ? keep(title, id, true) : review(title, "", new Map([[item, 1]]), item));
      if (id === "core:pick") tools.unshift(pick);
      if (id === "core:hatchet") tools.push(pick);
      for (const key of locked ? [group] : ["Known recipes", group]) {
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(pick);
      }
    }
    const names = [...groups.keys()].sort((a, b) => a === "Known recipes" ? -1 : b === "Known recipes" ? 1 : a.localeCompare(b));
    const rows = names.map(name => {
      const items = groups.get(name)!;
      return row(name, items.length + " recipes", () => show(name, "Choose a recipe.", "Stations must be within 32 m of the site.", items.sort((a, b) => a.text.localeCompare(b.text))));
    });
    const list = () => show("Recipes", "Use your pack and stored supplies first.", "Sir. EE can gather missing materials.", rows);
    if (stock) list();
    else show("Make", "Choose a tool or browse recipes.", "Review costs before starting.", [...tools, row("All recipes…", "Craft or cook", list)]);
  }

  function building(): void {
    const box = reg.index.get("core:piece_storage_box")!;
    const choices = ["wood", "stone"].map(tier => row("2×2 " + tier + " home", "Indoor storage", () => {
      const pieces = new Map<number, number>();
      for (const [form, count] of Object.entries({ foundation: 4, wall: 4, doorframe: 2, windowframe: 2, ceiling: 4, door: 2 })) {
        const item = reg.pieceItem[reg.index.get(`core:${form}_${tier}`)!];
        if (item) pieces.set(item, (pieces.get(item) ?? 0) + count);
      }
      if (box) pieces.set(box, 1);
      review("Build a 2×2 " + tier + " home here", "build " + tier, pieces);
    }));
    choices.push(row("Repair", home ? "Near home" : "Nearby", () => send("repair")));
    choices.push(row("Storage box", "Use the next open spot", () => send("build box")));
    choices.push(row("2×2 to metal", "Wood → Stone → Metal", () => {
      show("Grow a 2×2 home", "Add storage and upgrade in place.", "Earn levels and learn needed recipes.", [
        row("Start building", "Wood → Stone → Metal", () => send("build metal")),
        row("Workshop", "Build missing stations", () => {}, false),
        row("Tribe supplies", "Provide hide and chitin", () => {}, false),
        row("Extra storage", "Extend as boxes fill", () => {}, false),
      ]);
    }));
    if (packup) {
      choices.push(row("Pack up base…", "Review nearby base", () => packup(false)));
      choices.push(row("Clear interior…", "Old partitions", () => packup(true)));
    }
    for (const { record, x, z, placed } of plansOf(s).plans.values()) {
      const distance = Math.round(Math.hypot(x[0]! - s.own.x, z[0]! - s.own.z));
      const name = "Plan " + record.id;
      let left = 0;
      const pieces = new Map<number, number>();
      for (let i = 0; i < placed.n; i++) if (!filledAt(record.filled, i)) {
        const item = reg.pieceItem[placed.kind[i]!]!;
        pieces.set(item, (pieces.get(item) ?? 0) + 1);
        left++;
      }
      if (left) choices.push(row(name, `${distance} m · ${left} left`, () => review(`Build ${name} · ${distance} m`, "build " + record.id, pieces)));
    }
    show("Build", "Build a home or finish a placed plan.", "Starting a job lets him learn its recipes.", choices);
  }

  function storage(): void {
    const rows = [row("Empty my pack", "Gathered materials", () => send("store"))];
    if (work?.carrier) rows.push(row("Empty carrier", work.carrier, () => send("store carrier")));
    rows.push(row("Sort the boxes", "Join stacks", () => send("sort")),
      row("Keep stocked…", "Check and refill", () => {
        show("Keep stocked", "Choose a material or a recipe.", "Sir. EE refills tribe storage as needed.", [
          row("Crafted items…", "Recipes", () => recipes(true)),
          ...materials.map(([name, tool]) => row(name, tool, () => keep(name, name.toLowerCase()))),
        ]);
      }),
      row("Add storage", "Extend the row", () => send("build box")));
    if (s.pins.length) rows.push(row("Build at a pin…", "Optional location", () => {
      show("Build at a pin", "Place a box on a tribe floor.", "Choose a marked spot.", pins((suffix, at) =>
        review("Storage box · " + at, "add storage" + suffix, new Map([[reg.index.get("core:piece_storage_box")!, 1]]))));
    }));
    rows.push(row("Move goods to the vault", "Remove emptied chests", () => send("consolidate")));
    show("Store", "Use your tribe’s nearby storage.", "Build a box if needed. Keep your tools.", rows);
  }

  if (section === "gather") {
    show("Gather", "Choose what to gather.", "He builds a first box if needed.", [
      row("Everything", "All materials", () => gather("All")),
      ...materials.map(([name, tool]) => row(name, tool, () => gather(name))),
    ]);
  } else if (section === "make") recipes();
  else if (section === "build") building();
  else storage();
}
