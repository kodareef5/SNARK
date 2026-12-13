import type { Console } from "../console.ts";

export function addEeCommands(con: Console): void {
  con.add({
    name: "ee",
    usage: "[auto | pad | pads | failures | call | gather <material> [count] [at <pin>] | make | build | repair | store | sort | keep | go | walk | home [here] | then | status | stop | resume | skip | cancel | carrier | engram | dismiss]",
    examples: ["ee auto", "ee auto build on", "ee pads", "ee pad safe", "ee call", "ee go camp", "ee go red obelisk", "ee gather all", "ee go 1200 840", "ee go look", "ee walk camp", "ee home here", "ee home", "ee wood", "ee store", "ee sort", "ee stop", "ee dismiss", "ee gather 50 stone", "ee make 2 pick", "ee then keep 100 wood", "ee build 1", "ee build wood", "ee resume", "ee"],
    help: "Auto keeps working through death until you take over. Use auto build on to grow a home. Pads lists teleporters. Stand on each and mark it with pad safe, avoid or clear. Both stops must be safe. Failures shows recent setbacks. Gather repeats until stopped or delivers a count. Clear works a 45 m circle once. Home here marks a place. Store puts gathered resources in tribe boxes. Sort joins stacks. Keep maintains a target. Carrier assigns a tame or vehicle. Store carrier brings its resources home. Add storage places a box here or at a pin. Build takes a plan number, wood or stone. Make crafts items. Engram ask, auto or never controls spending. Go takes a pin, landmark, coordinates or look. Walk stays on foot. New orders go first. Then adds to the queue. Movement, Space or stop pauses. Resume continues, skip drops one order and cancel clears the queue.",
    admin: false,
    run(ctx, args) {
      if (!ctx.client) return "this needs a body; the operator has none";
      return ctx.host.eeOrders.request(ctx.client, args.join(" ")).text;
    },
  });
}
