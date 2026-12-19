"""Follow the chevrons of the muscle with fat, then brown the high spots over coals."""
from pathlib import Path
import sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

HERE = Path(__file__).resolve().parent
sys.path.append(str(HERE.parents[2]/'creatures/pitbull/tex'))
sys.path.append(str(HERE.parents[2]/'creatures/carbonemys/tex'))
from normal_mips import repair

y, x = np.mgrid[:256, :256]
v = 255-y
rng = np.random.default_rng(217)
noise = rng.standard_normal(x.shape)
fold = gaussian_filter(noise, 3)*8
rib = (x-.52*abs(v-105)+.75*fold+2*np.sin(.09*v))%22
fat = np.exp(-((rib-11)/2.16)**2)
skin = np.clip(1-np.minimum(v-16, 181-v)/3, 0, 1)
scale = np.sin(.62*x+1.7*np.sin(v*.325))*np.cos(.65*v)
for cooked in (False, True):
    meat = [229, 156, 97] if cooked else [242, 100, 62]
    scorch = np.exp(-(((x+.36*v)%45-22)/5.2)**2)*(.64+.067*fold) if cooked else 0
    flesh = meat+(np.array([255, 226, 189])-meat)*fat[..., None]
    hide = [94, 68, 48] if cooked else [74, 94, 109]
    base = flesh*((1-skin)*(1-scorch))[..., None]+hide*(skin*(1+.18*scale))[..., None]
    base *= (1+.038*noise+.038*fold)[..., None]
    gy, gx = np.gradient(gaussian_filter(.13*noise+skin*.18*scale-.7*fat-.45*scorch, .68))
    n = np.stack((-gx, gy, np.ones_like(gx)), -1)
    normal = 127.5*(1+n/np.linalg.norm(n, axis=2, keepdims=True))
    packed = np.stack((244-17*fat, (148 if cooked else 68)+6*noise, 18*skin), -1)
    name = 'meat_fish_cooked' if cooked else 'meat_fish'
    for role, tile in [('base', base), ('normal', normal), ('packed', packed)]:
        data = np.rint(tile).clip(0, 255).astype('u1')
        target = HERE/f'{name}_{role}.png'
        tmp = target.with_suffix('.tmp.png')
        Image.fromarray(repair(data) if role == 'normal' else data).save(tmp)
        tmp.replace(target)
