// A radio's station on the wire: 0 for off, else its place in stations.json plus one. A car or a boat carries its own in
// its water word (shared/sim/vehicle-presentation.ts), a body the one in its hand with its gear (shared/net/view.ts).
// Here and not in client/core/sound/radio.ts, so the server and the key that tunes (client/core/keys.ts) need not take
// the player into the first frame's script.

/** Bits a station takes on the wire. */
export const RADIO_BITS = 3;
/** The most stations the wire can name: three bits, less off. */
export const RADIO_MOST = (1 << RADIO_BITS) - 1;

/** The station after `current` that has something to play, or off after the last. `playable` is by station index. */
export function tuneNext(current: number, playable: readonly boolean[]): number {
  const n = Math.min(playable.length, RADIO_MOST);
  for (let k = Math.max(0, current); k < n; k++) if (playable[k]) return k + 1;
  return 0;
}
