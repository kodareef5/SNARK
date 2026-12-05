// The riders' grip poses (PackRig.grips), a part of the clip file the boot pack leaves out (tools/pack/split.ts). Only
// a body that rides or drives reaches for a bar, so a client takes the part after its first frame and a server as it
// starts.
//
//   0   u32 length of the JSON in bytes, padded with spaces to a multiple of 4
//   4   JSON: by rig id, its grips. A grip's `poses` is the count of its words in the blob, at `at`; a grip whose poses
//       fixed point cannot hold keeps them in the JSON whole, and has no `at`
//   ..  blob: a grip's poses in 1/GRIP_POSE_UNITS, each less the same column a row before, zigzagged as i32, every
//       lowest byte first and then each higher byte

import { GRIP_POSE_FLOATS, GRIP_POSE_UNITS, decodeUtf8, type PackGrip, type PackRig } from "./pack.ts";

/** A grip as the part's JSON gives it. */
export type StoredGrip = PackGrip & { at?: number };

/** The grips of a grip part, by rig id. Throws with a reason where the part does not read. */
export function readGrips(file: Uint8Array): Map<string, PackGrip[]> {
  if (file.length < 4) throw new Error("grips: part too short");
  const head = new DataView(file.buffer, file.byteOffset, file.byteLength).getUint32(0, true);
  if (4 + head > file.length) throw new Error("grips: truncated header");
  const rows = JSON.parse(decodeUtf8(file.subarray(4, 4 + head))) as Record<string, StoredGrip[]>;
  const blob = file.subarray(4 + head);
  const out = new Map<string, PackGrip[]>();
  for (const [rig, grips] of Object.entries(rows)) {
    if (!Array.isArray(grips)) throw new Error(`grips: invalid grips for ${rig}`);
    out.set(rig, grips.map(({ at, ...grip }) => {
      if (at === undefined) return grip;
      const count = Array.isArray(grip.poses) && grip.poses.length === 1 ? grip.poses[0]! : 0;
      if (!Number.isSafeInteger(at) || at < 0 || !Number.isSafeInteger(count) || count <= 0 || at + count * 4 > blob.length) throw new Error(`grips: grip ${grip.mesh} points outside the part`);
      const previous = new Int32Array(GRIP_POSE_FLOATS);
      grip.poses = Array.from({ length: count }, (_, k) => {
        let zigzag = 0;
        for (let byte = 0; byte < 4; byte++) zigzag |= blob[at + byte * count + k]! << (byte * 8);
        const column = k % GRIP_POSE_FLOATS;
        previous[column] = previous[column]! + ((zigzag >>> 1) ^ -(zigzag & 1));
        return previous[column]! / GRIP_POSE_UNITS;
      });
      return grip;
    }));
  }
  return out;
}

/** `rigs` with the grips of a grip part. A grip for a rig not among them is an error, as the part is of another build. */
export function withGrips(rigs: readonly PackRig[], file: Uint8Array): PackRig[] {
  const rows = readGrips(file);
  const result = rigs.map((rig) => {
    const grips = rows.get(rig.id);
    if (grips === undefined) return rig;
    rows.delete(rig.id);
    return { ...rig, grips };
  });
  if (rows.size) throw new Error("grips: a grip names an unknown rig");
  return result;
}
