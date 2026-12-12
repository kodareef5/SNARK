import { LOOK_BYTES, validLook } from "../../shared/anim/look.ts";
export interface EntrySurvivor {
  id: number;
  name: string;
  level: number;
  xp?: number;
  lastLogin?: number | null;
  playMs?: number | null;
  dead: boolean;
  x?: number;
  z?: number;
  look: number[] | null;
}
/** A survivor with the map it is on: `world` is the map's address. */
export interface Placed extends EntrySurvivor {
  world: string;
  server: string;
  map: string;
}
export interface Remembered extends Placed {
  played: number;
  /** The tag of the account the survivor belongs to; "" or missing for one held by browser keys. */
  account?: string;
}
export interface Launch {
  intent: "create" | "resume";
  name: string;
  look?: number[];
  spawn?: number;
  password: string;
  request?: string;
  /** Where a survivor resumed was when the roster was read, in metres: the game page asks for its ground first. */
  x?: number;
  z?: number;
}
export const launchKey = (path: string) => "snark.launch." + path.replace(/(?:index|play)\.html$/, "");
export const savedName = (s: unknown): s is string => typeof s==="string" && /^[A-Za-z0-9 _-]{1,24}$/.test(s);
export const validName = (s: string) => savedName(s) && s.trim() === s;
export function readLaunch(input: string | null): Launch | null {
  try {
    const a = JSON.parse(input ?? "null");
    if (!a || !savedName(a.name) || typeof a.password !== "string") return null;
    if (a.intent === "resume") return { intent: a.intent, name: a.name, password: a.password, ...(Number.isFinite(a.x) && Number.isFinite(a.z) ? { x: a.x, z: a.z } : {}) };
    if (
      a.intent !== "create" || !validName(a.name) ||
      !Array.isArray(a.look) ||
      a.look.length !== LOOK_BYTES || !a.look.every((b:unknown)=>typeof b==="number" && Number.isInteger(b) && b>=0 && b<=255) ||
      !validLook(Uint8Array.from(a.look)) ||
      !Number.isInteger(a.spawn) ||
      a.spawn < 0 ||
      a.spawn > 254
    )
      return null;
    return {
      intent: a.intent,
      name: a.name,
      password: a.password,
      look: [...a.look] as number[],
      spawn: a.spawn,
      ...(/^[a-f0-9]{32}$/.test(a.request) ? { request: a.request } : {}),
    };
  } catch {
    return null;
  }
}

/** Where the game page at `path` last saw survivor `name`, kept on this device so its next join asks for the ground there first. */
export const placeKey = (path: string, name: string) => "snark.place." + path.replace(/(?:index|play)\.html$/, "") + "\n" + name;
export function readPlace(input: string | null): { x: number; z: number } | null {
  try {
    const a = JSON.parse(input ?? "null");
    return a && Number.isFinite(a.x) && Number.isFinite(a.z) ? { x: a.x, z: a.z } : null;
  } catch {
    return null;
  }
}

type Point = { x: number; z: number };

/** Where to ask for ground before the welcome. Only a direct join falls back to the world's default spawn. */
export function nearGuess(launch: Launch | null, spawns: readonly Point[], remembered: () => Point | null, spawn?: Point): Point | null {
  if (launch?.intent === "create") return spawns[launch.spawn ?? -1] ?? null;
  if (launch?.x !== undefined && launch.z !== undefined) return { x: launch.x, z: launch.z };
  return remembered() ?? (launch ? null : spawn ?? null);
}
