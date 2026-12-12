import type { CombatEvent } from "../session.ts";
import type { Collector } from "./collector.ts";
import type { Scene } from "./scene.ts";

export const COLLECTOR: { make: (() => Collector) | null } = { make: null };

let loading: Promise<unknown> | null = null;

export function loadCollector(): Promise<unknown> {
  return loading ??= import("./collector.ts").catch(() => { loading = null; });
}

/** Keep the original pulse time so a slow download cannot replay an old strike. */
export function collect(scene: Scene, event: CombatEvent): void {
  const now = scene.now;
  if (COLLECTOR.make) {
    (scene.collector ??= COLLECTOR.make()).pulse(event, now);
    return;
  }
  const pending = loadCollector();
  void pending.then(() => {
    if (COLLECTOR.make) (scene.collector ??= COLLECTOR.make()).pulse(event, now);
  });
}
