"""Reveal flank wounds, mottled scales and fading fins in the game's layer stages."""

import numpy as np
from PIL import Image, PngImagePlugin

from paint import ramp
from sculpt_transfer import interp, padded, raster


def wounds(p, skin):
    x, y, z = p.T
    stain = np.zeros(len(x))
    arrival = np.zeros(len(x))
    for side, station, height, length, slope, stage in (
            (1, -.51, .69, .27, -.58, 1), (-1, .10, .58, .32, .52, 2),
            (1, .31, .54, .19, .25, 3), (-1, -.90, .63, .19, -.38, 1)):
        u = (y-station)/length
        v = z-height-slope*(y-station)+.007*np.sin(12*u)
        tear = np.zeros(len(x))
        for i in range(3):
            line = (v-.035*i+.002*np.sin(60*y+11*z+i))/ (.009-.001*i)
            tear = np.maximum(tear, np.exp(-line**2-u**4*(3+i)))
        mark = tear * (x*side > .10)*skin
        arrival = np.maximum(arrival, np.where(mark > .10, (240-70*(stage-1))*(.57+.43*mark), 0))
        stain = np.maximum(stain, mark)
    return stain, arrival


def paint_layers(low, base, folder, size):
    face, bary = raster(low['uv'], size)
    valid = face >= 0
    y, x = np.where(valid)
    f, uv = face[valid], bary[valid]
    p = interp(low['pos'], low['tri'][f], np.column_stack((1-uv.sum(axis=1), uv)))
    roles = low['role'][f].astype(str)
    col = np.asarray(base.resize((size, size), Image.Resampling.BOX), 'f4')[y, x]/255
    skin = np.isin(roles, ['body', 'head', 'jaw', 'jaw_hint'])
    stain, arrival = wounds(p, skin)
    xw, yw, zw = p.T
    mottle = np.sin(16*yw + 5*zw + 1.3*np.cos(9*xw))*np.sin(14*zw + 3.1*np.sin(11*xw))
    grain = np.sin(72*zw + 6*np.sin(22*yw))*np.sin(61*xw + 15*yw)
    exposed = ramp(.19, .80, mottle + .18*grain)
    grey = np.einsum('ij,j->i', col, [.213, .715, .072])
    old = (.25*col + .75*grey[:, None])*[.86,.91,.77]
    old = old + (np.array([.37,.32,.25])-old)*(.39*exposed[:, None])
    eyes = np.isin(roles, ['eye_l', 'eye_r'])
    old[eyes] = [.32,.37,.36] + .24*grey[eyes, None]
    late = np.clip(113 + 72*mottle + 24*grain, 34, 224)
    late[(arrival > 0) | np.char.startswith(roles, 'fang')] = 0
    blood = col + (np.array([.40,.053,.068])-col)*np.sqrt(stain[:, None])
    tag = PngImagePlugin.PngInfo()
    tag.add(b'sRGB', bytes([0]))
    for kind, colour, alpha in [('hurt', blood, arrival), ('decay', old, late)]:
        rgba = np.zeros((size,size,4), 'u1')
        rgba[y,x,:3] = np.rint(np.clip(colour,0,1)*255).astype('u1')
        rgba[y,x,3] = np.rint(alpha).astype('u1')
        rgba[rgba[...,3] == 0] = 0
        padded(rgba, valid, size/256)
        path = folder / f'anglerfish_{kind}.png'
        temp = path.with_suffix('.tmp.png')
        Image.fromarray(rgba).save(temp, pnginfo=tag)
        temp.replace(path)
