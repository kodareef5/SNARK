// Build the choices on opening a page, so orders do not move under a digit or a thumb.
import type { Registry } from "../../../shared/content/registry.ts";
import { craftCounts } from "../craft-counts.ts";
import { eeNews } from "../hud/ee-late.ts";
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
  page: number;
  row: number;
}

const materials = [
  ["Wood", "Hatchet"], ["Thatch", "Hatchet"], ["Stone", "Pick"], ["Flint", "Pick"],
  ["Fiber", "Pick by hand"], ["Berries", "Pick by hand"], ["Metal", "Pick · Ore"],
] as const;

const choice = (text: string, note: string, run: () => void, on = true): Choice => ({ text, note, run, on, tint: -1 });

export function workMenu(s: ClientSession, reg: Registry, open: (page: WorkPage) => void, send: (text: string) => void): void {
  const show = (title: string, first: string, second: string, choices: Choice[]) => open({ title, lines: [first, second], choices, page: 0, row: 0 });
  const news = eeNews(s.ee), list = news.work?.queue ?? [], carrier = news.work?.carrier;
  const order = (text: string, name: string, note: string) => {
    const rows = [choice(list.length ? "Replace queue" : "Start now", "Move to take over", () => send(text))];
    if (list.length) rows.unshift(choice("Add to queue", `${list.length} ahead`, () => send("queue " + text)));
    if (text.startsWith("gather ")) {
      const pack = text.replace("gather ", "pack ");
      rows.push(choice(list.length ? "Queue for my pack" : "Keep in my pack", "No box needed", () => send(list.length ? "queue " + pack : pack)));
    }
    show("Review order", name, note, rows);
  };
  const site = (text: string, name: string, note: string) => {
    if (!s.pins.length) return order(text, name, note);
    show("Work site", name, "Search within 45 m of the chosen spot.", [
      choice("Here", "Current position", () => order(text, name + " here", note)),
      ...s.pins.map(p => choice(p.label || "Pin " + p.id, "At pin", () => order(text + " at #" + p.id, name + " at " + (p.label || "pin " + p.id), note))),
    ]);
  };
  function quantity(mode: string, id: string, name: string, note: string): void {
    const small = mode === "make";
    const sizes = small ? [1, 2, 5, 10, 25, 50] : [10, 25, 50, 100, 250, 500, 1000];
    const rows = sizes.map(n => choice(`${n} × ${name}`, mode === "keep" ? "Maintain" : mode === "stock" ? "Target" : "Units", () => {
      const text = `${mode} ${n} ${id}`, label = `${n} × ${name}`;
      if (mode === "haul" || mode === "unload" || mode === "make") order(text, label, note);
      else site(text, label, note);
    }));
    if (mode === "gather") rows.push(choice("Clear the area", "Until depleted", () => site("clear " + id, "Clear " + name, note)));
    if (mode === "haul") rows.unshift(choice("All in my pack", name, () => order("haul " + id, "Store all " + name, note)));
    show("How many?", note, "For other amounts, type /ee " + mode + " 3 " + id, rows);
  }
  function recipes(mode: string): void {
    const counts = craftCounts(reg);
    const cooked = new Set(reg.cooksInto);
    const groups = new Map<string, Choice[]>();
    for (let item = 1; item < reg.defs.length; item++) {
      const def = reg.defs[item];
      if (def?.type !== "item" || (!def.craft && !cooked.has(item))) continue;
      const eg = counts.engramOf[item]!, engram = reg.defs[eg];
      const title = (engram?.type === "engram" ? engram.label : itemLabel(reg, item)).replaceAll("_", " ");
      const station = reg.craftAt[item]!;
      const where = station ? itemLabel(reg, station).replaceAll("_", " ") : cooked.has(item) ? "Campfire" : "By hand";
      const group = def.tool ? "Tools" : def.class === "structure" ? "Building" : def.class === "consumable" ? "Food and supplies"
        : def.class === "resource" ? "Materials" : def.class.charAt(0).toUpperCase() + def.class.slice(1);
      const locked = eg && !s.progress?.engrams.includes(eg);
      const id = reg.ids[item]!;
      const row = choice(title, locked ? "Needs unlock" : where, () => quantity(mode, id, title, `${where} · ${locked ? "Engram or blueprint required" : "Gather missing supplies"}`));
      for (const key of locked ? [group] : ["Known recipes", group]) {
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(row);
      }
    }
    const names = [...groups.keys()].sort((a, b) => a === "Known recipes" ? -1 : b === "Known recipes" ? 1 : a.localeCompare(b));
    show("Recipes", "Use your pack and home supplies first.", "Sir. EE can gather missing materials.", names.map(name => {
      const rows = groups.get(name)!;
      return choice(name, rows.length + " recipes", () => show(name, "Choose a recipe.", "Stations must be within 32 m of the site.", rows.sort((a, b) => a.text.localeCompare(b.text))));
    }));
  }
  function gather(mode: string): void {
    const note = mode === "gather" ? "Deliver to home or a nearby carrier." : mode === "keep" ? "Check home stock every 30 seconds." : mode === "haul" ? "Take supplies from my pack to home." : mode === "unload" ? "Bring supplies from your carrier to home." : "Top up the home box once.";
    const rows = materials.map(([name, tool]) => choice(name, mode === "haul" ? "From pack" : mode === "unload" ? "From carrier" : tool, () => quantity(mode, name.toLowerCase(), name, note)));
    if (mode === "stock" || mode === "keep") rows.unshift(choice("Crafted items", "Recipes", () => recipes(mode)));
    show("Materials", note, "Set a home box or assign a carrier in Storage.", rows);
  }
  function building(): void {
    const choices: Choice[] = [];
    for (const { record, x, z } of plansOf(s).plans.values()) {
      const distance = Math.round(Math.hypot(x[0]! - s.own.x, z[0]! - s.own.z));
      const label = "Plan " + record.id;
      choices.push(choice(label, `${distance} m · ${x.length} pieces`, () => order("build " + record.id, `Build ${label} · ${distance} m`, "Uses your supplies and crafts missing pieces.")));
    }
    show("Build", "Place a plan with the template hammer.", "Open Templates → Grunt designs for a hut.", choices.length ? choices : [choice("No plans nearby", "Place a plan first", () => {}, false)]);
  }
  function queue(): void {
    const rows = list.map((text, i) => choice(text, i ? "Waiting" : "First", () => {
      show("Remove order?", text, "Other work stays in the queue.", [choice("Remove", "Order " + (i + 1), () => {
        const current = eeNews(s.ee).work?.queue;
        if (current?.[i] === text) send("cancel " + (i + 1));
        else show("Queue changed", "That order has moved or finished.", "Reopen Work to see current orders.", [choice("Close", "Review again", () => {}, false)]);
      })]);
    }));
    if (rows.length) rows.push(choice("Clear queue", "Stop all work", () => show("Clear queue?", "This discards all saved orders.", "Use Stop to pause instead.", [choice("Cancel all work", "Discard orders", () => send("cancel"))])));
    else rows.push(choice("Empty queue", "Choose work first", () => {}, false));
    show("Work queue", news.work?.note || "Select an order to remove it.", "Move or choose Stop to pause.", rows);
  }
  function storage(): void {
    show("Storage", "Home first, then a free tame or vehicle.", carrier ? "Carrier · " + carrier : "Aim at an empty seat or tame in reach.", [
      choice("Assign carrier", "Use my aim", () => send("carrier")),
      choice("Release carrier", carrier || "None assigned", () => send("carrier off"), !!carrier),
      choice("Unload carrier", "Take to home", () => gather("unload"), !!carrier),
      choice("Haul to home", "From my pack", () => gather("haul")),
      choice("Top up once", "Count home stock", () => gather("stock")),
      choice("Maintain stock", "Check and refill", () => gather("keep")),
    ]);
  }
  show("Work", list[0] || "Choose a job for Sir. EE.", news.work?.note || "Pause anytime with movement or Stop.", [
    choice("Gather", "Seven materials", () => gather("gather")),
    choice("Make", "Craft or cook", () => recipes("make")),
    choice("Build", "Placed plans", building),
    choice("Storage", "Haul or restock", storage),
    choice("Repair", news.home ? "Near home" : "Nearby", () => order("repair", "Repair tribe structures within 20 m", "Uses supplies for each repair.")),
    choice("Queue", list.length ? list.length + " orders" : "Empty", queue),
  ]);
}
