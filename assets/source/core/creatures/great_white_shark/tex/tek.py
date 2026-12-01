"""Bake the original dive saddle's ceramic, brushed titanium and technical upholstery atlas."""
from pathlib import Path
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent
PALETTE = [
    (44, 55, 69), (46, 67, 76), (63, 74, 80), (157, 174, 178),
    (27, 38, 45), (47, 85, 117), (174, 188, 188), (187, 128, 67)
]


def bake():
    n = 512
    yy, xx = np.mgrid[0:n, 0:n]
    x, y = (xx+.5)/n, 1-(yy+.5)/n
    u, v = x*4 % 1, y*2 % 1
    tile = (4*np.floor(y*2)+np.floor(x*4)).astype(int)
    rng = np.random.default_rng(57619)
    grain = rng.normal(0, 1, tile.shape)
    def wave(t):
        return np.cos(2*np.pi*t)
    brush = .38*wave(v*72 + .16*wave(u*2.0)) + .26*wave(v*113.0) + .30*grain
    weave = (.52*wave((u*1.5+v)*42) + .48*wave((u*1.5-v)*40))
    padded = np.isin(tile, [1, 2, 4])
    detail = np.where(padded, weave, brush)
    panelline = np.abs(v-(.25+.18*np.clip((u-.40)*4,0,1))) < .006
    etched = np.isin(tile, [0,5,6]) & (u>.38) & (u<.76) & panelline
    perforations = (tile==1) & (np.hypot((u*24+np.floor(v*26)%2*.5)%1-.5,(v*26)%1-.5)<.18)
    dep = .42*perforations + .15*etched
    color = np.asarray(PALETTE)[tile]*(1+.038*detail[...,None]-dep[...,None])
    # Alignment ticks flank the ceramic service breaks and cobalt shrouds.
    tick = (u>.14)&(u<.16)&(v>.152)&(v<.28)&(np.mod(v*46,1)<.30)&np.isin(tile,[5,6])
    color[tick] = (161, 143, 101)
    rough = np.take([120,187,168,77,202,101,104,107],tile) + 5*detail + 12*dep
    metal = np.take([152,0,5,222,0,140,84,186],tile)
    orm = np.stack([248-50*dep,rough,metal],axis=2)
    height = np.where(padded,.17*weave,.060*brush) - .75*dep
    dyd, dxd = np.gradient(height)
    normal = np.stack([-dxd, dyd, np.ones_like(dxd)],axis=2)
    normal /= np.linalg.norm(normal,axis=2,keepdims=True)
    for name, rgb in [('base',color),('mro',orm),('normal',127.5*(normal+1))]:
        image = Image.fromarray(np.rint(rgb).clip(0,255).astype(np.uint8))
        if name=='normal':
            image = image.resize((256,256),Image.Resampling.LANCZOS)
        image.save(ROOT / f'tek_{name}.png', optimize=True)


if __name__ == '__main__':
    bake()
