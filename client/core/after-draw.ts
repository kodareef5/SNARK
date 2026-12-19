import { chunkAt, chunkCx, chunkCz } from "../../shared/coords.ts";
import { SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { MF_DOWN, MF_LED } from "../../shared/sim/character.ts";
import { DRAW_TEXTURED } from "./render/packet.ts";
import type { GameApp } from "./game-app.ts";

// A map part can fail or the player can outpace the stream.
const EXTRA_WAIT_MS = 2500;
const SOUND_WAIT_MS = 12_000;
const REVEAL_MS = 10_000;

/** The finishes are in, and the body's chunk and its neighbours have their buildings. */
export function streetReady(app: GameApp, counts: Uint16Array): boolean {
  const scene = app.scene, world = app.session.world;
  if (!scene || !world || !scene.finishNear.through) return false;
  const r = scene.assets.residency;
  if (r.flying || r.waiting || r.wanting()) return false;
  return buildingsReady(app, counts);
}

function buildingsReady(app: GameApp, counts: Uint16Array): boolean {
  const world = app.session.world!;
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

/**
 * What a first look can wait for, a bit each: the world and its scene, the survivor's skin, the body predicted, the map
 * round the body handed over, the buildings of the body's chunk and its neighbours, the finishes, a first step of each
 * texture on screen, and a textured draw.
 */
export const WAIT_WORLD = 1, WAIT_SKIN = 2, WAIT_BODY = 4, WAIT_MAP = 8, WAIT_BUILDINGS = 16, WAIT_FINISH = 32, WAIT_FIRSTS = 64, WAIT_TEXTURED = 128;
export const WAIT_NAMES: readonly string[] = ["the world", "the skin", "the body", "the map round the body", "the near buildings", "the finishes", "first steps of the wide textures", "a textured draw"];

/**
 * What a first look still waits for (WAIT_*), or 0. The textured draw is looked for once nothing else is missing. A
 * texture is waited for only where it is shown wider than a first step: a smaller one is a few pixels of flat colour.
 */
export function waitingFor(app: GameApp, counts: Uint16Array, skinReady: boolean): number {
  const { scene, session } = app;
  let waits = skinReady ? 0 : WAIT_SKIN;
  if (!scene || !session.world) return waits | WAIT_WORLD;
  // A spectator or a player choosing a body cannot wait for its prediction.
  if (session.sessionState !== SESSION_ALIVE) return waits;
  if (!session.predicting && !(session.own.mflags & (MF_DOWN | MF_LED)) && !session.airCamera.id) waits |= WAIT_BODY;
  if (!app.mapLoader?.near) waits |= WAIT_MAP;
  if (!buildingsReady(app, counts)) waits |= WAIT_BUILDINGS;
  const p = scene.packet;
  if (!p.lit) return waits;
  if (!scene.finishNear.through) waits |= WAIT_FINISH;
  if (scene.assets.residency.bareWide()) waits |= WAIT_FIRSTS;
  if (waits !== 0) return waits;
  for (let i = 0; i < p.drawCount; i++) if (p.drawFlags[i]! & DRAW_TEXTURED) return 0;
  return WAIT_TEXTURED;
}

/** A first look needs one step of each visible texture. Finer steps can follow. */
export function presentable(app: GameApp, counts: Uint16Array, skinReady: boolean): boolean {
  return waitingFor(app, counts, skinReady) === 0;
}

/** Start the limit at the first draw. A stalled stream must not hide the world. */
export function firstView(first: () => void, lift: (timedOut: boolean) => void, later: (run: () => void, ms: number) => void) {
  let started = false, shown = false;
  const show = (timedOut: boolean) => {
    if (shown) return;
    shown = true;
    lift(timedOut);
  };
  return (ready: boolean): void => {
    if (!started) {
      started = true;
      first();
      if (!ready) later(() => show(true), REVEAL_MS);
    }
    if (ready) show(false);
  };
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
