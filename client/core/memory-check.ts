// When the renderer checks the GPU for an out-of-memory error (client/shell/gl.ts `draw`).
//
// The check is gl.getError(). It blocks until the GPU has finished everything queued, which on a busy GPU is 30 to 80 ms.
// So the renderer checks for free when the GPU is idle. On a busy GPU it checks only once memory use is over half the
// tier's GPU budget and a quarter above the highest use that passed a check, and then no more often than every 5 s.
// Use that has passed a check is not checked again on a timer: a GPU that held this much a minute ago holds it now, and
// the once-a-minute check that stood here was a 60 ms hitch a minute for a player standing still.

/** The least time between checks on a busy GPU. */
export const CHECK_MS_GROWING = 5000;
/** Use counts as a new high once it is a quarter over the last checked high: four checks from half the budget to all of it. */
export const NEW_HIGH = 1.25;
/** The share of the tier's GPU budget under which a busy GPU is not checked. */
export const SAFE_SHARE = 0.5;

/**
 * True when the renderer should check for out-of-memory before this frame's uploads.
 * `gpuIdle`: the GPU had finished the previous frame, so the check will not block.
 * `waitedMs`: time since the oldest unchecked upload, or -1 with none.
 * `usedBytes`: GPU memory in use, by our own count. `checkedBytes`: the highest use that passed a check.
 * `safeBytes`: SAFE_SHARE of the tier's GPU budget.
 */
export function memoryCheckDue(gpuIdle: boolean, waitedMs: number, usedBytes: number, checkedBytes: number, safeBytes: number): boolean {
  if (gpuIdle) return true;
  if (waitedMs < 0 || usedBytes <= safeBytes) return false;
  return usedBytes > checkedBytes * NEW_HIGH && waitedMs >= CHECK_MS_GROWING;
}
