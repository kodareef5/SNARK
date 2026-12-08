// The hold-E wheel's place in the first frame (planning/workstreams/ark-parity.md). Its screen (ui/tame-wheel.ts) is
// fetched the first time a creature of the tribe is looked at. Until then a stand-in holds its place in SCREENS.

import type { AppFrame } from "./frame.ts";
import type { RemoteSample } from "./session.ts";
import type { Screen } from "./ui/screen.ts";

/** The wheel's node keys, which its stand-in declares too. */
export const WHEEL_BANDS = [{ from: 15200000, count: 200 }] as const;

/**
 * The wheel's code once it has come. `want` is the creature a hold asked it to open on, by entity index, or -1; `people`
 * is the sample that creature is in. `pick` finds the tribe's creature along a finger's long press from the camera at
 * `from` along `dir`, and asks for the wheel on it.
 */
export const WHEEL_CODE: {
  screen: (() => Screen) | null;
  want: number;
  people: RemoteSample | null;
  pick: ((f: AppFrame, from: { x: number; y: number; z: number }, dir: ArrayLike<number>) => void) | null;
} = { screen: null, want: -1, people: null, pick: null };

let asked: Promise<unknown> | null = null;

/** The wheel's code, fetched once. A fetch that fails may be asked again. */
export function askWheel(): Promise<unknown> {
  return (asked ??= import("./ui/tame-wheel.ts").catch((e: unknown) => {
    asked = null;
    throw e;
  }));
}
