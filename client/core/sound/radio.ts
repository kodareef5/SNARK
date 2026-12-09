// The radio: six stations (assets/source/core/radio/stations.json), each a rotation of songs, DJ links, ad breaks,
// jingles and station IDs. Every client hears the same station state with nothing sent while it plays: the schedule is a
// pure function of the server's clock and the station, laid out an hour at a time.

/** The station a vehicle or a held radio is tuned to on the wire: 0 for off, else its index in stations.json plus one. */
export const RADIO_OFF = 0;
/** The most stations the wire can name (3 bits, less off). */
export const RADIO_MOST = 7;

/** The station after `current` that has something to play, or off after the last. `playable` is by station index. */
export function tuneNext(current: number, playable: readonly boolean[]): number {
  const n = Math.min(playable.length, RADIO_MOST);
  for (let k = Math.max(0, current); k < n; k++) if (playable[k]) return k + 1;
  return RADIO_OFF;
}

/** Plays the radio for one client each frame (Sounds.radio). */
export class RadioPlayer {
  /** By station index: whether it has anything to play in this build. */
  playable: readonly boolean[] = [];
}
