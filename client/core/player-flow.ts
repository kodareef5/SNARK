import type { EntrySurvivor } from "./entry-state.ts";

interface PlayableWorld {
  address: string;
  players: number;
  max: number;
  online?: boolean;
  password?: boolean;
}

const localAddress = (address: string, origin: string): boolean => address.startsWith(origin + "/");

/**
 * The local world a title warms before the player chooses: the last one played, the page's own, or at a cluster's root the
 * one Play would open. None when Play goes to another server.
 */
export function titlePreloadWorld<W extends PlayableWorld>(worlds: readonly W[], here: string | null, recent: string | null, origin: string): string | null {
  const address = recent ?? here ?? playWorld(worlds, null, origin)?.address;
  return address && localAddress(address, origin) ? address : null;
}

/** Opens the world hosting the page, or the first open local world with room. */
export function playWorld<W extends PlayableWorld>(worlds: readonly W[], here: string | null, origin: string): W | null {
  const local = worlds.filter((w) => w.online !== false && localAddress(w.address, origin));
  return (here ? local.find((w) => w.address === here) : null)
    ?? local.find((w) => w.password !== true && (w.max === 0 || w.players < w.max))
    ?? null;
}

/** The world the title's live scene loads from: the one it warms, or the one Play would open. Its files are the ones that world's page wants. */
export function titleSceneWorld<W extends PlayableWorld>(worlds: readonly W[], here: string | null, recent: string | null, origin: string): string | null {
  return titlePreloadWorld(worlds, here, recent, origin) ?? playWorld(worlds, here, origin)?.address ?? null;
}

/**
 * Where the title's scene loads from: a frame already running keeps its page; a new one loads from the world's address, or
 * waits for the world list (null) until it is in or the wait is over, then loads from the page's root.
 */
export function titleSceneHome(running: string | null, world: string, listed: boolean, waited: boolean, root: string): string | null {
  return running ?? (world || (listed || waited ? root : null));
}

interface Warming {
  address: string;
  x: number;
  z: number;
  signal: { readonly aborted: boolean };
  done: boolean;
}

/** A warm-up still running for the same world and place goes on: starting it again cancels its own fetches. */
export function warmingThere(job: Warming | null, address: string, x: number, z: number): boolean {
  return !!job && !job.done && !job.signal.aborted && job.address === address && job.x === x && job.z === z;
}

export function playSurvivor(rows: readonly EntrySurvivor[], named: string): EntrySurvivor | undefined {
  if (named) return rows.find((r) => r.name === named);
  return rows.reduce<EntrySurvivor | undefined>((chosen, row) =>
    !chosen || (row.lastLogin ?? 0) > (chosen.lastLogin ?? 0) ? row : chosen, undefined);
}

interface SpawnChoice { name: string; x: number; z: number }

/** A remembered choice is reusable by name even if the map reordered its public spawn points. */
export function defaultEntrySpawn(points: readonly SpawnChoice[], last: string | null): number {
  const usable = (p: SpawnChoice): boolean => p.name.trim() !== "" && Number.isFinite(p.x) && Number.isFinite(p.z);
  const recalled = last ? points.findIndex((p) => p.name === last && usable(p)) : -1;
  return recalled >= 0 ? recalled : points.findIndex(usable);
}
