// Both faces mirror these dimensions in metres about the centre of the wall.
export const TEK_WALL = {
  width: 3, height: 3,
  panelX: 1.235, panelY: 1.29, panelZ: 0.05, fieldZ: 0.086, corner: 0.16,
  railX: 1.3, railY: 1.08, railZ: 0.084, railHalfWidth: 0.004,
} as const;

/** Fixed palette entry of the white-cyan emitter lens. */
export const TEK_RAIL_COLOUR = 64;

/** Dark cyan in the flat palette and an optical insert on a lit Tek casting. */
export const TEK_INLAY_COLOUR = 28;

/** The teleporter projectors keep the original forked casting. */
export const TEK_JAW = {
  foot: [[.051, .025], [.174, .185], [.307, .213], [.501, .143], [.742, .048], [.728, .027], [.280, .038]],
  cap: [[.112, .054], [.190, .149], [.306, .174], [.486, .121], [.638, .064], [.650, .051], [.281, .065]],
} as const;

/** The impact ray and the wall mesh use the same bevel at each corner. */
export const TEK_CLAMP = {
  low: .076, high: .097,
  foot: [[1.082, 1.222], [1.216, 1.088], [1.274, 1.088], [1.382, 1.196],
    [1.382, 1.35], [1.337, 1.395], [1.183, 1.395], [1.082, 1.294]],
  cap: [[1.096, 1.227], [1.221, 1.102], [1.268, 1.102], [1.368, 1.202],
    [1.368, 1.344], [1.331, 1.381], [1.189, 1.381], [1.096, 1.288]],
} as const;

export const TEK_LATCH = {
  low: .072, high: .096,
  foot: [[1.188, -.416], [1.214, -.442], [1.327, -.442], [1.345, -.424],
    [1.345, -.276], [1.327, -.258], [1.214, -.258], [1.188, -.284]],
  cap: [[1.198, -.412], [1.218, -.432], [1.323, -.432], [1.335, -.42],
    [1.335, -.28], [1.323, -.268], [1.218, -.268], [1.198, -.288]],
} as const;
