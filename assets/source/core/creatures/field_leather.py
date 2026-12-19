"""Burnish the seat into the skirt, then tool both flanks of the hide."""
import numpy as np
from scipy.ndimage import gaussian_filter
from castoroides.tex import tack_maps as leather


def tooling(maps, light, mark=None):
    base, normal, packed = maps
    h, w = base.shape[:2]
    y, x = np.mgrid[:h, :w].astype(float)
    a = (x-w*.5)/(w*.5-7)
    b = abs(y-h*.5)/(h*.5-7)
    # A continuous stitch circles the scooped seat with a waist beneath the thigh.
    across = (.541 if light else .43)*(1-.11*a-.16*np.cos(4*a))
    seat = ((abs(a)/.814)**4+(b/across)**4)**.25
    relief = np.zeros_like(x)

    def tint(color, t):
        t = np.clip(t, 0, 1)[..., None]
        base[:] = base*(1-t)+color*t

    def line(x, width):
        return np.exp(-(x/width)**2)

    def incise(d, width=1.7):
        dark = line(d, width)
        relief[:] -= 1.7*dark
        base[:] *= (1-.51*dark+.29*line(abs(d)-2.45, .88))[..., None]
        packed[..., 0] -= 34*dark

    centre = np.clip((1-seat)*23, 0, 1)
    grain = (.24+.76*base[..., 0]/leather.COLORS['skirt'][0])[..., None]
    tint(grain*leather.COLORS['seat'], centre)
    burnish = np.exp(-(.6*a*a+2.1*b*b)*4)
    base *= (1+.32*burnish)[..., None]
    packed[..., 1] -= 28*burnish
    d = 104*(seat-1)
    incise(d)
    incise(d+9, 1.1)
    arc = 2*np.arctan2((b/across)**2, a*abs(a))
    thread = line(d+4.7, 1.45)*np.clip((np.cos(63*arc)+.7)*2.8, 0, 1)
    tint((231, 185, 119), thread*.92)
    relief += .82*thread
    u = (x-161)/(76 if light else 48)
    v = (abs(y-h*.5)-116)/(16 if light else 20)
    if mark:
        # Press a smaller maker's stamp into the exposed heel of the skirt.
        u = (x-83)/32
        v = (abs(y-h*.5)-101)/24
        if mark == 'castoroides':
            edge = np.hypot(u, v)
            weave = abs(abs(u+v)%.4-.2)+abs(abs(u-v)%.4-.2)
            motif = np.minimum(abs(edge-.9)-.074, np.maximum(weave-.095, edge-.79))
        elif mark == 'carbonemys':
            d = np.maximum(abs(v), .866*abs(u)+.5*abs(v))
            motif = np.minimum(abs(d-.86)-.052, abs(d-.6)-.052)
        elif mark == 'arthropluera':
            d = abs(u)+abs(v)
            motif = np.minimum(abs(d-.86)-.08, d-.39)
        else:
            motif = np.ones_like(u)
        stamp = np.clip(.5-13*motif, 0, 1)
        tint(grain*leather.COLORS['bronze'], .83*stamp)
        packed[..., 2] += 144*stamp
    elif light:
        # The vane and quill taper together along the rear of the flaps.
        axis = v+.22*u
        vane = .78*np.maximum(0, 1-u*u)
        cuts = abs((u-.34*abs(axis))%.195-.097)-.052
        motif = np.maximum(np.minimum(abs(axis)-.077, cuts), abs(axis)-vane)
        stamp = np.clip(.5-motif*24, 0, 1)
        tint((193, 149, 94), .93*stamp)
    else:
        # Press the track and its five toes into an oval seal.
        oval = np.hypot(u, v)
        incise((oval-.96)*41)
        incise((oval-.84)*41, 1.)
        pad = np.hypot((v-.264)/.286, u/.543)-1
        for i in range(-2, 3):
            toe = np.hypot((v+.226-.038*i*i)/.195, (u-.249*i)/.12)-1
            pad = np.minimum(pad, toe)
        stamp = np.clip(.5-6*pad, 0, 1)
        tint(grain*(179, 110, 55), .76*stamp)
    relief -= 1.72*stamp
    border = np.minimum(w/2-abs(x-w/2), h/2-abs(y-h/2))
    incise(border-28, 1.4)
    along = np.where(border == w/2-abs(x-w/2), y, x)
    brass = line(np.hypot((along+6)%12-6, border-22), 1.82)
    tint((205, 151, 84), brass)
    relief += 1.07*brass
    packed[..., 2] += brass*123
    dy, dx = np.gradient(gaussian_filter(relief, .92))
    n = normal/127.5-1
    n[..., 0] -= dx
    n[..., 1] += dy
    return base, 127.5*(1+n/np.linalg.norm(n, axis=2, keepdims=True)), packed


def make(folder):
    light = folder.parent.name == 'deinonychus'
    leather.HERE = folder
    if light:
        leather.COLORS.update({
            'quilt': (123, 54, 34), 'tree': (57, 33, 21), 'skirt': (47, 62, 69),
            'seat': (123, 64, 45), 'fender': (89, 48, 35), 'bronze': (181, 134, 77),
            'iron': (47, 54, 61),
        })
    else:
        leather.COLORS.update({
            'quilt': (41, 61, 78), 'skirt': (96, 52, 32), 'seat': (128, 73, 45),
            'fender': (103, 51, 29), 'bronze': (195, 141, 74), 'iron': (58, 66, 65),
        })
    cut = leather.pattern

    def emboss(name, w, h, rng):
        maps = cut(name, w, h, rng)
        return tooling(maps, light) if name == 'skirt' else maps

    leather.pattern = emboss
    leather.make()
