import { chunkAt, chunkCx, chunkCz } from "../../shared/coords.ts";
import type { GameApp } from "../core/game-app.ts";

// A map part can fail or the player can outpace the stream.
const EXTRA_WAIT_MS = 2500;
const SOUND_WAIT_MS = 12_000;

/** The finishes are in, and the body's chunk and its neighbours have their buildings. */
export function streetReady(app: GameApp, counts: Uint16Array): boolean {
  const scene = app.scene, world = app.session.world;
  if (!scene || !world || !scene.finishNear.through) return false;
  const r = scene.assets.residency;
  if (r.flying || r.waiting || r.wanting()) return false;
  const d = world.dims, own = app.session.own;
  const at = chunkAt(d, own.x, own.z), col = chunkCx(d, at), row = chunkCz(d, at);
  for (let z = Math.max(0, row - 1); z <= row + 1 && z < d.chunksZ; z++) {
    for (let x = Math.max(0, col - 1); x <= col + 1 && x < d.chunksX; x++) {
      const c = z * d.chunksX + x;
      if (counts[c] && !world.far.complete(c)) return false;
    }
  }
  return true;
}

/** Ask for play first. Give nearby terrain and buildings a head start on the extra artwork. */
export function afterDraw(play: () => void, extras: () => void, audio: () => void, ready: () => boolean) {
  let first = -1, added = false, warmed = false;
  return (now: number, near: boolean, muted: boolean, talking: boolean): void => {
    if (first < 0) {
      first = now;
      play();
    } else if (!added && (near || now - first >= EXTRA_WAIT_MS)) {
      added = true;
      extras();
    }
    if (!warmed && (!muted || talking || now - first >= SOUND_WAIT_MS || (near && ready()))) {
      warmed = true;
      audio();
    }
  };
}
