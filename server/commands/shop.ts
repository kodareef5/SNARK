// ArkShop's commands: points, trade, deposit, withdraw, shop, buy, buykit, sell, shopsell, shopfind and shophelp for every
// survivor (kit is in combat.ts, beside the admins' dev kits); AddPoints, SetPoints, ChangePoints, GetPlayerPoints,
// ResetPoints, ChangeKitAmount and ResetKits for admins, who name a survivor by ID or by name on any map of the cluster.

import { isSurvivorId } from "../../shared/permissions/model.ts";
import { POINTS_MOST, pointsText } from "../../shared/shop/rules.ts";
import { actorOf, type CommandContext, type Console, type ConsoleCommand } from "../console.ts";
import type { Client } from "../game.ts";
import type { Host } from "../host.ts";
import { idText } from "../survivor-ids.ts";

const CLOSED = "The shop is closed on this server.";

/** A survivor a command names, by ID or name, here or on another map; or why none is found. */
export function shopSurvivor(host: Host, word: string | undefined): { id: string; name: string } | string {
  const w = (word ?? "").trim();
  if (w === "") return "Name a survivor, or give their ID.";
  if (/^[0-9]+$/.test(w)) {
    if (!isSurvivorId(w)) return "That is not a survivor's ID.";
    const here = host.survivorById(w);
    const row = here ? null : host.permissions.issued(w);
    if (!here && !row) return `No survivor has the ID ${w}.`;
    return { id: w, name: here?.name ?? row!.name };
  }
  const rec = host.survivorRecord(w);
  const id = rec ? idText(rec) : "";
  if (rec && id !== "") return { id, name: rec.name };
  const named = host.permissions.issuedNamed(w);
  if (named.length === 1) return { id: named[0]!.id, name: named[0]!.name };
  if (named.length > 1) return `${named.length} survivors are called "${w}": give the ID of the one you mean.`;
  return `There is no survivor called "${w}": give their ID.`;
}

/** The caller's survivor ID, or why the command needs one. */
function mine(ctx: CommandContext): string {
  const c = ctx.client;
  const rec = c ? ctx.host.records.byPid.get(c.pid) : undefined;
  return rec ? idText(rec) : "";
}

/** A whole number of points from a word; `signed` allows a minus. NaN where it is not one. */
function pointsOf(word: string | undefined, signed = false): number {
  const w = (word ?? "").replace(/,/g, "");
  if (!(signed ? /^-?[0-9]+$/ : /^[0-9]+$/).test(w)) return NaN;
  const n = Number(w);
  return Math.abs(n) <= POINTS_MOST ? n : NaN;
}

function by(ctx: CommandContext): string {
  return actorOf(ctx).name;
}

/** The session, or why a command needs one. */
function session(ctx: CommandContext): Client | string {
  return ctx.client && ctx.host.records.byPid.has(ctx.client.pid) ? ctx.client : "this needs a survivor";
}

/** An amount after an id: 1 where none is given, NaN where it is not a whole number. */
function amountOf(word: string | undefined): number {
  return word === undefined ? 1 : pointsOf(word);
}

const HELP = [
  "points: what you have, and when time played next pays.",
  "shop [words]: what is for sale, or what matches the words. buy <id> [amount] buys it.",
  "kit: your kits and their uses. kit <id> takes one; buykit <id> [amount] buys more uses.",
  "shopsell: what the shop buys. sell <id> [lots] sells it.",
  "trade <survivor> <amount> gives points; deposit and withdraw move them to and from the bank.",
].join("\n");

const player: ConsoleCommand[] = [
  {
    name: "points",
    usage: "",
    examples: ["points"],
    help: "Say how many points you have, and when time played next pays.",
    admin: false,
    run(ctx) {
      const { points } = ctx.host;
      if (!points.enabled()) return CLOSED;
      const id = mine(ctx);
      if (!id || !ctx.client) return "this needs a survivor";
      const next = points.nextIn(ctx.client, id);
      const pays = points.rewardOf(ctx.client);
      return points.words(points.account(id)) + (next < 0 ? "" : ` Time played pays ${points.amount(pays)} in ${Math.ceil(next)} min.`);
    },
  },
  {
    name: "trade",
    usage: "<survivor> <amount>",
    examples: ["trade Bob 100", 'trade "Big Bob" 50'],
    help: "Give another survivor points from your wallet.",
    admin: false,
    run(ctx, args) {
      const { points } = ctx.host;
      if (!points.enabled()) return CLOSED;
      const id = mine(ctx);
      if (!id) return "this needs a survivor";
      if (args.length < 2) return "Usage: trade <survivor> <amount>";
      const n = pointsOf(args[args.length - 1]);
      if (!(n > 0)) return "Give a whole number of points above 0.";
      const to = shopSurvivor(ctx.host, args.slice(0, -1).join(" "));
      if (typeof to === "string") return to;
      const held = ctx.client ? ctx.host.shop.held(ctx.client) : "";
      if (held) return held;
      return points.trade(id, to.id, n).replace("You gave ", `You gave ${to.name} `);
    },
  },
  {
    name: "deposit",
    usage: "<amount|all>",
    examples: ["deposit 500", "deposit all"],
    help: "Put points from your wallet in the bank, where a death cannot take them.",
    admin: false,
    run(ctx, args) {
      const { points } = ctx.host;
      if (!points.enabled()) return CLOSED;
      const id = mine(ctx);
      if (!id) return "this needs a survivor";
      const n = args[0]?.toLowerCase() === "all" ? points.account(id).wallet : pointsOf(args[0]);
      if (!(n > 0)) return "Usage: deposit <amount|all>";
      const held = ctx.client ? ctx.host.shop.held(ctx.client) : "";
      if (held) return held;
      return points.bank(id, n);
    },
  },
  {
    name: "withdraw",
    usage: "<amount|all>",
    examples: ["withdraw 200", "withdraw all"],
    help: "Take points from the bank into your wallet.",
    admin: false,
    run(ctx, args) {
      const { points } = ctx.host;
      if (!points.enabled()) return CLOSED;
      const id = mine(ctx);
      if (!id) return "this needs a survivor";
      const n = args[0]?.toLowerCase() === "all" ? points.account(id).bank : pointsOf(args[0]);
      if (!(n > 0)) return "Usage: withdraw <amount|all>";
      return points.bank(id, -n);
    },
  },
  {
    name: "shop",
    usage: "[words]",
    examples: ["shop", "shop raptor"],
    help: "List what the shop sells, with your price for each; with words, only what matches them.",
    admin: false,
    run(ctx, args) {
      const c = session(ctx);
      return typeof c === "string" ? c : ctx.host.shop.listing(c, args.join(" "));
    },
  },
  {
    name: "shopfind",
    usage: "<words>",
    examples: ["shopfind ingot"],
    help: "List what the shop sells that matches the words.",
    admin: false,
    run(ctx, args) {
      const c = session(ctx);
      if (typeof c === "string") return c;
      return args.length === 0 ? "Usage: shopfind <words>" : ctx.host.shop.listing(c, args.join(" "));
    },
  },
  {
    name: "buy",
    usage: "<id> [amount]",
    examples: ["buy wood", "buy xp 3"],
    help: "Buy something from the shop with your points.",
    admin: false,
    run(ctx, args) {
      const c = session(ctx);
      if (typeof c === "string") return c;
      if (!args[0]) return "Usage: buy <id> [amount]. Type shop to see what is for sale.";
      return ctx.host.shop.buy(c, args[0], amountOf(args[1])).text;
    },
  },
  {
    name: "buykit",
    usage: "<kit> [amount]",
    examples: ["buykit gatherer", "buykit hunter 2"],
    help: "Buy more uses of a kit, to take with kit.",
    admin: false,
    run(ctx, args) {
      const c = session(ctx);
      if (typeof c === "string") return c;
      if (!args[0]) return "Usage: buykit <kit> [amount]. Type kit to see your kits.";
      return ctx.host.shop.buyKit(c, args[0], amountOf(args[1])).text;
    },
  },
  {
    name: "sell",
    usage: "<id> [lots]",
    examples: ["sell wood", "sell crystal 5"],
    help: "Sell to the shop for points: each lot is the count shopsell names.",
    admin: false,
    run(ctx, args) {
      const c = session(ctx);
      if (typeof c === "string") return c;
      if (!args[0]) return "Usage: sell <id> [lots]. Type shopsell to see what the shop buys.";
      return ctx.host.shop.sell(c, args[0], amountOf(args[1])).text;
    },
  },
  {
    name: "shopsell",
    usage: "",
    examples: ["shopsell"],
    help: "List what the shop buys, and for how much.",
    admin: false,
    run(ctx) {
      return ctx.host.points.enabled() ? ctx.host.shop.buys() : CLOSED;
    },
  },
  {
    name: "shophelp",
    usage: "",
    examples: ["shophelp"],
    help: "Say how the shop's commands go.",
    admin: false,
    run(ctx) {
      return ctx.host.points.enabled() ? HELP : CLOSED;
    },
  },
];

/** An admin's change to one survivor's wallet: AddPoints, SetPoints and ChangePoints. */
function adminChange(name: string, help: string, signed: boolean, change: (ctx: CommandContext, id: string, n: number) => ReturnType<Host["points"]["give"]>): ConsoleCommand {
  return {
    name,
    usage: "<survivor> <amount>",
    examples: [`${name} 76561190000000001 100`, `${name} Bob ${signed ? "-50" : "250"}`],
    help,
    admin: true,
    run(ctx, args) {
      if (args.length < 2) return `Usage: ${name} <survivor> <amount>`;
      const n = pointsOf(args[args.length - 1], signed);
      if (Number.isNaN(n)) return `The amount is a whole number${signed ? "" : " of 0 or more"}.`;
      const to = shopSurvivor(ctx.host, args.slice(0, -1).join(" "));
      if (typeof to === "string") return to;
      const done = change(ctx, to.id, n);
      const { points } = ctx.host;
      if (!done) return `${to.name} has only ${points.amount(points.account(to.id).wallet)}.`;
      return `${to.name} (${to.id}) has ${points.amount(done.wallet)}${points.bankOn() ? `, and ${pointsText(done.bank)} in the bank` : ""}.`;
    },
  };
}

const admin: ConsoleCommand[] = [
  adminChange("AddPoints", "Give a survivor points.", false, (ctx, id, n) => ctx.host.points.give(id, n, "AddPoints", by(ctx))),
  adminChange("SetPoints", "Set how many points a survivor's wallet holds.", false, (ctx, id, n) => ctx.host.points.set(id, n, "SetPoints", by(ctx))),
  adminChange("ChangePoints", "Add points to a survivor's wallet, or take them with a minus.", true, (ctx, id, n) => ctx.host.points.give(id, n, "ChangePoints", by(ctx))),
  {
    name: "GetPlayerPoints",
    usage: "<survivor>",
    examples: ["GetPlayerPoints Bob"],
    help: "Say how many points a survivor has, and the last changes to them.",
    admin: true,
    run(ctx, args) {
      const to = shopSurvivor(ctx.host, args.join(" "));
      if (typeof to === "string") return to;
      const { points } = ctx.host;
      const a = points.account(to.id);
      const lines = [`${to.name} (${to.id}): ${points.amount(a.wallet)}${points.bankOn() || a.bank > 0 ? `, ${pointsText(a.bank)} in the bank` : ""}, ${Math.floor(a.played / 60)} h ${a.played % 60} min played.`];
      for (const r of ctx.host.shopStore.ledger(to.id, 5)) {
        const d = r.wallet + r.bank;
        lines.push(`  ${new Date(r.at).toISOString().slice(0, 16).replace("T", " ")}  ${d >= 0 ? "+" : ""}${pointsText(d)}  ${r.reason}${r.by ? ` (${r.by})` : ""}`);
      }
      return lines.join("\n");
    },
  },
  {
    name: "ResetPoints",
    usage: "confirm",
    examples: ["ResetPoints confirm"],
    help: "Take every survivor's points, wallet and bank, on every map of the cluster.",
    admin: true,
    run(ctx, args) {
      if (args[0]?.toLowerCase() !== "confirm") return "This takes every survivor's points on every map. Type ResetPoints confirm to do it.";
      const n = ctx.host.points.reset(by(ctx));
      return `${n} ${n === 1 ? "survivor's points were" : "survivors' points were"} reset.`;
    },
  },
];

admin.push(
  {
    name: "ChangeKitAmount",
    usage: "<survivor> <kit> <amount>",
    examples: ["ChangeKitAmount Bob starter 1", "ChangeKitAmount Bob vip -1"],
    help: "Give a survivor more uses of a kit, or take them with a minus.",
    admin: true,
    run(ctx, args) {
      if (args.length < 3) return "Usage: ChangeKitAmount <survivor> <kit> <amount>";
      const n = pointsOf(args[args.length - 1], true);
      if (Number.isNaN(n)) return "The amount is a whole number.";
      const kit = ctx.host.shop.book().kits.find((k) => k.id === args[args.length - 2]!.toLowerCase());
      if (!kit) return `There is no kit called "${args[args.length - 2]}".`;
      const to = shopSurvivor(ctx.host, args.slice(0, -2).join(" "));
      if (typeof to === "string") return to;
      ctx.host.shopStore.addKitUses(to.id, kit.id, n);
      return `${to.name} has ${ctx.host.shop.usesLeft(to.id, kit)} ${kit.label} kits left.`;
    },
  },
  {
    name: "ResetKits",
    usage: "confirm",
    examples: ["ResetKits confirm"],
    help: "Give every survivor its kits' first uses again, and take those bought, on every map of the cluster.",
    admin: true,
    run(ctx, args) {
      if (args[0]?.toLowerCase() !== "confirm") return "This resets every survivor's kits on every map. Type ResetKits confirm to do it.";
      ctx.host.shopStore.resetKits();
      return "Every survivor's kits were reset.";
    },
  },
);

export function addShopCommands(con: Console): void {
  con.add(...player, ...admin);
}
