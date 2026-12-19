"""Project sculpt pigment and fine relief onto the motion mesh with the snark-art Python."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

import numpy as np
from PIL import Image, PngImagePlugin
from scipy.ndimage import gaussian_filter, distance_transform_edt

import reef_maps as maps
from reef_maps import sculpt, Source, repair, ramp, unit, interp, raster, picture, dot, padded, WORK, frame

HERE = maps.HERE.parent
SIZE = 2048
DEST = HERE/'tex'


def masks(uv, pos, tri, image):
    size = 1024
    face, bary = raster(uv, size)
    valid = face >= 0
    w = bary[valid]
    p = interp(pos, tri[face[valid]], np.column_stack([1-w.sum(1), w]))
    colour = np.asarray(image.resize((size,size),Image.Resampling.BOX),'f4')[valid]/255
    dye = np.zeros((size,size,6),'f4')
    available, fields = frame.markings(p,colour,ramp)
    paint = np.zeros((len(p),6),'f4')
    for region,amount,strength in fields:
        cover = available*amount
        paint[:,region] = cover*strength
        available -= cover
    dye[valid] = paint
    nearest = distance_transform_edt(~valid,return_distances=False,return_indices=True)
    dye[~valid] = dye[tuple(nearest[:,~valid])]
    dye = gaussian_filter(dye,(.95,.95,0))
    picture(dye[:,:,:3]).save(OUT/'mask.png')
    picture(dye[:,:,3:]).save(OUT/'mask2.png')
    print('Dye coverage', dye[valid].mean(0))


def layers(uv, pos, tri, image):
    size = 256
    face, bary = raster(uv, size)
    valid = face >= 0
    w = bary[valid]
    p = interp(pos,tri[face[valid]],np.column_stack([1-w.sum(1),w]))
    x,y,z = p.T
    colour = np.asarray(image.resize((size,size),Image.Resampling.BOX),'f4')[valid]/255
    fresh = np.zeros(len(x))
    length,width,flank = frame.SLASH
    for i,(cz,cy) in enumerate(frame.WOUNDS):
        u = z-cz-.4*length*np.sign(x)
        v = y-cy-.57*u-width*np.sin(3*u/length+2*i)
        cut = np.exp(-(u/length)**2-(v/width)**2)*ramp(.65*flank,flank,abs(x))
        fresh = np.maximum(fresh,np.where(cut>.14,.55+.41*cut,0))
    blood = colour*[.27,.05,.06]+[.23,.015,.02]
    old = (.46*colour+.54*colour.mean(1,keepdims=True))*[.82,.89,.73]
    mottle = np.sin(23*z+2*np.sin(14*y))*np.sin(17*y+12*x)+.18*np.sin(81*x+48*z)
    old += .095*ramp(.2,.88,mottle[:,None])
    late = np.where(fresh>0,0,.55+.35*mottle)
    tag = PngImagePlugin.PngInfo()
    tag.add(b'sRGB',bytes([0]))
    for name,rgb,alpha in [('hurt',blood,fresh),('decay',old,late)]:
        layer = np.zeros((size,size,4),'f4')
        layer[valid] = np.column_stack([rgb,alpha])
        layer[layer[...,3]==0] = 0
        padded(layer,valid,4)
        picture(layer).save(OUT/f'{name}.png',pnginfo=tag)


def bake():
    WORK.mkdir(parents=True,exist_ok=True)
    high = sculpt()
    low = Source(HERE/'body.glb')
    prim = low.doc['meshes'][0]['primitives'][0]
    attr = {k: low.accessor(i) for k,i in prim['attributes'].items()}
    tri = low.accessor(prim['indices']).reshape(-1,3)
    uv = attr['TEXCOORD_0'][tri]
    face,bary = raster(uv,SIZE)
    valid = face >= 0
    pix = np.flatnonzero(valid)
    base = np.zeros((SIZE,SIZE,3),'f4')
    bump = np.zeros_like(base)
    rough = np.zeros((SIZE,SIZE),'f4')
    for first in range(0,len(pix),32768):
        at = np.unravel_index(pix[first:first+32768],valid.shape)
        f = tri[face[at]]
        w = np.column_stack([1-bary[at].sum(1),bary[at]])
        p = interp(attr['POSITION'],f,w)
        n = unit(interp(attr['NORMAL'],f,w))
        t4 = interp(attr['TANGENT'],f,w)
        t = unit(t4[:,:3]-n*dot(t4[:,:3],n)[:,None])
        b = np.cross(n,t)*np.sign(t4[:,3:])
        rgb,orm,relief = high.read(p,n)
        lifted = np.column_stack([dot(t,relief),dot(b,relief),dot(n,relief)])
        lifted[:,2] = .26+np.maximum(.36,lifted[:,2])
        base[at] = rgb
        bump[at] = unit(lifted)
        rough[at] = np.clip(orm[:,1],.34,.95)
    print(f'Coverage {valid.mean():.2%}, nearest face fallback {high.fallback/high.samples:.2%}')
    nearest = distance_transform_edt(~valid,return_distances=False,return_indices=True)
    for image in (base,rough,bump):
        image[~valid] = image[tuple(nearest[:,~valid])]
    rgb = picture(.58*gaussian_filter(base,(.52,.52,0))+.42*base)
    rgb.save(OUT/'base.png')
    masks(uv,attr['POSITION'],tri,rgb)
    bump = unit(.75*gaussian_filter(bump,(.62,.62,0))+.25*bump)
    Image.fromarray(repair(picture(bump*.5+.5))).save(OUT/'normal.png')
    picture(np.stack([np.ones_like(rough),rough,np.zeros_like(rough)],2)).resize(
        (512,512),Image.Resampling.BOX).save(OUT/'packed.png')
    layers(uv,attr['POSITION'],tri,rgb)


if __name__ == '__main__':
    # Installed art is hard-linked to a read-only shared cache.
    DEST.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=DEST) as work:
        OUT = Path(work)
        bake()
        for path in OUT.glob('*.png'):
            path.replace(DEST/path.name)
