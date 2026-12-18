"""Shuts the sculpt's gaping beak, so the bound body rests with it closed and the jaw opens on a rigid hinge.

The sculpt's lower cutting edge is a straight line 49° below forward, seen from the jaw joint, and the upper one runs
15° below it to the hook. Turning the lower jaw up about the joint lays one edge on the other. The sculpt's lower jaw
is also longer than the upper beak, so its front is drawn in to end under the hook. The mouth between the edges
closes by the share of the turn its angle gives it, and that share is the jaw's skin weight.
"""

import numpy as np

# The jaw joint, in the scripts' frame (y back, z up): behind and above the corner of the mouth.
JOINT = (-1.18, 1.28)
LOWER, UPPER = -49., -14.5  # the cutting edges, degrees above forward from the joint
SHUT = UPPER - LOWER - 1.  # leaves a hairline between the edges
# The lower jaw's front is drawn in past this distance from the joint, to this share of its length.
FROM, KEEP = .22, .55


def ramp(x, a, b):
    """0 at a, 1 at b, smooth between."""
    s = np.clip((x - a) / (b - a), 0, 1)
    return s * s * (3 - 2 * s)


def share(points):
    """How much of the jaw's turn each point takes: 1 on the lower jaw, 0 on the upper beak and the skull."""
    forward, up = -(points[:, 1] - JOINT[0]), points[:, 2] - JOINT[1]
    r, angle = np.hypot(forward, up), np.degrees(np.arctan2(up, forward))
    t = 1 - ramp(angle, LOWER + 5, UPPER - 4)
    t *= ramp(angle, -100, -74)  # the throat under the jaw stays with the neck
    t *= ramp(r, .02, .08)
    t[(r > .44) & (angle > -38)] = 0  # the hook
    t[(points[:, 1] > JOINT[0] + .02) | (np.abs(points[:, 0]) > .35)] = 0
    return t


def close(points):
    """The points with the beak shut, and each point's share of the jaw."""
    t = share(points)
    forward, up = -(points[:, 1] - JOINT[0]), points[:, 2] - JOINT[1]
    r, angle = np.hypot(forward, up), np.arctan2(up, forward)
    angle = angle + np.radians(SHUT) * t
    r = r - t * np.maximum(r - FROM, 0) * (1 - KEEP)
    shut = points.copy()
    shut[:, 1] = JOINT[0] - r * np.cos(angle)
    shut[:, 2] = JOINT[1] + r * np.sin(angle)
    return t, shut
