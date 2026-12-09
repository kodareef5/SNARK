"""Names and small helpers the griffin's scripts share. Importing it does nothing to the scene."""

import json
import os
import subprocess

import bpy

RIG, BODY, MATERIAL = "griffin", "griffin_body", "griffin"


def size():
    """The griffin's share of its kit's size: GRIFFIN_SIZE in content/creatures/griffin.ts, the one place it is written."""
    content = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../../../../content/creatures/griffin.ts"))
    query = f"import {{ GRIFFIN_SIZE }} from {json.dumps(content)}; console.log(GRIFFIN_SIZE)"
    return float(subprocess.check_output(["bun", "-e", query], text=True))


# The kit stands 2.72 m at the chest joint. Every script works at this share of it (ref/DESIGN.md).
SCALE = size()
# Each leg: the bone it stands on, and the three above it that reach.
LEGS = {
    "fore_palm_l": ("fore_scapula_l", "fore_radius_l", "fore_pastern_l"),
    "fore_palm_r": ("fore_scapula_r", "fore_radius_r", "fore_pastern_r"),
    "hind_paw_l": ("hind_thigh_l", "hind_tibia_l", "hind_hock_l"),
    "hind_paw_r": ("hind_thigh_r", "hind_tibia_r", "hind_hock_r"),
}
LEG_BONES = [b for foot, chain in LEGS.items() for b in (*chain, foot)]
TAIL = [f"tail_{i}" for i in range(1, 11)]
NECK = ["neck_1", "neck_2", "neck_3"]


def fcurves(action):
    """Every F-curve of an action, through its layers and slots."""
    for layer in action.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                yield from bag.fcurves


def play(rig, action, frame=None):
    """Puts an action on the rig, and the scene on one of its frames."""
    rig.animation_data.action = action
    rig.animation_data.action_slot = action.slots[0]
    if frame is not None:
        bpy.context.scene.frame_set(int(frame // 1), subframe=frame % 1)


def smooth(u):
    u = min(1.0, max(0.0, u))
    return u * u * (3 - 2 * u)
