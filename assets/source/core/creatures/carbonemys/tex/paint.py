"""Bake the rig's native paint, six dye masks and injury layers on its close UVs."""
import io
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt

HERE = Path(__file__).resolve().parent
BOX = Image.Resampling.BOX
BILINEAR = Image.Resampling.BILINEAR


class Source:
    def __init__(self, path):
        raw = path.read_bytes()
        end = 20 + int.from_bytes(raw[12:16], 'little')
        self.doc = json.loads(raw[20:end])
        self.binary = memoryview(raw)[end + 8:]

    def accessor(self, i):
        a = self.doc['accessors'][i]
        view = self.doc['bufferViews'][a['bufferView']]
        dtype = np.dtype({5121:'u1', 5123:'<u2', 5125:'<u4', 5126:'<f4'}[a['componentType']])
        width = {'SCALAR':1, 'VEC2':2, 'VEC3':3, 'VEC4':4}[a['type']]
        return np.ndarray((a['count'], width), dtype, self.binary,
                          view.get('byteOffset', 0) + a.get('byteOffset', 0),
                          (view.get('byteStride', width * dtype.itemsize), dtype.itemsize))

    def image(self, reference):
        texture = self.doc['textures'][reference['index']]
        picture = self.doc['images'][texture['source']]
        view = self.doc['bufferViews'][picture['bufferView']]
        start = view.get('byteOffset', 0)
        return Image.open(io.BytesIO(self.binary[start:start + view['byteLength']])).convert('RGB')


def chart(source, primitive, size):
    attr = primitive['attributes']
    joints = np.array([source.doc['nodes'][i]['name'] for i in source.doc['skins'][0]['joints']])
    influencing = joints[source.accessor(attr['JOINTS_0'])]
    weights = source.accessor(attr['WEIGHTS_0']).astype(np.float32)
    weights /= weights.sum(axis=1, keepdims=True)
    shell = (weights * (influencing == 'Shell')).sum(axis=1)
    toes = (weights * np.char.endswith(influencing, '.Toes')).sum(axis=1)
    points = source.accessor(attr['POSITION'])
    fields = np.column_stack([points, shell, toes])
    triangles = source.accessor(primitive['indices']).reshape(-1, 3)
    uvs = source.accessor(attr['TEXCOORD_0'])[triangles] * size
    atlas = np.zeros((size, size, fields.shape[1]), np.float32)
    covered = np.zeros((size, size), bool)
    for tri, uv in zip(triangles, uvs):
        x0, y0 = np.maximum(np.floor(uv.min(0)).astype(int), 0)
        x1, y1 = np.minimum(np.ceil(uv.max(0)).astype(int), size)
        a, b, c = uv
        ab, ac = b-a, c-a
        det = ab[0]*ac[1] - ab[1]*ac[0]
        if abs(det) < 1e-8 or x0 >= x1 or y0 >= y1:
            continue
        y, x = np.ogrid[y0:y1, x0:x1]
        x, y = x + .5 - a[0], y + .5 - a[1]
        s = (ac[1]*x-ac[0]*y)/det
        t = (ab[0]*y-ab[1]*x)/det
        inside = (s >= 0) & (t >= 0) & (s+t <= 1)
        A, B, C = fields[tri]
        atlas[y0:y1, x0:x1][inside] = A + (B-A)*s[inside, None] + (C-A)*t[inside, None]
        covered[y0:y1, x0:x1] |= inside
    nearest = distance_transform_edt(~covered, return_distances=False, return_indices=True)
    return atlas[tuple(nearest)]


def ramp(lo, hi, value):
    t = np.clip((value-lo)/(hi-lo), 0, 1)
    return t*t*(3-2*t)


def linear(srgb):
    return np.where(srgb <= .04045, srgb/12.92, ((srgb+.055)/1.055)**2.4)


def srgb(value):
    value = np.clip(value, 0, 1)
    return np.where(value <= .0031308, value*12.92, 1.055*value**(1/2.4)-.055)


def to_image(value):
    return Image.fromarray(np.rint(np.clip(value, 0, 1)*255).astype('uint8'))


def anatomy(fields, pigment):
    x, y, z, shell, toes = fields.transpose(2, 0, 1)
    light = np.asarray(pigment.convert('L'), dtype=np.float32) / 255
    radius = np.hypot(x/.282, (z+.068)/.352)
    plastron = 1-ramp(.17, .22, y)
    rim = ramp(.78, .98, radius) * (1-ramp(.33, .44, y))
    ridges = ramp(.26, .65, light)
    markings = ramp(.19, .44, light)
    body = 1-shell
    eye = np.exp(-((z-.488)/.016)**2 - ((y-.440)/.012)**2)
    beak = ramp(.508, .535, z)
    ivory = np.maximum(np.maximum(eye, beak), toes*ramp(.24, .48, light))
    body *= 1-ivory
    back = shell*(1-plastron)*(1-rim)
    zone = np.stack([body*(1-markings), body*markings, back*(1-ridges), back*ridges,
                     shell*(1-plastron)*rim, shell*plastron], axis=2)
    return np.floor(255 * .70 * zone).astype('uint8')


def reference_colours():
    program = """
        import { CARBONEMYS } from './content/creatures/carbonemys.ts';
        import { defaultPalette } from './shared/pack/palette.ts';
        const palette = defaultPalette();
        console.log(JSON.stringify(CARBONEMYS.find(d => d.type === 'species').regions.map(r => {
          const start = r.colors[0][0] * 4;
          return [...palette.slice(start, start + 3)];
        })));
    """
    value = subprocess.check_output(['bun', '-e', program], cwd=HERE.parents[5], text=True)
    return linear(np.array(json.loads(value), dtype=np.float32)/255)


def reference_base(original, masks, reference):
    # Invert the game's dye equation under the species' reference genome.
    width = original.width
    parts = [Image.fromarray(mask) for mask in masks.transpose(2, 0, 1)]

    def weights(size):
        return np.stack([np.asarray(ch.resize((size, size), BILINEAR), dtype=np.float32)/255
                         for ch in parts], axis=2)

    def shade(rgb, w, grey):
        applied = 1 - w.sum(2, keepdims=True) + np.einsum('hwk,kc->hwc', w, reference)/grey
        return np.clip(rgb/applied, 0, 1)

    # The pack measures mean linear luminance under the masks at a 256-pixel mip.
    w = weights(256)
    share = w.sum(2)
    rgb = linear(np.asarray(original, dtype=np.float32)/255)
    small = np.stack([np.asarray(Image.fromarray(ch).resize((256,256), BOX))
                      for ch in rgb.transpose(2,0,1)], axis=2)
    lo, hi = .001, 1.
    for _ in range(20):
        grey = (lo+hi)*.5
        corrected = shade(small, w, grey)
        luminance = np.einsum('hwc,c->hw', corrected, [.2126,.7152,.0722])
        measured = (luminance*share).sum()/share.sum()
        if measured > grey:
            lo = grey
        else:
            hi = grey
    corrected = shade(rgb, weights(width), (lo+hi)*.5)
    return to_image(srgb(corrected))


def layers(fields, pigment):
    x, y, z, shell, _ = fields.transpose(2,0,1)
    light = np.asarray(pigment.convert('L'), dtype=np.float32)/255
    scratch = np.zeros_like(x)
    for cz, cy, extent in [(-.15,.30,.10), (.125,.26,.065), (.34,.34,.045)]:
        u = (z-cz)/extent
        for offset in (0, .011):
            distance = (y-cy-offset-.14*(z-cz)-.005*np.sin(2*u))/.005
            stroke = np.exp(-np.minimum(60, distance**2 + u**4))
            scratch = np.maximum(scratch, stroke)
    scratch *= ramp(.035,.085,abs(x))
    fresh = np.stack([.39+.19*shell+.12*light,.075+.23*shell+.12*light,
                      .045+.12*shell+.09*light,.95*scratch], axis=2)
    mottle = np.sin(65*z+24*y)*np.cos(39*x+37*y)
    rot = np.stack([.18+.39*light,.18+.25*light,.11+.20*light,.30+.24*mottle+.16*light], axis=2)
    resolution = min(256, pigment.width)
    fresh, rot = [np.array(to_image(a).resize((resolution,resolution), BOX)) for a in (fresh,rot)]
    rot[fresh[:,:,3] > 0, 3] = 0
    return Image.fromarray(fresh), Image.fromarray(rot)


def build(path, name, reference):
    source = Source(path)
    body, lining, closure, tongue = source.doc['materials']
    pbr = body['pbrMetallicRoughness']
    pigment = source.image(pbr['baseColorTexture'])
    size = pigment.width // 2
    small = pigment.resize((size,size), BOX)
    fields = chart(source, source.doc['meshes'][0]['primitives'][0], size)
    masks = anatomy(fields, small)
    # glTF's unbound occlusion defaults to white. Its baked roughness sits in green.
    packed = np.array(source.image(pbr['metallicRoughnessTexture']).resize((size,size), BOX))
    packed[:,:,0] = 255
    normal = source.image(body['normalTexture'])
    hurt, decay = layers(fields, small)
    output = {
        f'{name}_base': reference_base(pigment, masks, reference),
        f'{name}_normal': normal,
        f'{name}_packed': Image.fromarray(packed),
        f'{name}_mask': Image.fromarray(masks[:,:,:3]),
        f'{name}_mask2': Image.fromarray(masks[:,:,3:]),
        f'{name}_hurt': hurt,
        f'{name}_decay': decay,
    }
    if name == 'razorback':
        output.update(mouth_and_closure(source, lining, closure, tongue, reference))
    for key, image in output.items():
        target = HERE / f'{key}.png'
        temp = target.with_suffix('.tmp.png')
        image.save(temp)
        temp.replace(target)
    print(name, 'dye coverage:', np.round(masks.mean(axis=(0,1))/255, 3).tolist())


def mouth_and_closure(source, lining, closure, tongue, reference):
    output = {}
    cp = closure['pbrMetallicRoughness']
    closure_image = source.image(cp['baseColorTexture']).resize((512,512), Image.Resampling.LANCZOS)
    closure_masks = np.zeros((512,512,6), np.uint8)
    closure_masks[:,:,5] = 46
    output['closure_base'] = reference_base(closure_image, closure_masks, reference)
    output['closure_packed'] = Image.new('RGB', (64,64), (255,round(cp['roughnessFactor']*255),0))
    output['closure_mask'] = Image.fromarray(closure_masks[:,:,:3]).resize((64,64), BOX)
    output['closure_mask2'] = Image.fromarray(closure_masks[:,:,3:]).resize((64,64), BOX)
    mouth, rough = Image.new('RGB',(64,64)), Image.new('RGB',(64,64))
    for i, material in enumerate((lining,tongue)):
        mp = material['pbrMetallicRoughness']
        colour = tuple(np.rint(srgb(np.array(mp['baseColorFactor'][:3]))*255).astype(int))
        box = (32*i,0,32*(i+1),64)
        mouth.paste(colour, box)
        rough.paste((255,round(mp['roughnessFactor']*255),0), box)
    output.update(mouth_base=mouth, mouth_packed=rough)
    return output


if __name__ == '__main__':
    reference = reference_colours()
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parent / 'source.glb'
    build(source, 'razorback', reference)
    for donor in ('03','06','09'):
        build(HERE.parent / 'lods' / f'{donor}.glb', f'razorback_{donor}', reference)
