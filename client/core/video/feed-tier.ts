import { nearer, tierOf, type Tier } from "../assets/tiers.ts";
import { PROGRAM } from "../render/programs.ts";

const medium = tierOf("medium");

/** The satellite draws the world's palette, lit by the same hour as the main view. */
export const FEED_TIER: Tier = {
  ...medium,
  programs: [
    PROGRAM.sky,
    PROGRAM.flat,
    PROGRAM.flatFar,
    PROGRAM.far,
    PROGRAM.cityFar,
    PROGRAM.terrain,
    PROGRAM.terrainWindow,
    PROGRAM.terrainFar,
    PROGRAM.terrainWindowFar,
    PROGRAM.pulled,
    PROGRAM.water,
    PROGRAM.skyline,
    PROGRAM.seeThrough,
  ],
  city: { levels: nearer(medium.city.levels, 0.4) },
  texture: 0,
  textureShare: 0,
  gpuBytes: 48 * 1024 * 1024,
  budget: { triangles: 600000, draws: 384 },
  finish: "light",
  finishes: 0,
  shadows: tierOf("lowpoly").shadows,
  eyeShadow: false,
  roofs: false,
  clouds: 0,
  reflectionHz: 0,
  roadLightCars: 0,
  details: { pool: 0, share: 0, reach: 0, fill: 0 },
  splashMeshes: 0,
  waterHits: 0,
  waterMarks: 0,
  fires: { most: 0, tongues: 0, lights: 0, plume: 0 },
  screens: { ...medium.screens, count: 0, layers: 0, video: 0, fps: 0 },
  prints: { side: 0, layers: 0 },
};
