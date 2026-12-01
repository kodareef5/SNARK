"""Compare two native captures and the replacement's distance levels."""
import json
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[6]
REVIEW = ROOT / 'var/parasaur'
OUT = REVIEW / 'review'
OUT.mkdir(parents=True, exist_ok=True)
PAPER = '#eceee8'
INK = '#263a35'


def font(size, bold=False):
    name = 'DejaVuSans-Bold.ttf' if bold else 'DejaVuSans.ttf'
    return ImageFont.truetype(name, size)


def label(im, x, y, text, size, bold=False):
    ImageDraw.Draw(im).text((x,y), text, font=font(size,bold), fill=INK)


def shot(im, path, x, y, w, h):
    with Image.open(path) as frame:
        im.paste(frame.resize((w,h),Image.Resampling.LANCZOS),(x,y))


def sheet(name, title, cols):
    w, h = 662, 388
    im = Image.new('RGB',(2*w+56,2*h+180),PAPER)
    label(im,18,12,title,30,True)
    for i,(title,detail,files) in enumerate(cols):
        x = 18+i*(w+18)
        label(im,x,65,title,22,True)
        label(im,x,98,detail,16)
        for n,file in enumerate(files):
            shot(im,file,x,137+n*(h+12),w,h)
    im.save(OUT/name,quality=94,subsampling=0)


before = REVIEW/'before'
current = REVIEW/'views'
sheet('01-before-and-after.jpg','Parasaurolophus  /  head and silhouette',[
    ('Previous animal','Shipped mesh and its wild colors',[before/'profile.png',before/'face.png']),
    ('Replacement','Original Sketchfab paint and refitted game rig',[current/'profile.png',current/'face.png']),
])
sheet('02-body-and-tack.jpg','Parasaurolophus  /  surface and equipment',[
    ('Bare animal','Standing idle',[current/'quarter.png',current/'crest.png']),
    ('Saddled animal','Trail saddle fitted to the rib cage',[current/'saddle.png',current/'tack.png']),
])
im = Image.new('RGB',(1436,805),PAPER)
label(im,18,12,'Parasaurolophus  /  distance meshes',30,True)
label(im,18,59,'The same pose and camera show which details survive each reduction.',17)
for i,level in enumerate(json.loads((current/'levels.json').read_text())):
    x = 18 + (i%4)*353
    y = 108 + (i//4)*326
    label(im,x,y,f'LOD {i}',21,True)
    label(im,x,y+33,f'{level["triangles"]:,} triangles  ·  '+('textured' if level['textured'] else 'vertex color'),15)
    shot(im,current/f'level-{i}.png',x,y+64,341,200)
im.save(OUT/'03-distance-meshes.jpg',quality=93,subsampling=0)
