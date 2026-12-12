// A map part can fail or the player can outpace the stream.
const EXTRA_WAIT_MS = 2500;

/** Ask for play first. Give nearby terrain and buildings a head start on the extra artwork. */
export function afterDraw(play: () => void, extras: () => void): (now: number, near: boolean) => void {
  let first = -1, added = false;
  return (now, near) => {
    if (first < 0) {
      first = now;
      play();
    } else if (!added && (near || now - first >= EXTRA_WAIT_MS)) {
      added = true;
      extras();
    }
  };
}
