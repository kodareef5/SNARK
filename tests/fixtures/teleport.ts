// Pads and trips for the teleporter's tests: a camp with the module loaded and pads in hand, pads set down from the hand
// as a client sets them, and a trip asked for from a pad's panel as a client asks.

import type { ClientSession } from "../../client/core/session.ts";
import type { DeviceView } from "../../server/api/device.ts";
import { teleporter } from "../../modules/teleporter.ts";
import { takePanel } from "../../client/core/device-panel-load.ts";
import { BitReader } from "../../shared/net/codec.ts";
import { ROW_LIST, readPanel, type WirePanel } from "../../shared/net/panel.ts";
import { camp, put, type Camp, type CampOptions, type Spot } from "../kit/kit.ts";
import { setDown, useDevice } from "./device-kinds.ts";
import type { Harness } from "./net.ts";

export const PIECE = "core:piece_teleporter_large";
/** The pad's actions by their place in the module's def. */
export const ACT_OPEN = 0;
export const ACT_GO = 1;
export const ACT_NAME = 2;
export const ACT_PUBLIC = 3;
export const ACT_RANK = 4;
/** Metres from the middle to the rim. */
export const PAD_R = 12;

/** A camp with the teleporter module, pads in hand and power not needed unless the rules say. */
export function padCamp(o: CampOptions = {}): Camp {
  return camp({ ...o, items: { [PIECE]: 6, ...o.items }, rules: { TeleportersRequirePower: false, ...o.rules }, host: { ...o.host, modules: [teleporter(), ...(o.host?.modules ?? [])] } });
}

/** Sets a pad down with its middle at `at`, from 14 m south of it, where `s` is left standing. The pad's ref. */
export function pad(h: Harness, s: ClientSession, at: Spot): number {
  put(h, s, { x: at.x, z: at.z - 14 });
  return setDown(h, s, PIECE, 0, 14);
}

/** Where a pad's floor is, `dx` and `dz` metres from its middle. */
export function onPad(h: Harness, ref: number, dx = 0, dz = 0): { x: number; y: number; z: number } {
  const t = h.world.structs.chunks[ref >>> 16]!, s = ref & 65535, k = t.kind[s]!;
  return { x: t.x[s]! + dx, y: t.y[s]! + (h.world.reg.device[k]?.clear?.floor ?? h.world.structs.top[k]!), z: t.z[s]! + dz };
}

/** Stands a survivor on a pad, `dx` and `dz` metres from its middle. */
export function stand(h: Harness, s: ClientSession, ref: number, dx = 0, dz = 0): void {
  const p = onPad(h, ref, dx, dz);
  const said = h.say(s, `tp ${p.x.toFixed(3)} ${p.y.toFixed(3)} ${p.z.toFixed(3)}`);
  if (!said[0]?.startsWith("at ")) throw new Error(`could not stand on the pad: ${said.join(" / ")}`);
  h.run(300);
}

/** The device a pad is. */
export function device(h: Harness, ref: number): DeviceView {
  const d = h.host.devices.at(ref);
  if (!d) throw new Error(`no device at ${ref}`);
  return d;
}

/** The panel `s` was sent last, read as the client reads it, or null for none. */
export function panelOf(s: ClientSession): WirePanel | null {
  const bytes = takePanel(s);
  return bytes && bytes.length > 0 ? readPanel(new BitReader(bytes)) : null;
}

/** The names its panel lists as places to go, in its order. */
export function destinations(p: WirePanel | null): string[] {
  const row = p?.rows.find((r) => r.type === ROW_LIST);
  return row && row.type === ROW_LIST ? row.items.map((it) => it.text) : [];
}

/** Opens a pad's panel and asks to go to the one named `to` (by default "Large teleporter", the first listed), as a client does. The result code, or -1 where none is listed. */
export function goTo(h: Harness, s: ClientSession, from: number, to = ""): number {
  useDevice(h, s, from, ACT_OPEN);
  h.run(200);
  const names = destinations(panelOf(s));
  const i = to === "" ? (names.length > 0 ? 0 : -1) : names.indexOf(to);
  if (i < 0) return -1;
  const code = useDevice(h, s, from, ACT_GO, i);
  h.run(50);
  return code;
}

/** Names the pad at `ref`, as its owner does from its panel. */
export function name(h: Harness, s: ClientSession, ref: number, text: string): void {
  useDevice(h, s, ref, ACT_NAME, 0, text);
  h.run(100);
}
