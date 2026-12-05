/** The ground height is the vertical span of the satellite picture in metres. */
export interface FeedView {
  x: number;
  z: number;
  ground: number;
  look: number;
}

/** The page steps this renderer in idle time and copies a settled frame into the face layer. */
export interface FeedStage<Picture = unknown> {
  readonly picture: Picture;
  step(view: Readonly<FeedView>): boolean;
  dispose(): void;
}
