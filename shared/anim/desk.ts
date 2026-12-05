// The tek workstation (content/items/stations.ts) in its own frame with the floor at 0: where its chair puts the hips of
// one sitting, the laptop's keys, the mouse beside it and the desktop. The desk's holds (emote-clips.ts) reach for these,
// and the chair and mouse are built at them (tools/pack/desk-chair.ts). One sits facing -Z.

type V = readonly [number, number, number];

export const DESK = {
  /** The hips of one sitting: sit_idle's height over the floor, before the laptop and clear of the left pedestal. */
  hips: [-0.25, 0.529, 0.66] as V,
  /** The middle of the laptop's home row, on its keys' tops. */
  keys: [-0.3, 0.828, 0.04] as V,
  /** The middle of the mouse's back, right of the laptop. */
  mouse: [0.02, 0.8225, 0.15] as V,
  /** The desktop's height, its front edge, and the laptop's base: x from, x to, z from, z to, its top. */
  top: 0.7875,
  edge: 0.443,
  laptop: [-0.479, -0.121, -0.08, 0.19, 0.83] as readonly [number, number, number, number, number],
  /** Half the chair's width, its cushion's height, and how far its cushion's front and back are from the hips. */
  side: 0.25,
  cushion: 0.474,
  front: 0.13,
  back: 0.33,
} as const;

/** sit_idle's hips from the feet of one seated, +Z ahead: the motion library's chair take, as fitted. */
export const SEATED_HIPS: V = [0.003, 0.529, -0.322];

/** A point of the desk's frame as the seated body's model space has it: +X its left, +Z ahead, its feet at 0. */
export function deskToBody(p: V): [number, number, number] {
  return [SEATED_HIPS[0] + DESK.hips[0] - p[0], p[1], SEATED_HIPS[2] + DESK.hips[2] - p[2]];
}

/** A point of the seated body's model space in the desk's frame. */
export function bodyToDesk(x: number, y: number, z: number): [number, number, number] {
  return [DESK.hips[0] + SEATED_HIPS[0] - x, y, DESK.hips[2] + SEATED_HIPS[2] - z];
}
