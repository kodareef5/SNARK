// Kinds of device and a module written against the contract alone (server/api/), for the tests: a switch box that counts
// presses and opens a panel, a beacon that turns into its `_on` twin, and a lamp: a station that burns element, which the fuel
// clock lights and puts out. The registry is the core content and these.

import type { ClientSession } from "../../client/core/session.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import type { DeviceIndex, DeviceView, Panel } from "../../server/api/device.ts";
import type { ModuleContext, ModuleDef } from "../../server/api/module.ts";
import type { Def } from "../../shared/content/defs.ts";
import { compileContent, type Registry } from "../../shared/content/registry.ts";
import { STRUCT_UNITS } from "../../shared/coords.ts";
import { writeDeviceAct } from "../../shared/net/panel.ts";
import { writeHang, writeNew, writeRest } from "../../shared/net/place.ts";
import { CMD_PLACE, CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { camp, send, type Camp, type CampOptions } from "../kit/kit.ts";
import { takeInHand } from "./gather.ts";
import type { Harness } from "./net.ts";

const HALF = [0.5, 0.5, 0.5] as const;
const shape = (id: string): Def => ({ type: "shape", id, role: "thing", boxes: [{ at: [0, 0, 0], half: HALF }] }) as Def;
const kind = (id: string, use: string, more: object = {}): Def =>
  ({ type: "structure", class: "container", id, mesh: "shape", shape: "test:shape_device", half: HALF, color: 5, hp: 800, material: "core:mat_wood", slots: 0, decayDays: 4, device: { use }, ...more }) as Def;
/** Seconds one element burns in the test lamp. */
export const LAMP_SECONDS = 60;
const lamp = (id: string, lights: string, lit: boolean): Def =>
  kind(id, "Tune", { class: "station", slots: 4, lights, ...(lit ? { lit: true } : {}), burns: [{ item: "core:element", seconds: LAMP_SECONDS }], cooks: false });
const item = (id: string, places: string): Def => ({ type: "item", class: "structure", id, stack: 10, weight: 1, label: id.slice(5).replace(/_/g, " "), color: 5, places: [places] }) as Def;

/** The test kinds: the switch box falls whole and lands again; the beacon does not, and has an `_on` twin. */
export const DEVICE_DEFS: readonly Def[] = [
  shape("test:shape_device"),
  kind("test:switch_box", "Open", { falls: true }),
  kind("test:wall_plate", "Look", { hangs: "wall" }),
  item("test:piece_wall_plate", "test:wall_plate"),
  kind("test:beacon", "Look"),
  kind("test:beacon_on", "Look", { color: 8 }),
  lamp("test:lamp", "test:lamp_lit", false),
  lamp("test:lamp_lit", "test:lamp", true),
  item("test:piece_switch_box", "test:switch_box"),
  item("test:piece_beacon", "test:beacon"),
  item("test:piece_lamp", "test:lamp"),
];

let compiled: Registry | null = null;

/** The core registry and the test kinds, compiled once per process. */
export function deviceRegistry(): Registry {
  if (compiled) return compiled;
  const { registry, errors } = compileContent([...CORE_CONTENT, ...DEVICE_DEFS]);
  if (!registry || errors.length > 0) throw new Error(`the device kinds do not compile: ${errors.join("; ")}`);
  return (compiled = registry);
}

/** What the module heard, and its indexes, for a test to read. */
export interface DevicesHeard {
  readonly lines: string[];
  boxes: DeviceIndex | null;
  beacons: DeviceIndex | null;
  lamps: DeviceIndex | null;
  m: ModuleContext | null;
}

/** The switch box's panel: its presses, a button to press, and a name to type. */
export function boxPanel(d: DeviceView): Panel {
  return {
    title: d.name || "Switch box",
    rows: [
      { type: "text", text: `Pressed ${Number(d.bag.presses ?? 0)} times` },
      { type: "button", action: "press", label: "Press" },
      { type: "input", action: "label", label: "Label", value: String(d.bag.label ?? ""), most: 72 },
    ],
  };
}

/** The module: two defs, one a kind and one a pair of twins. */
export function deviceModule(): { def: ModuleDef; heard: DevicesHeard } {
  const heard: DevicesHeard = { lines: [], boxes: null, beacons: null, lamps: null, m: null };
  const say = (line: string): void => void heard.lines.push(line);
  const def: ModuleDef = {
    name: "switches",
    api: 1,
    setup(m) {
      heard.m = m;
      heard.boxes = m.device({
        kinds: ["test:switch_box"],
        actions: ["open", "press", "label"],
        on: {
          placed: (d, by) => {
            d.bag.presses = 0;
            d.touch();
            say(`placed ${d.kind} ${by === 0 ? "by nobody" : "by a survivor"}`);
          },
          removed: (d, cause) => say(`removed ${d.kind} ${cause}`),
          used: (d, by, action, _arg, text) => {
            if (action === "open") {
              m.panel(by.pid, d.id, boxPanel(d));
              return "";
            }
            if (action === "press") {
              d.bag.presses = Number(d.bag.presses ?? 0) + 1;
              d.touch();
              return `pressed ${String(d.bag.presses)}`;
            }
            d.bag.label = text;
            d.touch();
            return "";
          },
          panel: (d) => boxPanel(d),
          resume: (d) => say(`resumed ${d.kind} at ${String(d.bag.presses)}`),
        },
      });
      heard.beacons = m.device({
        kinds: ["test:beacon", "test:beacon_on"],
        actions: ["toggle"],
        on: {
          placed: (d) => say(`placed ${d.kind}`),
          removed: (d, cause) => say(`removed ${d.kind} ${cause}`),
          used: (d) => (d.swap(d.kind === "test:beacon" ? "test:beacon_on" : "test:beacon") ? "" : "it would not turn"),
          swapped: (_d, from, to) => say(`swapped ${from} to ${to}`),
          power: (d, on) => say(`power ${on ? "on" : "off"} at ${d.kind}`),
          resume: (d) => say(`resumed ${d.kind}`),
        },
      });
      heard.lamps = m.device({
        kinds: ["test:lamp", "test:lamp_lit"],
        actions: ["open"],
        on: {
          placed: (d) => say(`placed ${d.kind}`),
          removed: (d, cause) => say(`removed ${d.kind} ${cause}`),
          swapped: (_d, from, to) => say(`swapped ${from} to ${to}`),
          resume: (d) => say(`resumed ${d.kind}`),
        },
      });
    },
  };
  return { def, heard };
}

/** A camp on the device registry with the module loaded; its survivor carries switch boxes and beacons. */
export function deviceCamp(o: CampOptions = {}): Camp & { heard: DevicesHeard } {
  const mod = deviceModule();
  const c = camp({ items: { "test:piece_switch_box": 4, "test:piece_beacon": 4 }, ...o, registry: deviceRegistry(), host: { ...o.host, modules: [mod.def] } });
  return { ...c, heard: mod.heard };
}

/** Sets a piece of `item` down (dx, dz) metres from where `s` stands: on open ground, raised `lift` steps, or on the floor at ref `on`. Its ref, or throws with the code. */
export function setDown(h: Harness, s: ClientSession, item: string, dx: number, dz: number, on = -1, lift = 0): number {
  takeInHand(h, s, h.reg.index.get(item)!);
  const e = h.ent(s);
  const [x, z] = [Math.round((h.world.ents.x[e]! + dx) * STRUCT_UNITS), Math.round((h.world.ents.z[e]! + dz) * STRUCT_UNITS)];
  const code = send(h, s, CMD_PLACE, (w) => (on < 0 ? writeNew(w, 0, x, z, 0, lift) : writeRest(w, 0, on, x, z, 0)));
  if (code !== RESULT_OK) throw new Error(`${item} was not set down: code ${code}`);
  h.run(100);
  return h.host.build.last;
}

/** Hangs the held item on the face at a world point in metres. */
export function hangOn(h: Harness, s: ClientSession, item: string, wall: number, x: number, y: number, z: number): number {
  takeInHand(h, s, h.reg.index.get(item)!);
  const code = send(h, s, CMD_PLACE, (w) => writeHang(w, 0, wall, Math.round(x * STRUCT_UNITS), Math.round(y * STRUCT_UNITS), Math.round(z * STRUCT_UNITS)));
  if (code !== RESULT_OK) throw new Error(`${item} could not hang on the wall: code ${code}`);
  return h.host.build.last;
}

/** Sends STRUCT_DEVICE for the device at `ref` and gives the server's code. */
export function useDevice(h: Harness, s: ClientSession, ref: number, action: number, arg = 0, text = ""): number {
  return send(h, s, CMD_STRUCT, (w) => writeDeviceAct(w, ref, action, arg, text));
}
