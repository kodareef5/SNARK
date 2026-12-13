import { EE_DEFAULTS, EE_SWITCHES, type EePolicy, type EeSwitch } from "../../shared/net/ee.ts";
import type { EntityRecord } from "../records.ts";
import { EE, type EeState } from "./ee.ts";

export function permission(st: EeState, key: EeSwitch): boolean {
  return !st.active || (st.policy ?? EE_DEFAULTS)[key];
}

export function changedPolicy(st: EeState, key: string, value: string): EePolicy | null {
  const p = { ...st.policy ?? EE_DEFAULTS };
  if (key === "water" || key === "food") {
    if (value !== "auto" && value !== "critical" && value !== "off") return null;
    p[key] = value;
  } else {
    if (!EE_SWITCHES.includes(key as EeSwitch) || (value !== "on" && value !== "off")) return null;
    p[key as EeSwitch] = value === "on";
  }
  return p;
}

export function travelPolicy(rec: EntityRecord | undefined) {
  const st = rec?.part(EE), { suit, fly, ride, car, teleport } = st?.policy ?? EE_DEFAULTS;
  const excluded = [st?.carrier ?? 0, st?.job?.destination ?? 0, st?.job?.backup ?? 0, st?.paused?.relay?.pid ?? 0];
  for (const a of [...st?.queue ?? [], ...st?.manual ?? []]) {
    if (a.relay?.pid) excluded.push(a.relay.pid);
    if (a.carrier) excluded.push(a.carrier);
  }
  const pads = st?.pads?.filter(d => d.safe) ?? [];
  return { suit, fly, ride, car, teleport, pads, excluded };
}
