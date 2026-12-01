# Skateboard review

The review runs the game server, predicts the mounted player in the client and records its WebGL renderer. A repeatable ride crosses from a left carve into a right carve on level ground.

- `bun tools/snap.ts --skate` writes the chase, side, front, top and orbit strips to `.cache/skate-review/`. Chase and side also get a 30 fps MP4 on each body. The same directory holds geometry measurements in both stances. Use `--out DIR` for a separate take, `--body m|f` or `--view side` to limit it, and `--pack FILE` to use a prepared full game pack. The review needs Chrome and FFmpeg.
- `bun tools/skate/measure.ts` measures both bodies in bare feet, cloth, hide and Meridian boots. Pass `--switch` to test the opposite stance and `--verify` to enforce the angle and contact limits. The knee angle compares the transverse thigh axis to the actual bend plane. Signed sole gap is the closest point of the skinned outsole to the deck surface beneath it. A negative gap is penetration. The drift is ankle travel in board space.
- `taskset -c 4 bun tools/skate/measure.ts --bench` measures the native occupant solve on one core through a continuous two-way turn. Use the same core and application build settings for both runs. `SNARK_CORE_PACK` can point to the same prepared pack throughout a run.
- `bun tools/skate/film.ts BEFORE AFTER OUTPUT.mp4` places matching takes side by side at game speed and quarter speed. It checks that the board followed identical positions, steering and bank in each pair and decodes the finished film before saving it.

`bun tools/skate/review.ts` covers the wider sequence of riding, tricks, landings and controls.
