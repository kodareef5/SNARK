import { constrainedConnection, warmBudget } from "../core/startup-budget.ts";
import { WorldWarmup, type Say } from "../core/world-warmup.ts";
import { connectionHint, startupQueue } from "./startup-budget.ts";

let current: WorldWarmup | undefined;

/**
 * The warm-up for the world at `address`. A title's guess spends nothing on a slow link or from a hidden page; a world the
 * player chose fetches what its page waits for on any link. Data saver stops both.
 */
function forWorld(address: string, chosen: boolean): WorldWarmup | undefined {
  const base = new URL(address, document.baseURI);
  if (base.origin !== location.origin || !["http:", "https:"].includes(base.protocol) || base.username || base.password || !base.pathname.endsWith("/") || base.search || base.hash) return;
  const hint = connectionHint();
  const budget = warmBudget(hint, chosen, document.hidden);
  if (budget === null) {
    if (hint?.saveData || !current?.chosen) stopPreloading();
    return;
  }
  if (current?.base !== base.href) {
    stopPreloading();
    current = new WorldWarmup(base.href, startupQueue(budget));
  }
  if (chosen) current.chosen = true;
  return current;
}

export function stopPreloading(): void {
  current?.queue.close();
  current = undefined;
}

/**
 * The page is going to the chosen world's page at `address`: what it still fetches for it is left to finish as the page
 * goes, not cancelled. Only what was fetched to outlive the page does (client/entry/startup-budget.ts).
 */
export function enteringWorld(address: string): void {
  if (current?.chosen && current.base === new URL(address, document.baseURI).href) current.entering = true;
}

addEventListener("pagehide", () => {
  if (!current?.entering) stopPreloading();
});
addEventListener("pageshow", () => {
  if (current) current.entering = false;
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && !current?.chosen) stopPreloading();
});
const connection = connectionHint();
connection?.addEventListener?.("change", () => {
  if (connection.saveData || (constrainedConnection(connection) && !current?.chosen)) stopPreloading();
});

/** Start shared game files as soon as a world is selected. A title's guess spends no bytes on a slow connection; a chosen world fetches what its page waits for. */
export async function preloadLaunch(base: string, signal: AbortSignal, chosen = false): Promise<void> {
  if (!signal.aborted) await forWorld(base, chosen)?.launch(signal);
}

/** Warm the first-frame terrain around a chosen world's spawn or persisted survivor position. */
export async function preloadWorld(base: string, x: number, z: number, signal: AbortSignal, say?: Say): Promise<void> {
  if (signal.aborted) return;
  const world = forWorld(base, true);
  if (world) await Promise.all([world.launch(signal), world.spawn(x, z, signal, say)]);
}
