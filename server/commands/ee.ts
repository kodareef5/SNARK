// Sir. EE's command (planning/workstreams/sir-ee.md): the console's words for what a player asks of him. What each
// does is in server/ee/orders.ts, which his screen's command calls too.

import { parseNumber } from "../../shared/console.ts";
import type { Console } from "../console.ts";

const USAGE = "say ee call, ee dismiss, ee go <pin label>, ee go <x> <z>, ee go look, ee walk with the same, ee home, ee box, ee wood, ee wood <pin label>, or ee stop";

export function addEeCommands(con: Console): void {
  con.add({
    name: "ee",
    usage: "[call | dismiss | go|walk <pin label> | go|walk <x> <z> | go|walk look | home | box | wood [pin label] | stop]",
    examples: ["ee call", "ee go camp", "ee go 1200 840", "ee go look", "ee walk camp", "ee box", "ee home", "ee wood", "ee wood grove", "ee stop", "ee dismiss", "ee"],
    help: "Sir. EE takes your survivor somewhere for you, or works for you. call brings him out beside you, and dismiss sends him away. go sends your survivor to one of your pins by its label, to a place on the map by its metres, or to where you look, and calls him if he is not out: in a working flight suit he flies a way of over 40 m, and else he walks. walk takes the same words and never flies. box makes the storage box you look at his home box, and home takes you to it. wood chops wood where you stand, or at one of your pins, carries it to the home box and goes back for more, until the box is full, the tools are spent or the trees are gone. stop ends it, as any movement key or Space does. Alone, it says what he is doing, or what his last job did and why it ended.",
    admin: false,
    run(ctx, args) {
      const c = ctx.client;
      if (!c) return "this needs a body; the operator has none";
      const orders = ctx.host.eeOrders, what = args[0]?.toLowerCase(), rest = args.slice(1).join(" ");
      if (what === undefined) return orders.status(c);
      if (args.length === 1) {
        if (what === "stop") return orders.stop(c).text;
        if (what === "call") return orders.call(c).text;
        if (what === "dismiss") return orders.dismiss(c).text;
        if (what === "box") return orders.box(c).text;
        if (what === "home") return orders.goHome(c, false).text;
      }
      const job = ctx.host.jobs.kind(what);
      if (job) {
        const pin = rest === "" ? undefined : orders.pinCalled(c, rest);
        return pin === null ? `you have no pin called "${rest}"` : orders.work(c, job, pin).text;
      }
      if ((what !== "go" && what !== "walk") || args.length < 2) return USAGE;
      const walk = what === "walk", x = parseNumber(args[1]!), z = parseNumber(args[2] ?? "");
      if (args.length === 3 && x === x && z === z) return orders.goPlace(c, x, z, walk).text;
      if (rest.toLowerCase() === "look") return orders.goLook(c, walk).text;
      const pin = orders.pinCalled(c, rest);
      // His home box, unless a pin has the word.
      if (!pin && rest.toLowerCase() === "home") return orders.goHome(c, walk).text;
      return pin ? orders.goPin(c, pin, walk).text : `you have no pin called "${rest}"`;
    },
  });
}
