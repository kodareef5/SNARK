"""Write the atlas's pictures from the bake: the dye regions and the base they dye, the normal's steps, the layers.

The six regions follow what the kit painted. Parts are told apart by the bones they hang on (hide, scaled legs and
beak, tail tuft), feathers by how pale they are and, on a wing, by how far they lie from its spar.
"""
import json
from pathlib import Path
import shutil
import struct
import subprocess
import sys

import cv2
import numpy as np
from PIL import Image
from scipy.ndimage import find_objects, gaussian_filter, zoom

from transfer import linear, nearest, srgb

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / 'scan_refit'))
import bake_blocks  # noqa: E402
from bake_blocks import normal_steps  # noqa: E402

BOX = Image.Resampling.BOX
NAME = 'griffin'
LUMA = np.array([.2126, .7152, .0722])
# The most of a texel's colour a dye takes: the rest stays the kit's, so a dyed feather keeps its markings.
DYE = .85
# The stored base's colour is evened among texels this alike in brightness, of CIE L's 100, over this many texels.
EVEN = (6, 4)
# The darkest and the lightest the dyed base's mean brightness may be. A darker base loses its steps in 8 bits.
GREY = (.06, .6)
# How strongly the normal map is denoised before its steps are made.
NORMAL_SMOOTH = 4
# Texels a normal step that misses the gate is evened over, the least first.
SOFTER = (.4, .55, .7, .9, 1.2)
# Texels the packed map's roughness is evened over.
ROUGH_EVEN = 4.
# How much of the bake's shade darkens the base colour.
SHADE = .8
# A wound's three strokes: a hint of where it lies and which way they run, in the kit's frame, and half their length
# in metres. The breast, both haunches, the back behind the seat, the neck's side and each wing's coverts.
WOUNDS = (((0, 3.3, 2.), (1, -.6, 0), .45), ((.9, 2.2, -1.6), (0, -.5, -1), .4), ((-.9, 2.2, -1.6), (0, -.5, -1), .4),
          ((0, 3., -1.2), (1, 0, -.5), .4), ((.9, 4.2, .5), (0, -1, .3), .4),
          ((2.3, 4.3, .6), (1, -.6, 0), .5), ((-2.3, 4.3, .6), (1, .6, 0), .5))
# A stroke's half width and the gap between two of a wound's, in metres. The layer's texels are 3.5 cm on the wings.
STROKE = (.022, .15)
# The kit's bones under each part that is told by its bones.
HIDE = ('Pelvis', 'Loin', 'Haunch.', 'Hind.', 'Tail.01', 'Tail.02', 'Tail.03', 'Tail.04', 'Tail.05', 'Tail.06', 'Tail.07')
TUFT = ('Tail.08', 'Tail.09', 'Tail.10')
SCALED = ('Talon.', 'Fore.Palm', 'Fore.Pastern')
SHANK = ('Fore.Radius',)
HEAD = ('Skull', 'Beak.')
WING = ('Wing.',)
# The beak in the kit's frame: where along its length it may start and is all beak, and the height the brow starts at
# and is all brow. The head's bones hold both the beak and the feathers round it.
BEAK = (1.36, 1.46)
BROW = (5.04, 5.10)
# The eyes: a ball about each, in the kit's frame, read off the bake. Nothing dyes them.
EYES = (np.array([[.109, 5.035, 1.33], [-.298, 5.038, 1.344]]), .07)
# Feathers this far from a wing's spar, in metres, are flight feathers; nearer ones are coverts.
FLIGHT = (.95, 1.2)
# A feather is pale from this linear brightness up, evened over a few texels.
PALE = (.20, .34)
# The beak and the scaled legs are told from the feathers on the same bones by how little blue their yellow has.
YELLOW = (.86, .94)
# Claws are darker than this and take little dye.
CLAW = (.015, .06)


def ramp(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def picture(values):
    return Image.fromarray(np.rint(np.clip(values, 0, 1) * 255).astype('u1'))


def shrunk(values, by):
    """A picture's means over `by` by `by` texels."""
    side = values.shape[0] // by
    return values.reshape(side, by, side, by, *values.shape[2:]).mean((1, 3))


def share(low, prefixes):
    """How much of each point's skin is on bones whose names start so."""
    on = np.array([str(name).startswith(prefixes) for name in low['bones']])
    return (low['weights'] * on[low['joints']]).sum(1)


def spar_distance(points, low):
    """How far each point is from the nearer wing's spar, in the wing's plane at rest: the kit's wings lie in x and y."""
    names = [str(name) for name in low['bones']]
    out = np.full(len(points), np.inf)
    for side_name in 'LR':
        spar = np.array([low['rest'][names.index(f'Wing.{k:02d}.Spar.{side_name}')][:2] for k in range(1, 8)], 'f8')
        for a, b in zip(spar[:-1], spar[1:]):
            along = np.clip(((points[:, :2] - a) @ (b - a)) / ((b - a) @ (b - a)), 0, 1)
            out = np.minimum(out, np.linalg.norm(points[:, :2] - a - along[:, None] * (b - a), axis=1))
    return out


def evened(values, label, sigma=3):
    """A picture averaged over a few texels, each chart apart: a neighbour across a gutter stays out of it."""
    out = np.zeros_like(values)
    reach = int(3 * sigma) + 1
    for k, box in enumerate(find_objects(label + 1)):
        if box is None:
            continue
        window = tuple(slice(max(b.start - reach, 0), b.stop + reach) for b in box)
        own = label[window] == k
        weight = np.maximum(gaussian_filter(own.astype('f4'), sigma), 1e-6)
        for c in range(values.shape[-1]):
            out[window][..., c][own] = (gaussian_filter(np.where(own, values[window][..., c], 0), sigma) / weight)[own]
    return out


def regions(low, baked):
    """Each texel's share in each of the six regions, at the atlas's size, before any dye strength."""
    face, bary, known = baked['face'], baked['bary'], baked['known']
    seen = face >= 0
    corners = low['tri'][face[seen]]

    def field(values):
        out = np.zeros(face.shape + values.shape[1:], 'f4')
        out[seen] = np.einsum('nk...,nk->n...', values[corners], bary[seen])
        return out

    at = field(low['points'].astype('f4'))
    colour = baked['base']
    light = colour @ LUMA
    # A feather's own markings are finer than the regions: colour is read evened over a few texels of its own chart.
    label = np.full(face.shape, -1)
    label[seen] = low['chart'][face[seen]]
    soft = evened(colour, label)
    even = soft @ LUMA
    yellow = ramp(*YELLOW, 1 - soft[..., 2] / np.maximum(soft[..., 0], 1e-4))

    head = field(share(low, HEAD))
    ahead = ramp(*BEAK, at[..., 2]) * (1 - ramp(*BROW, at[..., 1]))
    beak = np.maximum(field(share(low, ('Beak.',))), head * ahead) * yellow
    scaled = field(share(low, SCALED)) + field(share(low, SHANK)) * yellow * (1 - ramp(*PALE, even))
    horn = np.clip(scaled + beak, 0, 1) * (.25 + .75 * ramp(*CLAW, light))
    centres, radius = EYES
    eye = np.min(np.linalg.norm(at[..., None, :] - centres, axis=-1), axis=-1) < radius
    tuft = field(share(low, TUFT))
    hide = field(share(low, HIDE))
    feather = np.clip(1 - np.clip(scaled + beak, 0, 1) - tuft - hide, 0, 1)
    pale = ramp(*PALE, even)
    flight = field(share(low, WING)) * ramp(*FLIGHT, field(spar_distance(low['points'], low).astype('f4')))
    out = np.stack([feather * pale, feather * (1 - pale) * (1 - flight), feather * (1 - pale) * flight,
                    hide, horn, tuft], -1)
    out[eye] = 0
    out /= np.maximum(out.sum(-1, keepdims=True), 1)
    # A chart's rim and the gutter beyond it take the nearest texel's regions, so a mask does not fade at a seam.
    return nearest(out, seen)


def reference_colours():
    """The linear colour of each region's first palette colour, as the species gives it."""
    program = """
      import { GRIFFIN_REGIONS } from './content/creatures/griffin.ts';
      import { defaultPalette } from './shared/pack/palette.ts';
      const palette = defaultPalette();
      console.log(JSON.stringify(GRIFFIN_REGIONS.map(r => [...palette.slice(r.colors[0][0] * 4, r.colors[0][0] * 4 + 3)])));
    """
    said = subprocess.check_output(['bun', '-e', program], cwd=HERE.parents[5], text=True)
    return linear(np.array(json.loads(said), 'f8') / 255)


def as_stored(masks):
    """Masks as the pack stores them and a card reads them back: at half size, in 8 bits, filtered between texels."""
    small = np.rint(np.clip(shrunk(masks, 2), 0, 1) * 255) / 255
    return small, zoom(small, (2, 2, 1), order=1, grid_mode=True, mode='nearest')


def dyed(colour, share_of, reference):
    """The stored masks, the base that gives the kit's colours back under the reference dyes, and what those dyes cast.

    The game shows base * (1 - sum of masks + sum of mask * dye / grey), where grey is the base's mean brightness under
    the masks. A texel takes as much dye as leaves its base under white, so a pale patch in a dark region keeps its own
    colour and takes less. The base is worked out against the masks as they are read back, at half its size: where a
    mask changes within a texel of its own, the base still answers what the card shows.
    """
    def dyed_with(grey):
        cast = (share_of @ reference) / grey
        # The strength at which the darkest channel of the dye still leaves the base under white.
        room = np.where(cast < 1, (1 - colour / .97) / np.maximum(1 - cast, 1e-6), np.inf).min(-1)
        small, masks = as_stored(share_of * np.clip(np.minimum(DYE, room), 0, 1)[..., None])
        dye = 1 - masks.sum(-1, keepdims=True) + (masks @ reference) / grey
        base = np.clip(colour / dye, 0, 1)
        small_base, small_masks = shrunk(base @ LUMA, len(base) // 256), shrunk(masks.sum(-1), len(base) // 256)
        return small, masks, base, (small_base * small_masks).sum() / small_masks.sum()

    # The pack reads grey off the base it is given, so the grey the base is made for must be the grey it then has.
    low, high = GREY
    if dyed_with(low)[3] < low:
        raise ValueError('The regions\' first colours are too bright for the kit\'s: the base they leave has no grey of its own')
    for _ in range(14):
        grey = (low + high) / 2
        small, masks, base, measured = dyed_with(grey)
        if measured > grey:
            low = grey
        else:
            high = grey
    print(f'paint: the dyed base has a mean brightness of {grey:.4f} under its masks', flush=True)
    return small, base, 1 - masks.sum(-1, keepdims=True) + (masks @ reference) / grey


def one_line(stored):
    """The stored base with its colour evened among neighbours of like brightness, and its brightness as it was.

    A block of the player's holds one line of colour from dark to light. A crevice and the feather over it lie along
    such a line and are not mixed; the scan's colour grain strays from it and is evened out.
    """
    lab = cv2.cvtColor(stored.astype('f4') / 255, cv2.COLOR_RGB2LAB)
    # The filter weighs neighbours by all three planes, so the colour planes are made slight and brightness decides.
    slight = np.array([1, .05, .05], 'f4')
    lab[..., 1:] = (cv2.bilateralFilter(lab * slight, -1, EVEN[0], EVEN[1]) / slight)[..., 1:]
    return np.rint(np.clip(cv2.cvtColor(lab, cv2.COLOR_LAB2RGB), 0, 1) * 255).astype('u1')


def packed_map(packed):
    """The packed map as stored: no shade, the roughness where it changes broadly, no metal.

    The scan's roughness is one value but for the beak, the claws and the eyes, and its metal is noise about nothing.
    The bake's shade is fine and deep, and no block holds it beside the roughness at the small steps: it goes into
    the base colour instead (shaded), where it lies along the base's own light and dark.
    """
    return np.dstack([np.ones(packed.shape[:2], packed.dtype), gaussian_filter(packed[..., 1], ROUGH_EVEN),
                      np.zeros(packed.shape[:2], packed.dtype)])


def shaded(colour, packed):
    """The base colour darkened by SHADE of the bake's shade: the gaps the envelope filled stay dark in any light."""
    return colour * (1 - SHADE * (1 - packed[..., :1]))


def layers(low, baked, side=512):
    """The hurt and decay layers: talon rakes where they show in any pose, and a mottled rot."""
    by = len(baked['face']) // side
    face = baked['face'][by // 2::by, by // 2::by]
    bary = baked['bary'][by // 2::by, by // 2::by]
    seen = face >= 0
    corners = low['points'][low['tri']]
    at = np.zeros((side, side, 3), 'f4')
    at[seen] = np.einsum('nkc,nk->nc', corners[face[seen]], bary[seen])
    x, y, z = at[..., 0], at[..., 1], at[..., 2]
    # Brightness as the eye has it, so the rot keeps the skin's light and dark.
    light = srgb(shrunk(baked['base'] @ LUMA, by))
    rake = np.zeros((side, side))
    width, gap = STROKE
    for hint, run, length in WOUNDS:
        # The wound lies on the skin nearest its hint, and its strokes run along the skin there.
        far = np.where(seen, np.linalg.norm(at - np.array(hint, 'f4'), axis=-1), np.inf)
        centre = np.unravel_index(np.argmin(far), far.shape)
        a, b, c = corners[face[centre]]
        out = np.cross(b - a, c - a)
        out /= np.linalg.norm(out)
        along = np.array(run, 'f8') - np.dot(run, out) * out
        along /= np.linalg.norm(along)
        offset = at - at[centre]
        u, v, depth = offset @ along / length, offset @ np.cross(out, along), np.abs(offset @ out)
        for lane in (-gap, 0, gap):
            stroke = np.exp(-np.minimum(60, ((v - lane - .03 * np.sin(5 * u)) / width) ** 2 + u ** 4))
            rake = np.maximum(rake, stroke * (depth < .3))
    hurt = np.dstack([.36 + .2 * light, .05 + .1 * light, .04 + .07 * light, .95 * rake])
    mottle = np.sin(31 * z + 17 * y) * np.cos(23 * x + 19 * y)
    decay = np.dstack([.16 + .34 * light, .17 + .26 * light, .11 + .16 * light, .30 + .24 * mottle + .16 * light])
    hurt[~seen, 3] = 0
    # The decay picture is passed over wherever the hurt one shows at all, as stored.
    decay[~seen | (np.rint(hurt[..., 3] * 255) > 0), 3] = 0
    return picture(hurt), picture(decay)


def gate_planes(rgb, quality):
    """A normal step's two planes as the build's own AVIF writer gives them back (tools/pack/pictures.py).

    The steps are conditioned until that writer's picture passes the gate, so it must be the build's Python and
    Pillow that write the trial, whichever Python runs this bake.
    """
    side = len(rgb)
    root = HERE.parents[5]
    local = root / 'tools/mapdata/.venv/bin/python'
    texels = np.dstack([rgb[..., :2], np.zeros((side, side, 2), 'u1')]).tobytes()
    said = subprocess.run([str(local) if local.exists() else 'python3', str(root / 'tools/pack/pictures.py'), 'write',
                           'normal', str(side), str(quality), 'opaque'], input=texels, capture_output=True, check=True).stdout
    image, alpha = struct.unpack_from('<II', said)
    return np.frombuffer(said, 'u1', side * side * 4, 8 + image + alpha).reshape(side, side, 4)[..., :2].astype('f4')


def write_normal(vectors, out, scratch):
    """The normal map and its steps, each conditioned for the player's BC5 and the picture gate (scan_refit)."""
    bake_blocks.picture_xy = gate_planes
    # The scan's grain is finer than a feather's barbs and costs the steps their place at the gate.
    grain = np.asarray(picture(vectors * .5 + .5))
    xy = cv2.fastNlMeansDenoisingColored(grain, None, NORMAL_SMOOTH, NORMAL_SMOOTH, 5, 15)[..., :2] / 127.5 - 1
    vectors = np.dstack([xy, np.sqrt(np.maximum(.0025, 1 - (xy ** 2).sum(-1)))])
    vectors /= np.linalg.norm(vectors, axis=-1, keepdims=True)
    image = picture(vectors * .5 + .5)
    image.save(out / f'{NAME}_normal.png')
    work = scratch / 'normal-steps'
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True)
    image.save(work / 'body_normal.png')
    normal_steps(work)
    soften_misses(work / 'normal', len(vectors))
    shutil.rmtree(out / 'normal', ignore_errors=True)
    shutil.copytree(work / 'normal', out / 'normal')


def passes(step):
    """Whether the build's cook stores this normal step as a picture (tex/gate.ts)."""
    said = subprocess.run(['bun', str(HERE / 'gate.ts'), 'normal', str(step)], capture_output=True, text=True, check=True,
                          cwd=HERE.parents[5]).stdout
    return ' pass ' in said


def soften_misses(folder, top):
    """A step the conditioning left short of the gate is evened a little more, until the build's own cook passes it.

    The small steps hold many feathers to a block, which the player's block encoder cannot follow to 1.5 degrees.
    """
    side = 256
    while side <= top:
        step = folder / f'{side}.png'
        if not passes(step):
            xy = np.asarray(Image.open(step).convert('RGB'), 'f4')[..., :2] / 127.5 - 1
            for even in SOFTER:
                soft = np.dstack([gaussian_filter(xy[..., c], even) for c in range(2)])
                soft = np.dstack([soft, np.sqrt(np.maximum(.0025, 1 - (soft ** 2).sum(-1)))])
                soft /= np.linalg.norm(soft, axis=-1, keepdims=True)
                picture(soft * .5 + .5).save(step)
                if passes(step):
                    print(f'paint: the {side} normal step is evened over {even} of a texel to pass the gate', flush=True)
                    break
            else:
                print(f'paint: the {side} normal step misses the gate', flush=True)
        side *= 2


def paint(low, baked, out, scratch, normal=True):
    out.mkdir(exist_ok=True)
    share_of = regions(low, baked)
    known = baked['known']
    for k, name in enumerate(['pale plumage', 'rust plumage', 'flight feathers', 'hide', 'beak and talons', 'tail tuft']):
        weight = share_of[..., k] * known
        mean = srgb((baked['base'] * weight[..., None]).sum((0, 1)) / max(weight.sum(), 1e-9))
        print(f'paint: {name} covers {weight.sum() / known.sum():.1%} of the skin, mean colour '
              f'#{"".join(f"{round(c * 255):02x}" for c in mean)}', flush=True)
    # The bake's base colour runs on into its gutters, and so do the base and the masks made from it here.
    colour = shaded(baked['base'].astype('f8'), baked['packed'])
    masks, base, dye = dyed(colour, share_of.astype('f8'), reference_colours())
    stored = one_line(np.asarray(picture(srgb(base))))
    Image.fromarray(stored).save(out / f'{NAME}_base.png')
    error = np.abs(srgb(linear(stored / 255) * dye) - srgb(colour))[known]
    print(f'paint: under its reference dyes the stored base is {error.mean() * 255:.2f} of 255 from the kit\'s colour, a '
          f'channel, and {np.percentile(error, 99.9) * 255:.1f} at its worst thousandth', flush=True)
    picture(masks[..., :3]).save(out / f'{NAME}_mask.png')
    picture(masks[..., 3:]).save(out / f'{NAME}_mask2.png')
    picture(shrunk(packed_map(baked['packed']), 2)).save(out / f'{NAME}_packed.png')
    hurt, decay = layers(low, baked)
    hurt.save(out / f'{NAME}_hurt.png')
    decay.save(out / f'{NAME}_decay.png')
    if normal:
        write_normal(baked['normal'], out, scratch)
