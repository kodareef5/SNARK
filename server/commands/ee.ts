// Sir. EE's command (planning/workstreams/sir-ee.md): a player calls him or sends him away, sends their own survivor to
// a place, in the flight suit where it is ready or on foot, stops it, or asks what he is doing. The body is led by the
// server (server/led.ts); a movement key or Space takes it back. What he says of it is his own (server/ee/ee.ts).

import { parseNumber } from "../../shared/console.ts";
import type { Console } from "../console.ts";
import { LED_REACH, LED_STATES } from "../led.ts";
import { PIN_REACH, lookPlace } from "../pins.ts";

const USAGE = "say ee call, ee dismiss, ee go <pin label>, ee go <x> <z>, ee go look, ee walk with the same, or ee stop";

export function addEeCommands(con: Console): void {
  con.add({
    name: "ee",
    usage: "[call | dismiss | go|walk <pin label> | go|walk <x> <z> | go|walk look | stop]",
    examples: ["ee call", "ee go camp", "ee go 1200 840", "ee go look", "ee walk camp", "ee stop", "ee dismiss", "ee"],
    help: "Sir. EE takes your survivor somewhere for you. call brings him out beside you, and dismiss sends him away. go sends your survivor to one of your pins by its label, to a place on the map by its metres, or to where you look, and calls him if he is not out: in a working flight suit he flies a way of over 40 m, and else he walks. walk takes the same words and never flies. stop ends it, as any movement key or Space does. Alone, it says what he is doing.",
    admin: false,
    run(ctx, args) {
      const c = ctx.client;
      if (!c) return "this needs a body; the operator has none";
      const host = ctx.host, led = host.led, ee = host.ee, w = host.world;
      const what = args[0]?.toLowerCase();
      if (what === undefined) {
        const s = led.state(c);
        return s ? `Sir. EE is leading you: ${LED_STATES[s.state]}${s.why !== "" ? `, ${s.why}` : ""}` : "Sir. EE is not leading you";
      }
      if (what === "stop") {
        if (!led.has(c)) return "Sir. EE is not leading you";
        ee.stop(c);
        return "Sir. EE has stopped";
      }
      if (what === "call" && args.length === 1) return ee.call(c);
      if (what === "dismiss" && args.length === 1) return ee.dismiss(c);
      if ((what !== "go" && what !== "walk") || args.length < 2) return USAGE;
      const to = { x: 0, y: NaN, z: 0 };
      // `said` is the place as he says it, where that is not the console's word for it.
      let reach = LED_REACH, where: string, said = "";
      const x = parseNumber(args[1]!), z = parseNumber(args[2] ?? "");
      if (args.length === 3 && x === x && z === z) {
        if (!(x >= 0 && x <= w.hf.sizeX && z >= 0 && z <= w.hf.sizeZ)) return `the map is ${w.hf.sizeX} by ${w.hf.sizeZ} metres`;
        to.x = x;
        to.z = z;
        where = `${Math.round(x)}, ${Math.round(z)}`;
      } else if (args.length === 2 && args[1]!.toLowerCase() === "look") {
        if (c.ent < 0) return "this needs a body; you have none right now";
        // Led, the body looks where he turns it: the look is the one the player's own input carries.
        const k = c.newestInput & c.inputs.mask, own = led.has(c) && c.inputs.has(c.newestInput);
        to.y = 0;
        if (!(own ? lookPlace(w, c.ent, PIN_REACH, to, c.inputs.yaw[k]!, c.inputs.pitch[k]!) : lookPlace(w, c.ent, PIN_REACH, to))) return `look at somewhere within ${PIN_REACH} m`;
        where = "where you look";
        said = "where you pointed";
      } else {
        const label = args.slice(1).join(" ").toLowerCase(), me = host.records.byPid.get(c.pid);
        const pin = me && host.pins.of(me.team).find((p) => (p.shared || p.author === me.pid) && p.label.toLowerCase() === label);
        if (!pin) return `you have no pin called "${args.slice(1).join(" ")}"`;
        to.x = pin.x;
        to.z = pin.z;
        reach = Math.max(reach, pin.radius);
        where = pin.label;
      }
      const refused = led.take(c) || led.go(c, to.x, to.y, to.z, { run: true, reach, fly: what === "go" });
      if (refused !== "") {
        led.release(c, refused);
        return `Sir. EE cannot lead you: ${refused}`;
      }
      ee.leads(c, said || where);
      return `Sir. EE is ${led.flying(c) ? "flying" : "walking"} you to ${where}; a movement key or Space takes over`;
    },
  });
}
