"""Bake rolled enamel, castings and chased club edges into a padded trim atlas."""
from pathlib import Path
import numpy as np
from PIL import Image

out = Path(__file__).resolve().parent
side = 1024
y,x = (np.indices((side//2,side//4))+.5) / np.array([side//2,side//4])[:,None,None]
rng = np.random.default_rng(97503)
base = np.zeros((side,side,3),np.uint8)
packed = np.zeros_like(base)
masks = np.zeros_like(base)
relief = np.zeros((side,side))
finishes = [
    ((132,117,93),.48,.04), ((63,72,78),.60,.75), ((134,146,152),.34,.96), ((37,41,42),.83,.02),
    ((167,113,59),.36,.88), ((26,53,59),.13,.015), ((44,46,43),.80,.01), ((169,163,143),.30,.94),
]
for i,(color,rough,metal) in enumerate(finishes):
    rows,cols = slice((i//4)*512,(1+i//4)*512),slice((i%4)*256,(1+i%4)*256)
    noise = rng.normal(0,1,x.shape)
    brush = rng.normal(0,1,(len(y),1)) + .31*noise
    rim = np.minimum.reduce([x,1-x,1.6*y,1.6*(1-y)])
    patch = (1+np.sin(19*x+3*y)*np.cos(23*y-4*x))*.5
    wear = np.clip(1-rim/.082,0,1)*patch
    groove = np.exp(-((rim-.075)/.008)**2)
    grain = .13*brush if i in (2,4,7) else .07*noise
    height = grain - 2*groove
    color = np.array(color)[None,None,:] + (grain*11-groove*13)[:,:,None]
    if i in (0,7):
        seam = np.exp(-((x-.205-.12*np.clip(4*(y-.46),0,1))/.006)**2) * (y>.17)*(y<.81)
        relief_mark = .85*np.exp(-((y-.84)/.019)**4)*(x>.49)*(x<.82)
        relief_mark *= ((x*17+y*4)%1>.32)
        color *= (1-.37*seam-.29*relief_mark)[:,:,None]
        height -= 1.15*seam + .25*relief_mark
        rough = rough + groove*.10+seam*.11
    if i==1:
        height += .09*noise
    if i in (0,2,4,7):
        color += (wear*(46 if i==0 else 26))[:,:,None]
    if i==6:
        knurl = np.minimum(np.abs(np.sin(16*np.pi*(x+y))),np.abs(np.sin(16*np.pi*(x-y))))
        height += knurl*1.7
        color += knurl[:,:,None]*11
    if i==5:
        height *= .035
        color = np.array(finishes[i][0])[None,None,:] * (.86+.11*y+.06*np.cos(x*np.pi))[:,:,None]
    base[rows,cols] = np.clip(color,0,255)
    packed[rows,cols] = np.clip(255*np.stack([.99-.22*groove, rough+.036*grain-.12*wear,
                                               metal+(.85*wear if i==0 else 0)*np.ones_like(x)],axis=2),0,255)
    relief[rows,cols] = height
    if i in (0,1,4):
        masks[rows,cols,{0:0,1:1,4:2}[i]] = np.clip(225*(1-wear),0,255)
dx = (np.roll(relief,-1,axis=1)-np.roll(relief,1,axis=1))*.39
dy = (np.roll(relief,-1,axis=0)-np.roll(relief,1,axis=0))*.39
normal = np.stack([-dx,dy,np.ones_like(dx)],axis=2)
normal /= np.linalg.norm(normal,axis=2)[:,:,None]
for name,data in [('shell_base',base),('shell_packed',packed),('shell_mask',masks),
                  ('shell_normal',np.rint((normal+1)*127.5).astype(np.uint8)),
                  ('shell_height',np.rint((relief-relief.min())/np.ptp(relief)*65535).astype(np.uint16))]:
    Image.fromarray(data).save(out/(name+'.png'))
