// The figure in a stat sheet: the survivor or the open tame, drawn live on a stage of its own and read back into the
// sheet's figure box (ui/figure-box.ts). Its posing comes in a file of its own (render/figure-late.ts), fetched the first
// time a sheet asks for a figure; a player who never opens one never fetches it. Until it has come the box shows what it
// showed before: the survivor's portrait, or the tame's species in words.

import type { FramePacket } from "./render/packet.ts";
import type { Scene } from "./render/scene.ts";
import type { ClientSession, RemoteSample } from "./session.ts";

/** The interface's image slot the figure is read back into. */
export const IMAGE_FIGURE = 47;

/** What the late file gives the scene. */
export interface FigureCode {
  /** As the frame begins: keeps room for the figure's draws, so a crowded frame cannot drop them. */
  begin(scene: Scene, p: FramePacket): void;
  /** First among the bodies: poses the figure, so its bones are taken before the crowd's. */
  pose(scene: Scene, p: FramePacket, remote: RemoteSample | null): void;
  /** Once the frame's draws are in order: the figure's draws after them (FramePacket.figure), counted while each draw's finish is worked out and joins are marked. */
  flush(scene: Scene, p: FramePacket): void;
  /** Then the frame's count goes back to the world's draws, which the figure's follow. */
  close(scene: Scene, p: FramePacket): void;
}

/** The figure's code once it has come, the session it dresses the survivor from, and CSS pixels a unit times the pixel ratio drawn at. */
export const FIGURE: { code: FigureCode | null; session: ClientSession | null; scale: number } = { code: null, session: null, scale: 1 };

let asked: Promise<unknown> | null = null;

/** A sheet asks for a figure: the code is fetched once, and a fetch that failed is asked again. */
export function askFigure(session: ClientSession, scale: number): void {
  FIGURE.session = session;
  FIGURE.scale = scale;
  asked ??= import("./render/figure-late.ts").catch(() => (asked = null));
}
