// Server poses and matching course geometry for a two-viewport flight replay.
export interface Pose {
  t: number; tick: number; x: number; y: number; z: number; yaw: number; speed: number;
  vx: number; vz: number; flags: number; anim: number; cue: number; gate: number;
}
export interface Take {
  label: string; frames: Pose[]; kind: number; id: number; gear: number[]; look: number[];
  result: string; contacts: number; seconds: number; exitSpeed: number | null;
}
export interface Pair {
  title: string; seed: number; pieces: { id: string; x: number; y: number; z: number; yaw: number }[]; gates: { x: number; z: number }[]; yaw: number;
  takes: [Take, Take]; content: string; sky: string; fps: number;
}
