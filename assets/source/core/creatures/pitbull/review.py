"""Draw orthographic placement and mesh reviews with metre-calibrated cameras."""

import argparse
from pathlib import Path
import sys

import numpy as np
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[4] / 'var/pitbull'
sys.path.insert(0, str(HERE.parent / 'carbonemys/tex'))
from paint import Source
from sculpt_transfer import sample, unit, dot


def world_glb(path):
    src = Source(path)
    prim = src.doc['meshes'][0]['primitives'][0]
    attrs = prim['attributes']

    def blender(i):
        x, y, z = src.accessor(i).T
        return np.stack([x, -z, y], axis=-1)

    tri = src.accessor(prim['indices']).reshape(-1, 3)
    return dict(pos=blender(attrs['POSITION']), tri=tri, normal=blender(attrs['NORMAL'])[tri])


def setup(data):
    scene = EmbreeScene()
    surface = TriangleMesh(scene, np.ascontiguousarray(data['pos'], dtype='f4'),
                           np.ascontiguousarray(data['tri'], dtype='i4'))
    return scene, surface


def image(data, scene, toward, centre, span, size, mode='clay', perspective=False, *, surface=None):
    width, height = size
    centre = np.array(centre)
    back = unit(np.array(toward, dtype=float))
    up_ref = [0, 1, 0] if abs(back[2]) > .999 else [0, 0, 1]
    right = unit(np.cross(up_ref, back))
    up = np.cross(back, right)
    y, x = np.mgrid[:height, :width]
    x = (x + .5 - width/2) * span / width
    y = (height/2 - y - .5) * span / width
    offset = x[..., None] * right + y[..., None] * up
    origin = np.broadcast_to(centre + np.array(toward), offset.shape) if perspective else centre + 2 * back + offset
    direction = unit(offset - np.array(toward)) if perspective else np.broadcast_to(-back, offset.shape)
    pixels = np.full((height, width, 3), [225, 228, 229], 'u1')
    if mode == 'grid':
        u, v = x + centre @ right, y + centre @ up
        pixels[(abs((u + .05) % .10 - .05) < span / width * .55) |
               (abs((v + .05) % .10 - .05) < span / width * .55)] = [173, 185, 189]
        pixels[(abs(u) < span / width) | (abs(v) < span / width)] = [107, 130, 139]
    fw = pixels.reshape(-1, 3)
    for first in range(0, width*height, 65536):
        select = slice(first, first+65536)
        rays = np.ascontiguousarray(direction.reshape(-1, 3)[select], 'f4')
        hit = scene.run(np.ascontiguousarray(origin.reshape(-1, 3)[select], 'f4'), rays, output=1)
        ok = hit['primID'] >= 0
        if not ok.any():
            continue
        face = hit['primID'][ok]
        u, v = hit['u'][ok], hit['v'][ok]
        w = np.stack([1-u-v, u, v], 1)

        def interp(name):
            return np.einsum('nij,ni->nj', data[name][face], w)

        n = unit(interp('normal'))
        light = unit(back * .75 + up * .65 - right * .5)
        rough, metal = .65, 0.
        if mode == 'paint':
            uv = interp('uv')
            packed = sample(data['packed'], uv) / 255
            rough, metal = packed[:, 1], packed[:, 2]
            if surface is None:
                base = sample(data['base'], uv)
            else:
                base, rough = surface(uv, rough)
            t = interp('tangent')
            a = unit(t[:, :3] - n * dot(n, t[:, :3])[:, None])
            b = np.cross(n, a) * np.sign(t[:, 3:])
            bump = unit(sample(data['bump'], uv) / 127.5 - 1)
            n = unit(a * bump[:, :1] + b * bump[:, 1:2] + n * bump[:, 2:])
        else:
            base = np.broadcast_to([179., 170., 159.], n.shape)
        lambert = np.maximum(0, np.einsum('ij,j->i', n, light))
        half = unit(light - rays[ok])
        spec = np.maximum(0, dot(n, half)) ** (5 + 110 * (1-rough)**3)
        rgb = base * (.47 + .56 * lambert[:, None]) + (spec * (7 + 34*(1-rough) + 45*metal))[:, None]
        if mode == 'paint':
            # A small studio light gives the wet eye and nose a sharper reflection.
            reflection = rays[ok] - 2*dot(rays[ok],n)[:,None]*n
            sky = np.maximum(0,np.sum(reflection*(unit(back*.96 + up*.31 - right*.26)),axis=1))
            gloss = np.clip((.45-rough)/.32,0,1)
            rgb += (150*gloss**2*sky**(120+360*gloss))[:,None]
        if mode == 'wire':
            # Quad diagonals stay hidden when native polygon edges are available.
            e = data['edge_flags'][face] if 'edge_flags' in data else np.ones_like(w, bool)
            edge_length = np.linalg.norm(np.roll(data['pos'][data['tri'][face]], -1, axis=1) -
                                         np.roll(data['pos'][data['tri'][face]], 1, axis=1), axis=2)
            area2 = data['double_area'][face]
            dist = np.min(np.where(e, w * area2[:, None] / np.maximum(edge_length, 1e-10), 10), axis=1)
            rgb *= (.3 + .7*np.clip(dist / (span / width), 0, 1))[:, None]
        fw[select][ok] = np.clip(rgb, 0, 255).astype('u1')
    return Image.fromarray(pixels)


def panel(pictures, cols):
    w, h = pictures[0][1].size
    result = Image.new('RGB', (cols*w, ((len(pictures)+cols-1)//cols)*(h+30)), '#e1e4e5')
    labels = ImageDraw.Draw(result)
    font = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 15)
    for i, (label, picture) in enumerate(pictures):
        x, y = i%cols*w, i//cols*(h+30)
        labels.text((x+12,y+6), label, font=font, fill='#26363c')
        result.paste(picture, (x,y+30))
    return result


VIEWS = [('Side', [1,0,0]), ('Front', [0,-1,0]), ('Top', [0,0,1]),
         ('Three-quarter', [1,-.85,.42]), ('Below', [0,0,-1])]


def frame_review():
    data = world_glb(OUT / 'proxy.glb')
    scene, mesh = setup(data)
    pictures = []
    for name, toward in VIEWS[:3]:
        centre = (0,.005,.3) if name != 'Top' else (0,.005,.33)
        span = .61 if name in ('Front','Top') else 1.05
        size = (440,600) if name in ('Front','Top') else (730,510)
        if name == 'Top':
            size = (440,780)
        picture = image(data, scene, toward, centre, span, size, 'grid')
        pictures.append((name + '  /  10 cm', picture))
    result = Image.new('RGB', (1610,810), '#e1e4e5')
    offset = 0
    for title, picture in pictures:
        result.paste(panel([(title,picture)], 1), (offset,0))
        offset += picture.width
    result.save(OUT / 'frame.png')


def seam_review(atlas, scene):
    from frame import place, place_normals
    edges = {}
    flags = np.zeros_like(atlas['edge_flags'])
    for i, triangle in enumerate(atlas['tri']):
        for j in range(3):
            corners = [(j+1)%3,(j+2)%3]
            if triangle[corners[0]] > triangle[corners[1]]:
                corners.reverse()
            key = tuple(triangle[corners])
            uv = atlas['uv'][i,corners]
            if key in edges:
                other, opposite, previous = edges[key]
                if not np.array_equal(previous,uv):
                    flags[i,j] = flags[other,opposite] = True
            else:
                edges[key] = i,j,uv
    skin = dict(atlas,edge_flags=flags)
    head = place([[-.22,.61,.29]])[0]
    views = [('Face',place_normals([[0,0,1]])[0],head,.35),('Back of head',[0,1,.8],head,.4),
             ('Side',[1,.05,.12],[0,0,.30],1.),('Belly',[0,0,-1],[0,-.02,.28],1.)]
    panel([(name,image(skin,scene,d,c,w,(470,490),'wire')) for name,d,c,w in views],2).save(OUT / 'seams.jpg')


def compare_fit():
    before = OUT / 'round1/before.png'
    if not before.exists():
        return
    crops = [('Throat', (746, 72, 1066, 312)), ('Ribs', (122, 97, 442, 337)),
             ('Under chest', (766, 633, 1086, 873))]
    pictures = []
    for stage, path in [('First review', before), ('Revised', OUT / 'painted.png')]:
        with Image.open(path) as sheet:
            pictures.extend((stage + '   /   ' + label, sheet.crop(box)) for label, box in crops)
    panel(pictures, 3).save(before.with_name('fit-review.png'))


def material_review():
    from landmarks import jaw_pivot
    from frame import place, place_normals
    atlas = dict(np.load(OUT / 'atlas.npz'))
    for key, role in [('base','base'),('bump','normal'),('packed','packed')]:
        atlas[key] = np.asarray(Image.open(HERE / 'tex' / f'pitbull_{role}.png').convert('RGB'))
    scene, surface = setup(atlas)
    p = atlas['pos'][atlas['tri']]
    atlas['double_area'] = np.linalg.norm(np.cross(p[:,1]-p[:,0],p[:,2]-p[:,0]),axis=1)
    for mode in ('clay', 'paint'):
        pictures = []
        for name, direction in VIEWS:
            vertical = name in ['Top','Below']
            span = 1.34 if vertical else .64 if name == 'Front' else .99
            if vertical:
                # Rotate the overhead camera so the long axis runs across its landscape panel.
                def overhead_axes(v):
                    return np.stack([v[...,1], -v[...,0], v[...,2]], axis=-1)
                turned = dict(atlas, pos=overhead_axes(atlas['pos']), normal=overhead_axes(atlas['normal']))
                turned['tangent'] = atlas['tangent'].copy()
                turned['tangent'][:,:,:3] = overhead_axes(atlas['tangent'][:,:,:3])
                overhead, geometry = setup(turned)
                view = image(turned,overhead,direction,(-.02,-.03,.31),.99,(590,470),mode)
            else:
                view = image(atlas,scene,direction,(.04,-.025,.31),max(span,.87),(590,470),mode)
            pictures.append((name,view))
        centre = place([[-.215,.624,.310]])[0]
        dz = 1.6-centre[2]
        flat = unit(np.array([.78,-.625])) * np.sqrt(1.5**2-dz**2)
        toward = np.r_[flat,dz]
        face = image(atlas,scene,toward,centre,.37,(720,600),mode,True)
        pictures.append(('Owner view  /  eye 1.60 m above ground',face.resize((590,470),Image.Resampling.LANCZOS)))
        panel(pictures,3).save(OUT / ('painted.png' if mode=='paint' else 'clay.png'))
        if mode == 'paint':
            face.save(OUT / 'owner.png')
    reference = Image.open(HERE.parents[4] / 'assets/raw/generated/pitbull-v2-render.png')
    portrait_size = (540,480)
    reference = reference.crop((152,0,612,409)).resize(portrait_size,Image.Resampling.LANCZOS)
    portrait = image(atlas,scene,place_normals([[0,0,1]])[0],place([[-.215,.598,.30]])[0],
                     .30,portrait_size,'paint')
    panel([('Studio reference',reference),('Game mesh',portrait)],2).save(OUT / 'face-forward.jpg',quality=94)
    maps = []
    for key in ('base','normal','packed','mask'):
        with Image.open(HERE / 'tex' / f'pitbull_{key}.png') as im:
            maps.append((key.capitalize(),im.resize((450,450),Image.Resampling.LANCZOS)))
    panel(maps,2).save(OUT / 'maps.jpg',quality=94)
    features = [
        ('Face', [.79,-.61,.09],place([[-.210,.602,.325]])[0],.29),
        ('Shoulder', [1,-.15,.06], [.11,-.172,.318],.265),
        ('Hind leg', [1,.12,.07], [.13,.249,.194],.39),
    ]
    panel([(name,image(atlas,scene,d,c,span,(620,600),'wire')) for name,d,c,span in features],3).save(OUT / 'wire.png')
    hinge, axis = jaw_pivot()
    pos = atlas['pos']
    def open_jaw(degrees):
        ang = np.deg2rad(degrees)*atlas['jaw_hint'][:,None]
        co, si = np.cos(ang), np.sin(ang)
        def rotate(v,c,s):
            return v*c + np.cross(axis,v)*s + axis*np.sum(v*axis,axis=-1,keepdims=True)*(1-c)
        opened = dict(atlas)
        opened['pos'] = hinge + rotate(pos-hinge,co,si)
        tri = atlas['tri']
        opened['normal'] = rotate(atlas['normal'],co[tri],si[tri])
        opened['tangent'] = atlas['tangent'].copy()
        opened['tangent'][:,:,:3] = rotate(atlas['tangent'][:,:,:3],co[tri],si[tri])
        return opened
    centre = place([[-.219,.555,.37]])[0]
    proof = []
    for degrees, views in [(20,[('Pant  /  20°',[.76,-.65,-.04])]),
                          (40,[('Bite  /  40°',[.76,-.65,-.04]),('Side  /  40°',[1,.07,0]),
                               ('Inside  /  40°',[.74,-.64,-.35])])]:
        opened = open_jaw(degrees)
        jaw, bag = setup(opened)
        for name,d in views:
            proof.append((name,image(opened,jaw,d,centre,.265,(600,520),'paint')))
    panel(proof,2).save(OUT / 'mouth.png')
    layout = Image.fromarray(atlas['base']).convert('RGB')
    draw = ImageDraw.Draw(layout)
    pixels = np.rint(atlas['uv']*layout.width).astype(int)
    for f, flags in zip(pixels,atlas['edge_flags']):
        for j in np.where(flags)[0]:
            draw.line([tuple(f[(j+1)%3]),tuple(f[(j+2)%3])],fill=(155,193,183),width=1)
    layout.save(OUT / 'uv.png')
    seam_review(atlas,scene)
    compare_fit()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage',choices=['frame','final'],default='frame',nargs='?')
    if parser.parse_args().stage == 'frame':
        frame_review()
    else:
        material_review()
