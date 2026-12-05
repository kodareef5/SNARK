import type { ScreenType } from "../../shared/video/clip.ts";

export type ScreenSource = { off: true } | { channel: string } | { desk: number };

export interface ScreensApi {
  channels(type: ScreenType): readonly string[];
  standing(type: ScreenType): string;
  /** Changes a screen on one of the module's devices. Null follows its type's programme. */
  show(device: number, source: ScreenSource | null): void;
}
