// Sir. EE's command (planning/workstreams/sir-ee.md): the console's words for what a player asks of him. What each
// does is in server/ee/orders.ts, which his screen's command calls too.

import { parseNumber } from "../../shared/console.ts";
import { QUEUE_WARNING } from "../ee/orders.ts";
import type { Console } from "../console.ts";

const USAGE = "say ee call, ee dismiss, ee go <pin or landmark>, ee go <x> <z>, ee go look, ee walk with the same, ee home, ee box, ee wood, ee wood <pin label>, or ee stop";

export function addEeCommands(con: Console): void {
  con.add({
    name: "ee",
    usage: "[call | dismiss | go|walk|fly <pin or landmark> | go|walk <x> <z> | go|walk look | home | box | wood [pin label] | gather | pack | make | stock | keep | build | settle | repair | queue | replace | resume | unstick | cancel | stop]",
    examples: ["ee call", "ee go camp", "ee go red obelisk", "ee gather all", "ee go 1200 840", "ee go look", "ee walk camp", "ee box", "ee home", "ee wood", "ee wood grove", "ee stop", "ee dismiss", "ee gather 50 stone", "ee make 2 pick", "ee queue stock 100 wood", "ee build 1", "ee settle wood", "ee resume", "ee"],
    help: "Sir. EE leads your survivor. Call brings him out, dismiss sends him away. Go takes a pin, landmark, map coordinates or look. Go and fly use a working flight suit on trips over 40 m. Walk stays on foot. Box sets the storage box in view as home. Wood repeats wood runs. Gather all searches outward from home or here. Gather delivers an amount of a material, pack keeps it on you and clear works until the site is empty. Make crafts a quantity. Stock tops up the box and keep maintains a target. Add at and a pin name for a gathering site. Settle wood or settle stone builds a 2×2 home with indoor storage. Full stores trigger an extension. Tools are repaired or replaced as needed. Build takes a placed plan number. Repair works near home. Carrier assigns a tame or vehicle in view. Unload brings its supplies home. Queue adds an order. Replace discards the queue. Movement, Space or stop pauses. Resume continues, unstick retries and cancel clears the queue. Use ee alone for status.",
    admin: false,
    run(ctx, args) {
      const c = ctx.client;
      if (!c) return "this needs a body; the operator has none";
      const orders = ctx.host.eeOrders, action = args[0]?.toLowerCase(), rest = args.slice(1).join(" ");
      const what = action === "fly" ? "go" : action;
      if (what === undefined) return orders.status(c);
      const queue = ctx.host.ee.state(c)?.queue;
      if (queue?.length && (queue.length > 1 || queue[0]!.mode !== "trip" && (queue[0]!.mode !== "gather" || queue[0]!.amount || queue[0]!.material === "all"))
        && (what === "go" || what === "walk" || what === "home" || ctx.host.jobs.kind(what))) return QUEUE_WARNING;
      if (args.length === 1) {
        if (what === "stop") return orders.stop(c).text;
        if (what === "call") return orders.call(c).text;
        if (what === "dismiss") return orders.dismiss(c).text;
        if (what === "box") return orders.box(c).text;
        if (what === "home") return orders.goHome(c, false).text;
      }
      const job = ctx.host.jobs.kind(what);
      if (job && job.name !== "all") {
        const pin = rest === "" ? undefined : orders.pinCalled(c, rest);
        return pin === null ? `you have no pin called "${rest}"` : orders.work(c, job, pin).text;
      }
      if (what !== "go" && what !== "walk") return orders.request(c, args.join(" ")).text || USAGE;
      if (args.length < 2) return USAGE;
      const walk = what === "walk", x = parseNumber(args[1]!), z = parseNumber(args[2] ?? "");
      if (args.length === 3 && x === x && z === z) return orders.goPlace(c, x, z, walk).text;
      if (rest.toLowerCase() === "look") return orders.goLook(c, walk).text;
      const pin = orders.pinCalled(c, rest);
      // His home box, unless a pin has the word.
      if (!pin && rest.toLowerCase() === "home") return orders.goHome(c, walk).text;
      return pin ? orders.goPin(c, pin, walk).text : orders.request(c, args.join(" "), true).text;
    },
  });
}
