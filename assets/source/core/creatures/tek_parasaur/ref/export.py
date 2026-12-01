"""Build a standalone animated GLB with the native default paint and optical emission."""
from io import BytesIO
import json
from pathlib import Path
import struct
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image

ASSET = Path(__file__).resolve().parents[1]
ROOT = ASSET.parents[4]


def linear(srgb):
    return np.where(srgb <= .04045, srgb / 12.92, ((srgb + .055) / 1.055) ** 2.4)


def baked_base(name, meta):
    folder = ASSET / 'tex'
    base = np.array(Image.open(folder / f'{name}_base.png').convert('RGB')) / 255
    masks = []
    for suffix in ('mask', 'mask2'):
        data = Image.open(folder / f'{name}_{suffix}.png').convert('RGB')
        masks.append(np.array(data.resize((base.shape[1], base.shape[0]), Image.Resampling.BILINEAR)) / 255)
    paint = np.concatenate(masks, axis=2)
    surface = meta['materials']['tek_' + name]
    colors = np.ones((6, 3))
    for i, region in enumerate(meta['regions']):
        colors[i] = linear(np.array(region['rgb']) / 255) / surface['grey']
    value = np.clip(linear(base) * np.array(surface['tint']) * (1 + paint @ (colors - 1)), 0, 1)
    srgb = np.where(value <= .0031308, 12.92 * value, 1.055 * value ** (1 / 2.4) - .055)
    stream = BytesIO()
    Image.fromarray(np.rint(255 * srgb).astype('uint8')).save(stream, format='PNG', optimize=True)
    return stream.getvalue()


def export(meta, output):
    with tempfile.TemporaryDirectory() as directory:
        tmp = Path(directory)
        hero = tmp / 'hero.py'
        hero.write_text("import bpy, re\nfor obj in list(bpy.data.objects):\n    if obj.name == 'parasaur_model' or re.search(r'_LOD[0-9]+$', obj.name):\n        bpy.data.objects.remove(obj, do_unlink=True)\n")
        job = {'folder': str(ASSET), 'scripts': ['rig.py', '../parasaur/model.py', '../parasaur/clips.py', 'model.py', str(hero)], 'out': str(tmp/'body.glb')}
        (tmp/'job.json').write_text(json.dumps(job))
        subprocess.run(['blender', '-b', '-t', '1', '--factory-startup', '--python-exit-code', '1',
                        '-P', str(ROOT/'tools/blender/build.py'), '--', str(tmp/'job.json')], check=True)
        raw = (tmp/'body.glb').read_bytes()
    n = struct.unpack_from('<I', raw, 12)[0]
    gltf = json.loads(raw[20:20+n])
    data = bytearray(raw[28+n:28+n+gltf['buffers'][0]['byteLength']])
    gltf['images'], gltf['textures'] = [], []
    gltf['asset']['copyright'] = (ASSET/'CREDIT.txt').read_text().strip()

    def texture(name, blob):
        data.extend(b'\0' * (-len(data) % 4))
        gltf['images'].append({'bufferView': len(gltf['bufferViews']), 'mimeType': 'image/png', 'name': name})
        gltf['textures'].append({'source': len(gltf['images']) - 1})
        gltf['bufferViews'].append({'buffer': 0, 'byteOffset': len(data), 'byteLength': len(blob)})
        data.extend(blob)
        return {'index': len(gltf['textures']) - 1}

    for material in gltf['materials']:
        name = material['name'].removeprefix('tek_')
        base = texture(name + '_default', baked_base(name, meta))
        mro = texture(name + '_mro', (ASSET/'tex'/f'{name}_mro.png').read_bytes())
        material['pbrMetallicRoughness'] = {'baseColorTexture': base, 'metallicRoughnessTexture': mro}
        material['occlusionTexture'] = mro
        if name == 'shell':
            material['normalTexture'] = texture('shell_normal', (ASSET/'tex/shell_normal.png').read_bytes())
        elif name == 'lens':
            material['emissiveFactor'] = [1, 1, 1]
            material['emissiveTexture'] = base
            extension = 'KHR_materials_emissive_strength'
            material.setdefault('extensions', {})[extension] = {'emissiveStrength': meta['materials']['tek_lens']['emissive']}
            if extension not in gltf.setdefault('extensionsUsed', []):
                gltf['extensionsUsed'].append(extension)
    if {a['name'] for a in gltf['animations']} != set(meta['clips']) or len(gltf['skins'][0]['joints']) != meta['joints']:
        raise ValueError('The export does not match the native motion library')
    gltf['buffers'][0]['byteLength'] = len(data)
    data.extend(b'\0' * (-len(data) % 4))
    doc = json.dumps(gltf, separators=(',', ':')).encode()
    doc += b' ' * (-len(doc) % 4)
    output.write_bytes(struct.pack('<4sIII4s', b'glTF', 2, 28+len(doc)+len(data), len(doc), b'JSON')
                       + doc + struct.pack('<I4s', len(data), b'BIN\0') + data)


if __name__ == '__main__':
    export(json.loads(Path(sys.argv[1]).read_text()), Path(sys.argv[2]))
