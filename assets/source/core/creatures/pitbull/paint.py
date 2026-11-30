"""Paint the short Miami coat in body coordinates on the donor's UV islands."""
import os
from pathlib import Path
import struct
import tempfile
import zipfile
import zlib

import bpy
import numpy as np


def png_bytes(rgb):
    side = rgb.shape[0]
    def block(kind, content):
        return struct.pack('>I', len(content)) + kind + content + struct.pack('>I', zlib.crc32(kind + content))
    rows = b''.join(b'\0' + row.tobytes() for row in rgb[::-1].astype(np.uint8))
    return (b'\x89PNG\r\n\x1a\n' + block(b'IHDR', struct.pack('>IIBBBBB',side,side,8,2,0,0,0))
            + block(b'IDAT', zlib.compress(rows, 9)) + block(b'IEND', b''))


def paint(mesh, coords, original_weights, archive, folder):
    side = 512
    with tempfile.TemporaryDirectory() as temp, zipfile.ZipFile(archive) as z:
        color = bpy.data.images.load(z.extract('dog2Color.png',temp))
        color.colorspace_settings.name = 'Non-Color'
        color.scale(side,side)
        pixels = np.zeros(side*side*4, dtype=np.float32)
        color.pixels.foreach_get(pixels)
        src = pixels.reshape(side,side,4)[:,:,:3]*255
        bpy.data.images.remove(color)
    coords = np.array(coords)
    mesh.calc_loop_triangles()
    uv = np.array([list(loop.uv) for loop in mesh.uv_layers.active.data])*side - .5
    mapped = np.zeros((side,side,3))
    eyes = np.zeros((side,side), dtype=bool)
    mask = np.zeros((side,side), dtype=bool)
    for tri in mesh.loop_triangles:
        vertices = list(tri.vertices)
        a,b,c = uv[list(tri.loops)]
        lo = np.maximum(np.floor(np.minimum(a,np.minimum(b,c))).astype(int), 0)
        hi = np.minimum(np.ceil(np.maximum(a,np.maximum(b,c))).astype(int),side-1)
        if np.any(lo>hi):
            continue
        sl = np.s_[lo[1]:hi[1]+1,lo[0]:hi[0]+1]
        y,x = np.mgrid[lo[1]:hi[1]+1,lo[0]:hi[0]+1]
        ab,ac = b-a,c-a
        d = ab[0]*ac[1]-ab[1]*ac[0]
        if abs(d)<1e-7:
            continue
        v = ((x-a[0])*ac[1]-(y-a[1])*ac[0])/d
        w = (ab[0]*(y-a[1])-ab[1]*(x-a[0]))/d
        inside = (v>=-.0001)&(w>=-.0001)&(v+w<=1.0001)
        p,q,r = coords[vertices]
        mapped[sl][inside] = p + (q-p)*v[inside,None] + (r-p)*w[inside,None]
        eyes[sl][inside] = any(any(n.endswith('Eye') and f>.2 for n,f in original_weights[i]) for i in vertices)
        mask[sl] |= inside
    x,y,z = mapped.transpose(2,0,1)
    light = src.mean(axis=2)
    # Dark leather, the lip line and the eye whites retain their original UV detail.
    face = ((y < -1.48)&(z>2.03)) | eyes
    muzzle = face & ((light < 37)|(src[:,:,2]>src[:,:,0]*1.05)|(light>218))
    texture = (light/255-.27)*22 + 3*np.sin(28*z+24*y) + 2*np.sin(57*z-13*y+8*x)
    brindle = np.maximum(0,np.cos(12*y+3.6*z+1.4*np.sin(4*z)))**4
    stripes = brindle*21*np.clip(z-.6,0,1)*np.clip((y+1.1)*2,0,1)
    coat = np.array([165,105,66])[None,None,:] + (texture-stripes)[:,:,None]
    bib = (z<2.0)&(y<-0.45)&(abs(x)<.29)&(z>.75)
    toe = (z<.14+.05*np.cos(12*y))
    blaze = (y<-1.52)&(abs(x)<.051)&(z>2.47)&(z<2.84)
    white = bib | toe | blaze
    coat[white] = np.array([225,211,187])+texture[white,None]*.47
    coat[muzzle] = src[muzzle]
    nose = ((y + 1.996)/.144)**2 + ((z - 2.47)/.107)**2 + (x/.14)**2 < 1.5
    coat[nose] = np.array([46,36,33]) + texture[nose,None]*.28
    lip = (y < -1.57) & (z > 2.22) & (abs(z - (2.302+.09*(y+1.6))) < .034)
    coat[lip & ~nose] = [69,44,39]
    # A canine eye shows a dark iris in the open lid with a small wet catchlight.
    iris = np.clip((light-18)/190,0,1)
    coat[eyes] = np.array([28,23,22])+iris[eyes,None]*np.array([67,44,24])
    glint = eyes & (abs(abs(x)-.135)<.013) & (abs(z-2.68)<.011)
    coat[glint] = [224,206,171]
    coat[~mask] = 0
    # Dilation protects the edge of each island at a distance.
    for _ in range(7):
        old = mask.copy()
        for axis,direction in [(0,-1),(1,-1),(0,1),(1,1)]:
            expanded = np.roll(old, direction, axis)
            fill = expanded & ~mask
            coat[fill] = np.roll(coat,direction,axis)[fill]
            mask |= fill
    coat[~mask] = [165,105,66]
    save(folder, 'coat.png', coat)
    v,u = np.mgrid[0:64,0:64]/63
    inside = np.sin(np.pi*np.clip(u*2,0,1))**2 * np.maximum(0,1-((v-.48)/.53)**2)
    ear = np.array([147,91,58]) + inside[:,:,None]*np.array([27,11,16])
    grain = 2*np.sin(171*u+147*v)*np.cos(115*v)
    nose = np.array([47,36,32]) + (7*np.sin(v*np.pi)+grain)[:,:,None]
    save(folder, 'leather.png', np.where((u>.49)[:,:,None],nose,ear))

def save(folder, name, picture):
    file = Path(folder)/name
    content = png_bytes(np.clip(picture,0,255))
    if not file.exists() or file.read_bytes() != content:
        tmp = file.with_suffix(f'.{os.getpid()}.tmp')
        tmp.write_bytes(content)
        tmp.replace(file)
