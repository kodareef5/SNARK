# Saves the kit's three pictures as PNGs in kit/, at 2048 pixels, for the first griffin: its mesh keeps the kit's own
# texture layout until the skin lane's atlas replaces them. The colour and normal maps are the kit's, shrunk. The packed
# map takes the kit's roughness (green) and metal (blue); the kit bakes no occlusion, so red is white.
#   blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P assets/source/core/creatures/griffin/ref/kit_maps.py

import hashlib
import json
import os
import struct

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
FOLDER = os.path.dirname(HERE)
SOURCE = os.path.join(FOLDER, "source.glb")
SHA256 = "943bfe5336804084f42de48c8fa78569163e17609fe050632eb0fd2e8bb5b2d8"
SIDE = 2048

with open(SOURCE, "rb") as f:
    data = f.read()
if hashlib.sha256(data).hexdigest() != SHA256:
    raise SystemExit(f"kit_maps: {SOURCE} is not the kit's file")
doc = json.loads(data[20:20 + struct.unpack_from("<I", data, 12)[0]])
material = doc["materials"][0]


def picture(texture):
    """The name the importer gives the image a texture reads."""
    return doc["images"][doc["textures"][texture["index"]]["source"]]["name"]


roles = {
    "base": picture(material["pbrMetallicRoughness"]["baseColorTexture"]),
    "normal": picture(material["normalTexture"]),
    "packed": picture(material["pbrMetallicRoughness"]["metallicRoughnessTexture"]),
}

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SOURCE)
os.makedirs(os.path.join(FOLDER, "kit"), exist_ok=True)
found = {image.name.rsplit(".", 1)[0]: image for image in bpy.data.images}
for role, name in roles.items():
    image = found[name]
    # Read as plain numbers, so nothing changes a value on the way.
    image.colorspace_settings.name = "Non-Color"
    image.scale(SIDE, SIDE)
    pixels = np.empty(SIDE * SIDE * 4, dtype=np.float32)
    image.pixels.foreach_get(pixels)
    pixels = pixels.reshape(-1, 4)
    print(f"kit_maps: {role} from {name}: channel means {pixels.mean(0).round(3).tolist()}, least {pixels.min(0).round(3).tolist()}, most {pixels.max(0).round(3).tolist()}")
    if role == "packed":
        pixels[:, 0] = 1.0
    pixels[:, 3] = 1.0
    copy = bpy.data.images.new(role, SIDE, SIDE, alpha=False)
    copy.colorspace_settings.name = "Non-Color"
    copy.pixels.foreach_set(pixels.ravel())
    out = os.path.join(FOLDER, "kit", f"{role}.png")
    copy.filepath_raw = out
    copy.file_format = "PNG"
    copy.save()
    print(f"kit_maps: wrote {out}")
print("kit_maps: done")
