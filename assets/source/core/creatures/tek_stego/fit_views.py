"""Compare the accepted surface with the game renderer through matched cameras."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw
from embreex.rtcore_scene import EmbreeScene
from embreex.mesh_construction import TriangleMesh

HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'scan_refit'))
sys.path.insert(0,str(HERE))
from plate_views import Camera, Surface, SCAN_SHA, card, sheet
from bake import interp, unit
from bake_paint import pixels
from source import read_glb
from review import pair, raster, gait_sheet
from review_surface import camera, posed


def references(config, corrected, scan, out):
    with scan.open('rb') as f:
        if hashlib.file_digest(f,'sha256').hexdigest() != SCAN_SHA:
            raise ValueError('Unexpected Stego scan digest')
    maps = {key:np.asarray(Image.open(io.BytesIO(value)).convert('RGB'))
            for key,value in read_glb(scan)['images'].items()}
    with np.load(corrected,allow_pickle=False) as file:
        surface = Surface(file)
    for shot in config['shots']:
        name = shot['name']
        if name not in config['auditViews']:
            continue
        size = 880,580
        width,height = np.array(size)*2
        eye,rays,_ = camera(shot,.56,width,height)
        centre = np.asarray(shot['centre'])
        shade = Camera(tuple(unit(eye-centre)),[centre[None]],size)
        img = np.tile(np.array([194,201,204],'u1'),(len(rays),1))
        for start in range(0,len(rays),65536):
            sl = slice(start,start+65536)
            ray = rays[sl]
            result = surface.scene.run(np.broadcast_to(eye,ray.shape).copy(),ray,output=1)
            hit = result['primID'] >= 0
            u,v = result['u'][hit],result['v'][hit]
            bary = np.column_stack([1-u-v,u,v])
            corners = surface.tri[result['primID'][hit]]
            normal = unit(interp(surface.normals[corners],bary))
            img[sl][hit] = pixels(shade.textured(surface,corners,bary,normal,maps))
        Image.fromarray(img.reshape(height,width,3)).resize(size,Image.Resampling.LANCZOS).save(out/(name+'-scan.png'))


def silhouette(points, faces, bounds, heat=None):
    low,high = bounds
    scale = 115
    width,height = np.ceil((high-low)*scale).astype(int)
    y,z = np.indices((height,width),'f4')
    origins = np.column_stack([np.full(width*height,4,'f4'),
                               high[1]-(y.ravel()+.5)/scale,low[0]+(z.ravel()+.5)/scale]).astype('f4')
    rays = np.zeros_like(origins)
    rays[:,0] = -1
    scene = EmbreeScene()
    model = TriangleMesh(scene,points.astype('f4'),faces.astype('i4'))
    res = scene.run(origins,rays,output=1)
    seen = res['primID']>=0
    dot = unit(res['Ng'][seen]) @ unit(np.array([.85,.75,.24]))
    colour = np.tile([148,163,166],(len(dot),1))
    if heat is not None:
        t = np.clip(heat[res['primID'][seen]]/.10,0,1)[:,None]
        colour = (1-t)*[63,145,159] + t*[238,107,54]
    img = Image.new('RGB',(width,height),(245,246,245))
    grid = ImageDraw.Draw(img)
    for axis in np.arange(np.ceil(low[0]),high[0]):
        x = (axis-low[0])*scale
        grid.line([(x,0),(x,height)],fill=(215,220,220))
    for level in np.arange(np.ceil(low[1]),high[1]):
        y = (high[1]-level)*scale
        grid.line([(0,y),(width,y)],fill=(215,220,220))
    rgb = np.asarray(img).copy().reshape(-1,3)
    rgb[seen] = np.clip(colour*(.63+.39*np.clip(dot,0,1)[:,None]),0,255).astype('u1')
    return Image.fromarray(rgb.reshape(height,width,3))


def distortion(reference, moved, faces):
    ratios = np.zeros(len(faces),'f4')
    for a,b in ((0,1),(1,2),(2,0)):
        old = np.linalg.norm(reference[faces[:,a]]-reference[faces[:,b]],axis=1)
        new = np.linalg.norm(moved[faces[:,a]]-moved[faces[:,b]],axis=1)
        ratios = np.maximum(ratios,np.abs(np.divide(new-old,old,out=np.zeros_like(old),where=old>.001)))
    return ratios


def deformation(fit, review, shots, dest):
    def pose(name):
        return np.asarray(next(s for s in shots['shots'] if s['name']==name)['matrices']).reshape(-1,3,4)
    with np.load(fit/'high.npz',allow_pickle=False) as data:
        scan,bind,faces = data['scan'],data['points'],data['tri']
        walk = posed(bind,data['joints'],data['weights'],pose('walk'))
    def read(file,kind,width):
        return np.fromfile(review/file,kind).reshape(-1,width)
    low = read('rest.f32','f4',3)
    low_idle = posed(low,read('joints.u8','u1',4),read('weights.f32','f4',4),pose('profile'))
    low_faces = read('tri.u32','u4',3)
    strain = distortion(scan,walk,faces)
    regions = np.array([[p.min(0)[[2,1]],p.max(0)[[2,1]]] for p in (scan,bind,walk,low_idle)])
    bounds = regions[:,0].min(0)-.22,regions[:,1].max(0)+.22
    rows = [('Accepted corrected scan',scan,faces,None),
            ('Fitted high in bind pose',bind,faces,None),
            ('Game L0 in Hardened idle, frame 0',low_idle,low_faces,None),
            ('Fitted high in Hardened walk, frame 15',walk,faces,None),
            ('Triangle edge strain in walk · teal 0%, orange 10% or more',walk,faces,strain)]
    sheet([[card(silhouette(p,f,bounds,h),title+'   /   1 m grid')] for title,p,f,h in rows],dest/'deform.jpg')


def packed(fit,out,dest,config):
    shots = json.loads((out/'shots.json').read_text())
    size = shots['width'],shots['height']
    for name in config['auditViews']:
        scan = Image.open(out/(name+'-scan.png')).convert('RGB')
        game = raster(out,name,size)
        pair(dest/(name+'.jpg'),scan,game,('Accepted corrected scan   /   '+name,'Game L0   /   Hardened idle, frame 0'))
    walk = next(s for s in shots['shots'] if s['name']=='walk')
    gait_sheet(out,walk,size)
    (dest/'walk.jpg').write_bytes((out/'walk-frames.jpg').read_bytes())
    rows = [[card(raster(out,'day-'+name,size),'Day   /   '+name),card(raster(out,'night-'+name,size),'Night   /   '+name)]
            for name in config['glassShots']]
    sheet(rows,dest/'plates-day-night.jpg')
    card(raster(out,'ridden',size),'Rider and Stego saddle   /   game idle').save(dest/'ridden.jpg',quality=95,subsampling=0)
    deformation(fit,out,shots,dest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fit',type=Path,default=Path('var/tek-stego-fit'))
    parser.add_argument('--corrected',type=Path,default=Path('var/tek-stego-plates/corrected.npz'))
    parser.add_argument('--scan',type=Path,default=(Path(__file__).resolve().parents[5] / 'var/tek-scans/tek_stego.glb'))
    parser.add_argument('--dest',type=Path,default=HERE/'ref/review')
    parser.add_argument('--only',choices=['scan','game'])
    args = parser.parse_args()
    review = args.fit/'review'
    review.mkdir(parents=True,exist_ok=True)
    args.dest.mkdir(parents=True,exist_ok=True)
    config = json.loads((HERE/'review.json').read_text())
    if args.only != 'game':
        references(config,args.corrected,args.scan,review)
    if args.only != 'scan':
        packed(args.fit,review,args.dest,config)


if __name__ == '__main__':
    main()
