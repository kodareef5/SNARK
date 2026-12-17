"""Draw the sculpt's joint landmarks against the finished body from four sides."""
import json
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent.parent
sys.dont_write_bytecode = True
sys.path.insert(0,str(HERE))
from rig import landmarks

OUTPUT = HERE.parents[4]/'var/pitbull'


def sculpt():
    data = (HERE/'body.glb').read_bytes()
    end = 20+struct.unpack_from('<I',data,12)[0]
    doc = json.loads(data[20:end])
    blob = memoryview(data)[end+8:]

    def values(index,width):
        acc = doc['accessors'][index]
        view = doc['bufferViews'][acc['bufferView']]
        kind = {5123:'<u2',5125:'<u4',5126:'<f4'}[acc['componentType']]
        offset = view.get('byteOffset',0)+acc.get('byteOffset',0)
        return np.frombuffer(blob,kind,acc['count']*width,offset).reshape(-1,width)

    part = doc['meshes'][0]['primitives'][0]
    points = values(part['attributes']['POSITION'],3)[:,[0,2,1]].copy()
    points[:,1] *= -1
    return points,values(part['indices'],1).reshape(-1,3)


def projection(mesh,bones,axes,centre,scale,width,height):
    points,faces = mesh
    eye,right,up = np.array(axes)
    normal = np.cross(points[faces[:,1]]-points[faces[:,0]],points[faces[:,2]]-points[faces[:,0]])
    normal /= np.maximum(1.e-10,np.linalg.norm(normal,axis=1))[:,None]
    light = np.clip(.52+np.sum(normal*(.39*eye+.26*up-.1*right),axis=1),.20,1)
    depth = np.sum(points*eye,axis=1)[faces].mean(axis=1)

    def screen(p):
        d = np.asarray(p)-centre
        return np.round(np.stack((width/2+np.sum(d*right,axis=-1)*scale,
                                  height/2-np.sum(d*up,axis=-1)*scale),axis=-1)).astype(int)

    image = Image.new('RGB',(width,height),'#e4e9eb')
    draw = ImageDraw.Draw(image)
    polys = screen(points)[faces].reshape(-1,6).tolist()
    shades = (light[:,None]*[153,157,161]).astype(int).tolist()
    for i in depth.argsort():
        draw.polygon(polys[i],fill=tuple(shades[i]))
    for name,(head,tip,_) in sorted(bones.items(),key=lambda b: np.dot(b[1][0],eye)):
        x,y = screen(head)
        color = '#843c82' if name.endswith('_r') else '#087568' if name.endswith('_l') else '#96521d'
        draw.line([(x,y),tuple(screen(tip))],fill=color,width=2)
        draw.ellipse((x-2,y-2,x+2,y+2),fill='#fff3d1',outline=color)
    return image


def sheet():
    mesh = sculpt()
    bones = landmarks()
    page = Image.new('RGB',(1420,970),'#e4e9eb')
    draw = ImageDraw.Draw(page)
    panels = [
        ('Profile',((1,0,0),(0,1,0),(0,0,1)),(0,-.03,.315),865,(840,605),(0,30)),
        ('Front',((0,-1,0),(1,0,0),(0,0,1)),(.055,0,.32),640,(530,450),(850,30)),
        ('Top',((0,0,1),(0,1,0),(-1,0,0)),(.065,-.03,0),820,(840,330),(0,635)),
        ('Face',((.743,-.669,0),(.669,.743,0),(0,0,1)),(.12,-.35,.53),2030,(550,435),(850,504)),
    ]
    for title,axes,centre,scale,(w,h),(x,y) in panels:
        page.paste(projection(mesh,bones,axes,centre,scale,w,h),(x,y))
        draw.text((x+10,y+5),title,fill='#233741')
    draw.text((12,9),'Sculpt pose   |   Axial joints in ochre, left in green, right in plum',fill='#233741')
    page.save(OUTPUT/'bones.png')


if __name__=='__main__':
    sheet()
