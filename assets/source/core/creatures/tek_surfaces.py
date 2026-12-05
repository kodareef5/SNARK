"""Build the six dye circuits and machined relief for an original Tek herbivore."""
from pathlib import Path
import argparse

import numpy as np
from PIL import Image

CELL = 256
# Index, substrate colour, roughness, metalness, and inherited pigment channel.
FINISH = [
    ((114,127,134),.43,.87,-1), ((132,144,150),.34,.39,0), ((93,104,111),.47,.82,2),
    ((120,143,148),.33,.68,3), ((148,160,162),.28,.92,-1), ((163,168,171),.21,.96,-1),
    ((175,122,78),.36,.91,5), ((43,48,51),.68,.07,-1), ((70,78,80),.58,.64,-1),
    ((154,151,139),.49,.47,1), ((57,62,64),.74,.08,-1), ((32,37,40),.58,.39,-1),
    ((138,145,143),.35,.51,1), ((119,133,138),.48,.81,-1), ((130,140,145),.30,.91,-1),
    ((32,55,64),.13,.04,-1),
]


def byte(a):
    return np.asarray(np.clip(np.rint(a),0,255), dtype=np.uint8)


def tile(i):
    rgb,r,m,dye=FINISH[i]
    rng=np.random.default_rng(4730+i)
    y,x=(np.indices((CELL,CELL))+.5)/CELL
    noise=np.asarray(Image.fromarray(rng.random((14,14)).astype('float32')).resize((CELL,CELL),Image.Resampling.BICUBIC))-.5
    dust=rng.random(x.shape)-.5
    line=lambda p,w: np.exp(-(p/w)**2)
    edge=np.minimum.reduce((x,y,1-x,1-y))
    height=.00005*dust+.00012*noise
    metal=np.full_like(x,m)
    rough=r+.055*noise+.014*dust
    ao=np.full_like(x,.98)
    color=np.array(rgb,dtype=float)*(1+(.044*noise+.016*dust)[...,None])
    mask=np.full_like(x,.73 if dye>=0 else 0)
    machining=np.sin((x*.09+y)*np.pi*194+noise)*.64+np.sin(y*np.pi*302)*.13
    if m>.6:
        rough+=machining*.058
        height+=machining*.00012
        color+=machining[...,None]*2.2
    if i in (1,2,3,9,12):
        lip=line(edge-.094,.005)
        seam=line(edge-.085,.004)
        for cx,cy in ((.135,.14),(.85,.85)):
            radius=np.hypot(x-cx,y-cy)
            socket=np.maximum.reduce([abs((x-cx)*np.cos(a)+(y-cy)*np.sin(a)) for a in (0,np.pi/3,-np.pi/3)])
            seam+=line(radius-.020,.004)+.9*(socket<.008)
            lip+=.8*line(radius-.027,.004)
        grime=np.clip(.15+noise+np.maximum(.0,.14-edge)*3,0,.8)
        wear=np.clip((noise*.32+dust*.11+line(edge-.074,.010)-.81)*4,0,1)
        height+=.00045*lip-.0019*seam-.00035*wear
        ao-=.25*seam+.065*grime
        rough+=.11*grime-.08*wear
        metal=metal*(1-wear)+.92*wear
        color=color*(1-.45*seam[...,None])+4*lip[...,None]+20*wear[...,None]
        mask*=1-np.maximum(wear,np.clip(seam,0,1)*.72)
    if i in (7,8,10,13):
        band=(x*9+y*(2 if i==8 else -1))%1
        slot=np.clip((.39-abs(band-.5))*18,0,1)*np.clip((edge-.065)*36,0,1)
        height-=.0016*slot
        rough+=.1*slot
        ao-=.3*slot
        color*=1-.44*slot[...,None]
    if i==9:
        mark=((y>.18)&(y<.235)&(x>.17)&(x<.69)&(((x*12-y*3)%1)>.42))
        color[mark]=[167,127,66]
        rough[mark]=.5
        mask[mark]=0
    if i==14:
        height+=.00048*np.sin(np.hypot(x-.5,y-.5)*397)
    if i==15:
        height*=.04
        rough=.095+.018*noise
        color+=np.clip(.3-np.hypot(x-.52,y-.47),0,1)[...,None]*25
    masks=np.zeros((*x.shape,6))
    if dye>=0:
        masks[:,:,dye]=mask
    dx=(np.roll(height,-1,axis=1)-np.roll(height,1,axis=1))*CELL*.50
    dy=(np.roll(height,-1,axis=0)-np.roll(height,1,axis=0))*CELL*.50
    normal=np.stack((-dx,dy,np.ones_like(dx)),axis=2)
    normal/=np.linalg.norm(normal,axis=2,keepdims=True)
    return dict(base=byte(color), normal=byte((normal+1)*127.5), mro=byte(np.stack((ao,rough,metal),axis=2)*255),
                mask=byte(masks[:,:,:3]*255),mask2=byte(masks[:,:,3:]*255),height=np.uint16(np.clip(.54+height*120,0,1)*65535))


def build(folder):
    folder.mkdir(parents=True,exist_ok=True)
    tiles=[tile(i) for i in range(16)]
    for channel in tiles[0]:
        atlas=np.concatenate([np.concatenate([t[channel] for t in tiles[i:i+4]],axis=1) for i in range(0,16,4)],axis=0)
        Image.fromarray(atlas).save(folder/f'shell_{channel}.png')
    y,x=(np.indices((128,128))+.5)/128
    outline=np.minimum.reduce((x,y,1-x,1-y))
    rim=np.clip((outline-.082)*22,0,1)
    ring=np.exp(-((np.hypot(x-.50,y-.49)-.26)/.018)**2)
    lamp=(104+rim*(62+45*ring+16*np.cos(49*y)**2))
    rgb=byte(np.stack((lamp*.96,lamp,lamp*1.01),axis=2))
    Image.fromarray(rgb).save(folder/'lamp_base.png')
    Image.fromarray(byte(np.stack((.98-.18*(1-rim),.095+.085*(1-rim),.03+.16*(1-rim)),axis=2)*255)).save(folder/'lamp_mro.png')
    masks=np.zeros((*x.shape,3),dtype=np.uint8)
    Image.fromarray(masks).save(folder/'lamp_mask.png')
    masks[:,:,1]=byte(rim*245)
    Image.fromarray(masks).save(folder/'lamp_mask2.png')
    a,b=(x*4)%1,(y*4)%1
    scar=np.exp(-((a-.34-.43*b)/.028)**2)*np.maximum(0,1-abs((b-.52)/.22))
    dirt=np.exp(-((a-.69+.04*np.sin(7*b))/.09)**2-((b-.52)/.25)**2)
    for name,shade,alpha in [('hurt',(108,94,83),scar),('decay',(73,65,51),dirt*(scar<.002))]:
        layer=np.zeros((*x.shape,4),dtype=np.uint8)
        layer[:,:,:3]=shade
        layer[:,:,3]=byte(alpha*228)
        Image.fromarray(layer).save(folder/f'shell_{name}.png')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('species',choices=['tek_stego','tek_trike'])
    build(Path(__file__).resolve().parent/parser.parse_args().species/'tex')
