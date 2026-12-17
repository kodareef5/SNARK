"""Write the mesh handoff from the geometry, UV, bake and streaming measurements."""

import json
import numpy as np
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[4] / 'var/pitbull'


def read(name):
    return json.loads((OUT / name).read_text())


def write():
    geo = read('geometry.json')
    uv = read('uv.json')
    bake = read('bake-metrics.json')
    texture = read('texture-metrics.json')
    layer = read('round2/layer-metrics.json')
    fit = read('fit-metrics.json')['after']
    colour = read('colour-metrics.json')
    before, after = texture['before'], texture['after']
    face_sizes = geo['native_face_sizes']
    progress = 2048 in texture['avifSteps']['normal']
    with np.load(OUT / 'atlas.npz') as atlas:
        coat = atlas['pos'][np.unique(atlas['tri'][atlas['role']=='coat'])]
        soles = [1000 * coat[((coat[:,1]<0)==fore) & ((coat[:,0]>.025)==left),2].min()
                 for fore in (True,False) for left in (True,False)]
    maps = []
    sizes = {**bake['bytes'], **layer['pngBytes']}
    for kind, size, use in [('base',2048,'sRGB coat and fittings'),('normal',2048,'Tangent-space relief'),
                            ('packed',1024,'Occlusion, roughness, metalness'),('mask',1024,'Four dye region IDs'),
                            ('hurt',layer['sourceSide'],'sRGB wounds, alpha sets reveal step'),
                            ('decay',layer['sourceSide'],'sRGB corpse coat, alpha sets reveal step')]:
        filename = f'pitbull_{kind}.png'
        link = f'[{filename}](../../assets/source/core/creatures/pitbull/tex/{filename})'
        maps.append(f'| {link} | {size}² | {sizes[kind]:,} | {use} |')
    rows = '\n'.join(maps)
    visible = layer['halfVisible']
    stage_rows = '\n'.join(f"| {n+1} | {visible[n]:,} | {visible[n+3]:,} |" for n in range(3))
    fit_rows = []
    for part, label in [('collar', 'Collar'), ('girth', 'Pack strap'), ('ring', 'Chest ring')]:
        entry = fit[part]
        gap = entry['all_mm']
        fit_rows.append(f"| {label} | {gap['min']:.2f} | {gap['median']:.2f} | "
                        f"{entry['inner_mm']['median']:.2f} | {entry['outer_mm']['median']:.2f} | {gap['max']:.2f} |")
    fit_table = '\n'.join(fit_rows)
    comparison = (' [Before and after](round1/fit-review.png)' if (OUT / 'round1/fit-review.png').exists() else '')
    def rgb(values):
        return ', '.join(f'{v:.1f}' for v in values)

    text = f"""# Pit bull v2 mesh handoff

The rig lane can open [body.blend](body.blend) for welded quads, one atlas and native groups.
The archive body is [body.glb](../../assets/source/core/creatures/pitbull/body.glb).
Keep its adjacent `tex/` folder. [load_body.py](../../assets/source/core/creatures/pitbull/load_body.py)
restores the eight groups on GLB import. Blender forward is −Y, up is +Z and lengths are metres.

## Collar and pack strap

The collar follows the tilted cross-section at the base of the neck. Its front ring rests on the
chest. The collar reaches {fit['collar']['z_mm']['max']:.0f} mm above the floor at the back and
{fit['collar']['z_mm']['min']:.0f} mm at the throat. The pack strap forms a closed band under the ribs.{comparison}

| Clearance from skin (mm) | Minimum | Median | Inner face median | Outer face median | Maximum |
| --- | ---: | ---: | ---: | ---: | ---: |
{fit_table}

Distances are from the final welded skin to samples across both faces and edges of each fitting.
The collar's conservative upper bound between samples is {fit['collar']['bounds_mm'][1]:.3f} mm.
The first-review maxima were 22.91 mm for the collar, 15.27 mm for the strap and 29.72 mm for the ring.
[Fit measurements](fit-metrics.json)

## Flank colour

| Exposed flank | Mean sRGB, 0–255 |
| --- | --- |
| First painted review | {rgb(colour['before_srgb'])} |
| Studio image | {rgb(colour['studio_srgb'])} |
| Studio at matched chest exposure | {rgb(colour['studio_matched_srgb'])} |
| Revised painted review | {rgb(colour['final_srgb'])} |

Both mesh reviews use the same neutral lighting and camera. The studio reference is a single
image. Matching its white chest in linear light gives an exposure adjustment of
{colour['studio_exposure_ev']:+.2f} EV. The fur retains its fine variation, with a cool undertone in
deep shadow. In the unlit base map, the middle of the belly averages
sRGB ({rgb(colour['unlit_torso']['belly_srgb'])}) and the back averages
({rgb(colour['unlit_torso']['back_srgb'])}), weighted by surface area.
[Flank comparison](flank.png) · [Sample coordinates and means](colour-metrics.json) · [Studio render](../../assets/raw/generated/pitbull-v2-render.png) · [Painted views](painted.png)

## Geometry and UVs

| Measurement | Result |
| --- | ---: |
| Close triangles | {uv['triangles']:,} |
| Welded vertices | {uv['welded_vertices']:,} |
| Exported vertices including UV and tangent splits | {uv['split_vertices']:,} ({uv['split_vertices']/uv['triangles']:.3f} per triangle) |
| Ear height / minimum skin height at each sole | {coat[:,2].max():.3f} m / {min(soles):.1f}–{max(soles):.1f} mm above floor |
| Native quads | {face_sizes['4']:,} |
| Open or branching edges / inconsistent edges | {geo['nonmanifold_edges']} / {geo['inconsistent_edges']} |
| Triangles above 8:1 longest edge to shortest altitude | {geo['triangles_over_8']} (maximum {geo['worst_aspect']:.2f}:1) |
| Islands / gutter per chart | {uv['islands']} / {uv['border_pixels']} px at 2048 |
| Covered texels / overlapping texels | {uv['covered_pixels_fraction']:.2%} / {uv['overlapping_pixels']} |
| Head / body including legs | {uv['head_px_m']:,.0f} / {uv['torso_px_m']:,.0f} px/m ({uv['head_px_m']/uv['torso_px_m']:.3f}×) |
| Central face / muzzle | {uv['face_px_m']:,.0f} / {uv['muzzle_px_m']:,.0f} px/m |
| Lower-leg density, first percentile / median | {uv['lower_leg_px_m_p01_p50'][0]:,.0f} / {uv['lower_leg_px_m_p01_p50'][1]:,.0f} px/m |
| Material / primitives / armatures | pitbull / 1 / 0 |

The fitted bands add {uv['triangles']-12056:,} triangles to the first-review mesh. The coat, lids, eyes,
mouth lining, teeth and tongue keep their first-review vertex positions.

## Textures

| Source picture | Pixels | PNG bytes | Contents |
| --- | ---: | ---: | --- |
{rows}

The full sculpt supplied {bake['sculpt_samples']:,} samples from its colour, roughness, surface
normals and detail normal map. The normal-directed cage used a nearest-triangle fallback on
{bake['nearest_triangle_fallback']:,} samples ({bake['nearest_triangle_fallback']/bake['sculpt_samples']:.2%}).
A broad luminance correction in sculpt space evens out the studio shading across UV seams.
The four dye regions in `pitbull_mask.png` use red for coat, green for chest and socks, blue for
nose and lips, and cyan for irises. Black leaves the underlying material undyed. Bind this image as `regions`. [Map sheet](maps.jpg)

| Runtime BC5 check at 2048 | Texels over 5° | Share |
| --- | ---: | ---: |
| Before normal-block repair | {before['over']:,} | {before['percent']:.4f}% |
| After repair | {after['over']:,} | {after['percent']:.4f}% |

The texture encoder {'accepted' if progress else 'declined'} AVIF for the 2048 normal.
The BC texture steps total **{texture['through1024']+layer['storedBytes']:,} bytes through 1024** and
**{texture['through2048']+layer['storedBytes']:,} bytes through 2048**, including both dye masks and the wound and decay layer.
These are encoded texture payloads. The mesh and animation have separate budgets.

## Wounds and decay

Bites, claw tracks and scrapes appear on the body and legs first. The cheek and brow join at hurt 3.
The fresh corpse keeps those wounds. As decay advances, the rib hollows deepen, the eyes cloud
and bare hide shows on the shoulder and haunch. [All stages at 256](round2/hurt.png)

| Step | Living overlay texels | Corpse overlay texels, including wounds |
| --- | ---: | ---: |
{stage_rows}

Counts include atlas gutters and measure at least 50% colour replacement at decoded texel centres
in the {layer['top']}² desktop texture. The count excludes the shader's overall corpse darkening.
The sources have **{layer['hidden']} overlapping nonzero-alpha texels**. They pack into one layer costing
**{layer['storedBytes']:,} bytes** across the 64, 128 and 256 steps
({', '.join(f'{n:,}' for n in layer['steps'])} bytes respectively).
The v2 [material binding](../../assets/source/core/creatures/pitbull/materials.ts) gives the rig lane
both paths and the 256-pixel cap. [Measurements](round2/layer-metrics.json)

## Fit and review

1. The four paw centres set the heading, the rib walls set the lateral origin, and the shoulder ridge sets the 0.50 m scale. The skin retains the turned head. [Placement](frame.png)
2. The 4 mm solid gives QuadriFlow a closed input. Fitted rings concentrate geometry at the flex points. Sparse rib rings leave room for the jaw, eyes and equipment. All edits, including the lip incision, are scripted. [Native edge flow](wire.png)
3. Five lining rows on each jaw sheet meet at the rear wall. The 20° and 40° reviews rotate `jaw_hint` about the measured hinge. Lower teeth and tongue follow the same rotation. [Open bite](mouth.png)
4. The eyes have a 12 mm radius. The cut ear flaps have backs and taper to about 3 mm. [Clay](clay.png) · [Owner's view](owner.png) · [Studio comparison](face-forward.jpg)
5. The face gets extra atlas area. The leg seams run on the insides. Each chart has its own padding. [UV layout](uv.png) · [Seam placement](seams.jpg)

The rear tooth crowns and the soft folds inside the ears could use more individual shaping for extreme close-ups.
During skinning, check the collar and girth against the sliding shoulders, and check both lips in a pant between closed and full bite.
The eye close-up and the 40° pose give the rigger a static reference for those checks.

## Rebuild

Run from the repository root with Blender 5.3 and the supplied bake environment.

```sh
nice -n 10 .cache/pitbull-bake/bin/python assets/source/core/creatures/pitbull/rebuild.py
```

The `--phase1` option writes the proxy, frame sheet and marker. The full run also writes the body, maps,
review sheets and measurements. The unwrap and bake import the existing Carbonemys modules in place.
"""
    bake_log = OUT / 'bake.log'
    if bake_log.exists() and 'nice: setpriority: Operation not permitted' in bake_log.read_text():
        text += '\nThe sandbox declined the lower process priority requested for the bake.\n'
    (OUT / 'REPORT.md').write_text(text)


if __name__ == '__main__':
    write()
