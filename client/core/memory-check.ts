// When the renderer checks the GPU for an out-of-memory error (client/shell/gl.ts `draw`).
//
// The check is gl.getError(). It blocks until the GPU has finished everything queued, which on a busy GPU is 30 to 60 ms.
// So the renderer checks for free when the GPU is idle. On a busy GPU it checks on a timer, and only once memory use is
// over half the tier's GPU budget: every 5 s while use is at a new high, every 60 s while it is not. Under half the
// budget a busy GPU is not checked: loading a city took use to a new high every few seconds, and each check was a hitch.

/** Timer while GPU memory use is above the highest use that passed a check. */
export const CHECK_MS_GROWING = 5000;
/** Timer while it is not. */
export const CHECK_MS_STEADY = 60000;
/** Use counts as a new high once it is 5% over the last checked high. Walking around moves it a few percent. */
export const NEW_HIGH = 1.05;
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
  return waitedMs >= (usedBytes > checkedBytes * NEW_HIGH ? CHECK_MS_GROWING : CHECK_MS_STEADY);
}
