// Both hands share this layout in the local first-person skin.
export const GRIP_ROWS = 17;
export const GRIP_FIRST = 3;
export const THUMB_TIP = 15;
export const THUMB_WEB = 16;
export const WRIST_BLEND = 0.6;

// Flexion centres measured from the hand joint along each of the two scans, in metres.
export const DIGITS = [
  [
    [.107, .145, .173, .041],
    [.11, .15, .178, .016],
    [.106, .144, .17, -.006],
    [.099, .132, .154, -.027],
  ],
  [
    [.085, .12, .148, .03],
    [.088, .126, .158, .01],
    [.085, .12, .149, -.008],
    [.079, .108, .133, -.023],
  ],
] as const;
