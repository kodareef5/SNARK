import { expect, test } from "bun:test";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { artModule } from "../../tools/art/source.ts";
import { artTest } from "../fixtures/needs-art.ts";

const { ClearanceMesh } = await artModule("core/creatures/scan_refit/clearance.ts");

const python = process.env.SNARK_ART_PYTHON ?? join(homedir(), ".venvs/snark-art/bin/python");
const artPythonTest = Bun.which(python) ? artTest : test.skip;
const stego = resolve(import.meta.dir, "../../assets/source/core/creatures/tek_stego");

function measure(source: string) {
  const setup = `
import sys, json
from pathlib import Path
import numpy as np
sys.path.insert(0, ${JSON.stringify(stego)})
def report(*items):
    print(json.dumps(items, default=lambda v: v.tolist()))
`;
  const run = Bun.spawnSync([python, "-I", "-B", "-c", setup + source]);
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  return JSON.parse(run.stdout.toString());
}

test("plate and armour triangles retain their exact distance as they move", () => {
  const face = (xyz: number[]) => new ClearanceMesh(xyz, [0, 1, 2]);
  const back = face([-1, 0, -1, 1, 0, -1, 0, 0, 1]);
  const plate = face([0, -1, 0, 0, 1, 0, .1, 1, 0]);
  expect(back.distance(plate)).toBe(0);
  plate.pose([1, 0, 0, 0, 0, 1, 0, 1.05, 0, 0, 1, 0]);
  expect(back.distance(plate)).toBeCloseTo(.05, 10);
  back.deform([-1, .06, -1, 1, .06, -1, 0, .06, 1]);
  expect(back.distance(plate)).toBe(0);
  const edge = face([-1, 0, 0, 1, 0, 0, 0, -1, 0]);
  expect(edge.distance(face([0, -.1, .2, 0, 1, .2, 0, .5, .4]))).toBeCloseTo(.2, 10);
  const small = face([0, 0, 0, .4, 0, 0, 0, .4, 0]);
  expect(small.distance(face([.8, .8, 0, 0, 1, 0, 1, 0, 0]))).toBeCloseTo(.6 / Math.sqrt(2), 10);
});

test("rays distinguish an air pocket from the inside of a sloping shingle", () => {
  const layers = new ClearanceMesh(
    [-1, .04, -1, 1, .04, -1, 0, .04, 1, -1, .09, -1, 1, .09, -1, 0, .09, 1], [0, 1, 2, 5, 4, 3]);
  expect(layers.ray([0, 1, 0], [0, -1, 0]).distance).toBeCloseTo(.91, 10);
  expect(layers.ray([0, 0, 0], [0, 1, 0]).facing).toBeLessThan(0);
  expect(layers.ray([0, .06, 0], [0, 1, 0]).facing).toBeGreaterThan(0);
  const back = new ClearanceMesh([-1, -1, -1, 0, 0, 1, 1, 1, -1], [0, 1, 2]);
  const pad = new ClearanceMesh([-.1, -.14, 0, 0, -.04, .1, .1, .06, 0], [0, 1, 2]);
  for (const p of pad.triangle(0)) {
    expect(back.ray(p, [0, 1, 0]).facing).toBeGreaterThan(0);
    expect(back.ray(p, [0, 1, 0]).distance).toBeCloseTo(.04, 10);
  }
  expect(back.distance(pad)).toBeCloseTo(.04 / Math.sqrt(2), 10);
});

artPythonTest("armour repairs follow the crown and join split texture edges", () => {
  const [cut, shingle, closed, strip] = measure(`
from plate_back import carry_shingles, conform_corners, split_surface, stitch_paths
attr = np.zeros((3, 8), 'f4')
attr[:, :3] = [[-1, 0, 0], [1, 0, 0], [1, 1, 0]]
attr[:, 5] = 1
attr[:, 6:] = [[0, 0], [1, 0], [1, 1]]
v, inside, a, outside, b = split_surface(attr, np.array([[0,1,2]]), np.array([18]), attr[:,0], (0,0))
cut = [len(inside)+len(outside), np.unique(np.r_[a,b]), v[3:,6:], len(np.intersect1d(inside,outside))]
data = np.zeros((4, 8), 'f4')
origin, tangent = np.array([.354,.238,-.032]), np.array([0,.5,1.])
data[:3,:3] = [origin, origin+tangent*1e-5, origin-tangent*1e-5]
data[:3,3:6] = np.array([0,1,-.5])/np.sqrt(1.25)
data[3,:6] = [-.48,.21,-.008,0,1,0]
data[:,6:] = [[.11,.18],[.12,.19],[.10,.17],[.44,.52]]
before = data.copy()
carry_shingles(data, -.00654)
along = data[1,:3]-data[2,:3]
shingle = [data[0,2]-before[0,2], np.max(abs(data[:,6:]-before[:,6:])),
           np.max(abs(data[3]-before[3])), abs(data[0,3:6]@along)/np.linalg.norm(along)]
data = np.zeros((5,8), 'f4')
data[:,:3] = [[0,0,0],[1,0,0],[0,1,0],[0,0,1],[.5,0,0]]
data[:,6:] = [[0,0],[1,0],[0,1],[0,1],[.9,.8]]
faces = np.array([[0,2,4],[4,2,1],[0,1,3],[0,3,2],[1,2,3]], 'i4')
data, faces, source = conform_corners(data,faces,np.arange(5))
_, welded = np.unique(data[:,:3],axis=0,return_inverse=True)
v = welded[faces]
edges = np.stack([v,np.roll(v,-1,axis=1)],axis=2).reshape(-1,2)
_, counts = np.unique(np.sort(edges,axis=1),axis=0,return_counts=True)
closed = [len(faces), source[-1], data[-1,6:], np.unique(counts)]
points = np.array([[0,0,0],[1,0,0],[2,0,0],[0,1,0],[.6,1,0],[1.2,1,0],[2,1,0]],'f4')
v = points[stitch_paths(points,np.arange(3),np.arange(3,7))]
report(cut, shingle, closed, [len(v), np.cross(v[:,1]-v[:,0],v[:,2]-v[:,0])[:,2].min()])
`);
  expect(cut).toEqual([3, [18], [[.5, 0], [.5, .5]], 2]);
  expect(shingle[0]).toBeGreaterThan(0);
  expect(shingle.slice(1, 3)).toEqual([0, 0]);
  expect(shingle[3]).toBeLessThan(.001);
  expect(closed).toEqual([6, 2, [.5, 0], [2]]);
  expect(strip[0]).toBe(5);
  expect(strip[1]).toBeGreaterThan(0);
});

artPythonTest("oblique cuts carry both source UV charts across an armour seam", () => {
  const [ring, cap, plane, uv] = measure(`
from plate_cuts import isolate, split_surface
corners = np.array([[-.4,0,-.07],[.4,0,-.07],[.4,0,.07],[-.4,0,.07],[0,1,0]],'f4')
points = corners[[[0,4,1],[1,4,2],[2,4,3],[3,4,0],[0,1,2],[0,2,3]]].reshape(-1,3)
tri = np.arange(len(points),dtype='i4').reshape(-1,3)
uv = np.arange(2*len(points),dtype='f4').reshape(-1,2)/(2*len(points))
scan = dict(points=points,tri=tri,normals=np.tile([0,1,0],(len(points),1)),uv=uv)
owner, cuts = isolate(scan,[dict(tip=0,search=[-1,1],plane=[0,.2,.1,.03])])
attr, body, source, parts, rims = split_surface(scan,cuts,owner)
ring, cap = rims[0]
error = 0.
for faces, sources in [(body,source),parts[0]]:
    for f,s in zip(faces,sources):
        weights = np.column_stack([attr[f,:3],np.ones(3)]) @ np.linalg.pinv(np.column_stack([points[tri[s]],np.ones(3)]))
        error = max(error,np.max(abs(attr[f,6:]-weights@uv[tri[s]])))
report(len(ring),len(cap),np.max(abs(ring[:,1]-.2-.1*ring[:,0]-.03*ring[:,2])),error)
`);
  expect([ring, cap]).toEqual([4, 2]);
  expect(plane).toBeLessThan(1e-7);
  expect(uv).toBeLessThan(1e-7);
});

artPythonTest("a swept plate stands outward from its sloping socket and replays its pad", () => {
  const [normal, plane, lean, crown, replay, centre, span, taper, inside, shift, trim] = measure(`
from build_plates import DorsalSurface, measure_axis, pad_geometry, place_casting, record_pad, unit
from plate_socket import tapered_pad, trim_casting
class Armour(DorsalSurface):
    def __init__(self): pass
    def height(self, points, allow_miss=False):
        x,z = points[:,0],points[:,2]
        return 1-.6*x+.45*z+np.where((x>.015)&(x<.025),.06,0)
rim = np.array([[-.02,0.,-.18],[.02,0.,-.18],[.02,0.,.18],[-.02,0.,.18]])
cap = np.array([[0,1,2],[0,2,3]])
donor = dict(points=np.vstack([rim,rim*.3+[.05,.2,-.4]]),tri=np.vstack([cap,cap+4]))
target = dict(base=[0.,.965,0.],scale=[.9,1.2,.85],mirror=True,turn=4,lean=12,side='left',normalRadius=[.08,.15])
armour = Armour()
p, seated, _, top = place_casting(donor,rim,cap,target,armour)
base = np.array(target['base'])
normal = armour.socket_normal(base,target['normalRadius'])
axis = measure_axis(p,top,base,normal,'left')
crown = np.linalg.norm(axis['crownM']-base)-1.2*np.linalg.norm([.05,.2,-.4])
ring = np.array([[-.07,1.,2.],[.07,.93,2.],[.07,1.03,2.2],[-.07,1.1,2.2]],'f4')
foot = dict(taper=.35,centre=[.025,.98,2.075])
bottom = pad_geometry(ring,foot)
replayed = pad_geometry(ring,record_pad(ring,bottom))
points = np.array([[-.06,.1,-.09],[.06,.1,-.09],[.06,.1,.09],[-.06,.1,.09]],'f4')
low = np.array([-.1,-.1,-.15])
allowed = np.zeros((68,84,101),bool)
allowed[31:48,35:54,30:68] = True
pad, data = tapered_pad(points,allowed,low,.003,.30)
ring2 = np.array([[0,0,0],[1,0,0],[0,0,1]],'f4')
p = np.vstack([ring2,[.2,.3,.2]]).astype('f4')
trimmed = trim_casting(p,ring2,np.array([[0,1,2]]),ring2+[0,.1,0])
report(np.max(abs(normal-unit(np.array([.6,1.,-.45])))),np.max(abs((seated-base)@normal)),
       axis['measuredLeanDegrees'],abs(crown),np.max(abs(replayed-bottom)),np.max(abs(bottom.mean(0)-foot['centre'])),
       np.max(abs(np.ptp(bottom,axis=0)-.35*np.ptp(ring,axis=0))),data['taper'],
       allowed[tuple(np.floor((pad-low)/.003).astype(int).T)].all(),pad[:,0].mean(),
       [np.max(abs(trimmed[-1]-p[-1])),np.max(abs(trimmed[:3,1]-.1008))])
`);
  expect(normal).toBeLessThan(.003);
  expect(plane).toBeLessThan(1e-6);
  expect(lean).toBeCloseTo(12, 3);
  expect(crown).toBeLessThan(1e-5);
  for (const error of [replay, centre, span]) expect(error).toBeLessThan(3e-7);
  expect(taper).toBeGreaterThanOrEqual(.3);
  expect(taper).toBeLessThan(1);
  expect(inside).toBe(true);
  expect(shift).toBeGreaterThan(0);
  expect(trim[0]).toBe(0);
  expect(trim[1]).toBeLessThan(1e-6);
});

artPythonTest("embedded maps and geometry round trip and classify glass, frames and circuits", () => {
  const [declared, encoded, attributes, images, replayed, regions] = measure(`
from io import BytesIO
from tempfile import TemporaryDirectory
from PIL import Image
from plate_glb import write_glb
from plate_regions import plate_regions
sys.path.insert(0,str(Path(sys.path[0]).parent/'scan_refit'))
from source import read_glb
mesh = dict(points=np.array([[0,0,0],[1,0,0],[0,2,0]],'f4'), normals=np.array([[0,0,1]]*3,'f4'),
            uv=np.array([[.25,1],[.5,.25],[.75,0]],'f4'),tri=np.array([[0,1,2]],'i4'))
images = {}
for role, colour in [('base','#123456'),('packed','#ffffff'),('normal','#8080ff')]:
    buf = BytesIO()
    Image.new('RGB',(3,5),colour).save(buf,'JPEG' if role=='base' else 'PNG')
    images[role] = buf.getvalue()
with TemporaryDirectory() as folder:
    path = Path(folder,'out.glb')
    write_glb(path,mesh,images)
    before = path.read_bytes()
    decoded = read_glb(path)
    write_glb(path,mesh,images)
    replayed = before==path.read_bytes()
pixels = np.array([[(0,65,95),(8,195,252)],[(64,65,74),(22,23,22)]],'u1')
png = BytesIO()
Image.fromarray(pixels).save(png,format='PNG')
centres = np.array([[0,.47],[0,.47],[.067,.39],[0,.47],[0,.47],[-.046,.391]])
xy = (centres[:,None,:]+[[0,0],[.0001,0],[0,.0001]]).reshape(-1,2)
uv = [[.25,.25],[.75,.25],[.75,.25],[.25,.75],[.25,.25],[.75,.25]]
scan = dict(tri=np.arange(18).reshape(-1,3),points=np.column_stack([xy,np.zeros(18)]).astype('f4'),
            images={'base':png.getvalue()},uv=np.repeat(uv,3,axis=0))
report(int.from_bytes(before[8:12],'little'),len(before),[np.max(abs(decoded[k]-v)) for k,v in mesh.items()],
       images==decoded['images'],replayed,plate_regions(scan,[1,1,1,1,-1,1]))
`);
  expect(declared).toBe(encoded);
  expect(attributes).toEqual([0, 0, 0, 0]);
  expect(images).toBe(true);
  expect(replayed).toBe(true);
  expect(regions).toEqual([3, 3, 4, 0, 255, 0]);
});

artPythonTest("matched review cameras preserve crop, depth and normal-map handedness", () => {
  const [centres, widths, normals, right, up, glow] = measure(`
from plate_views import Camera, SIDE, SOCKETS, TOP, Surface, mapped_normal
centres, widths = [], []
for _,centre,width in SOCKETS:
    cam = Camera((-.75,1.3,.15),[np.array([centre])],(740,345),width_m=width)
    centres.append(cam.centre)
    widths.append(cam.width/cam.scale-width)
p = np.array([[[0,0,0],[1,0,0],[0,1,0]]],'f4')
uv = np.array([[[0,0],[1,0],[0,1]]],'f4')
normals = []
for sign in [1,-1]:
    if sign<0: uv[:,:,1] = 1-uv[:,:,1]
    normals.append(mapped_normal(p,uv,np.array([[0,0,1]],'f4'),np.array([[.5,1,.5]],'f4'))[0])
points = np.array([[0,0,0],[0,0,1],[0,1,0],[-1,0,0],[-1,0,1],[-1,1,0]],'f4')
surface = Surface(dict(points=points,normals=np.tile(SIDE,(6,1)),uv=np.zeros((6,2)),
                       tri=np.arange(6,dtype='i4').reshape(2,3),face_plate=np.array([0,1]),face_region=np.array([3,4])))
cam = Camera(SIDE,[points],(128,128))
glow = []
for focus in (0,1):
    r,g,b = cam.cast(surface,{},'region',focus).getpixel((32,90))
    glow.append(r>g*2 and b>g)
report(centres,widths,normals,cam.right[2],Camera(TOP,[points],(128,128)).up[0],glow)
`);
  const reference = [[.705382, 1.281840], [2.464017, .459565], [-2.818005, 1.365582]];
  reference.forEach((pair, i) => pair.forEach((value, j) => expect(centres[i][j]).toBeCloseTo(value, 5)));
  expect(Math.max(...widths.map(Math.abs))).toBeLessThan(1e-10);
  expect(normals).toEqual([[0, -1, 0], [0, 1, 0]]);
  expect(right).toBeGreaterThan(.99);
  expect(up).toBeGreaterThan(.99);
  expect(glow).toEqual([false, true]);
});

artPythonTest("socket selection and cap seating follow the moving back between stations", () => {
  const [height, rim, cap, tiles, fit, burial] = measure(`
from motion_check import Back, IDENTITY, Mesh, MotionQueries, cap_samples, rim_samples, swept_body_faces
from plate_socket import finish_lift
queries = MotionQueries()
tri = np.array([[0,1,2]])
def mesh(points): return Mesh(queries,np.asarray(points),tri)
surface = mesh([[0.,0.,0.],[1.,0.,1.],[0.,1.,2.]])
back = Back(surface,np.array([[0.,0.,2.],[0.,0.,0.]]),np.array([1,0]))
pose = np.tile(IDENTITY,(2,1,1))
pose[1,1,3] = .4
back.pose(pose)
armour = mesh([[-1,0,-1],[1,0,-1],[0,0,1]])
rim = rim_samples(np.array([[-.1,-.02,0],[.1,.02,0],[0,-.02,.1]]),tri)
depth = armour.depth(rim,np.array([0.,1,0]))
cap = cap_samples(np.array([[-.1,.15,0],[.1,.14,0],[0,.15,.1]]),tri)
ventral = armour.depth(cap,np.array([0.,-1,0]),reach=8.)
boxes = np.array([[1.,0.,0.],[3.,0.,0.]])
poses = np.tile(IDENTITY,(2,2,1,1))
poses[1,1,0,3] = -.9
tiles = swept_body_faces(boxes,boxes+.05,np.array([[0.,0.,.25],[0.,0.,-.25]]),np.array([1,1]),
                         [0],poses,[np.array([[.1,.01,.01]])],.2)
slope = mesh([[-1.,-.3,-1.],[0.,.2,1.],[1.,.7,-1.]])
skin = Back(slope,np.array([[0.,0.,1.],[0.,0.,-1.]]),np.array([0,0]))
pad = np.array([[-.05,.045,-.05],[0.,.07,.05],[.05,.095,-.05]],'f4')
poses = np.tile(IDENTITY,(2,1,1,1))
poses[1,0,1,3] = -.04
fitted, result = finish_lift(pad,tri,skin,[0],poses,[0,1],IDENTITY[None].copy(),.03)
report(surface.posed[:,1],[len(rim),np.max(abs(depth+rim[:,1])),depth.min()],
       [len(cap),np.max(abs(ventral-cap[:,1]))],tiles[0],fitted[1,1],result['minimumCapClearanceM'])
`);
  expect(height).toEqual([0, .2, 1.4]);
  expect(rim[0]).toBeGreaterThan(3);
  expect(rim[1]).toBeLessThan(1e-12);
  expect(rim[2]).toBeLessThan(0);
  expect(cap[0]).toBeGreaterThan(3);
  expect(cap[1]).toBeLessThan(1e-12);
  expect(tiles).toEqual([true, false]);
  expect(Math.abs(fit - (.16 - .03 * Math.sqrt(1.25)))).toBeLessThan(.0004);
  expect(burial).toBeGreaterThanOrEqual(.03);
  expect(burial).toBeLessThan(.0304);
});

artPythonTest("the clearance bound detects a mid-frame crest strike and shared parent motion", () => {
  const [atKeys, extra, bound, closest, frames, end, relative, speed] = measure(`
from scipy.spatial.transform import Rotation
from motion_check import Back, Mesh, MotionQueries, certify_crest, intervals, motion_levers
queries = MotionQueries()
tri = np.array([[0,1,2]])
plate = Mesh(queries,np.array([[.72,-.10,.01],[.75,.10,-.015],[.80,-.02,.10]]),tri)
skin = Mesh(queries,np.array([[.45,0,-.30],[1.1,0,-.30],[.7,0,.50]]),tri)
crest = Back(skin,np.array([[0.,0,1.],[0,0,-1.]]),np.array([0,0]))
keys = np.tile([0.,0,0,1.],(2,2,1))
keys[:,1] = Rotation.from_rotvec([[0,0,-40.],[0,0,40.]],degrees=True).as_quat()
clip = dict(frames=2,loop=False,rot=keys)
parents,rest = np.array([-1,0]),np.zeros((2,3))
_, poses, _ = intervals(clip,rest,parents,1)
gaps = []
for pose in poses:
    plate.pose(pose[1])
    gaps.append(plate.distance(skin))
result = dict(stepsPerFrame=1,closestCrest=dict(metres=min(gaps)))
certify_crest(clip,[plate],[1],crest,parents,rest,result)
keys = np.tile([0.,0,0,1.],(2,4,1))
keys[:,1] = Rotation.from_rotvec([[0,0,0],[0,0,np.pi/2]]).as_quat()
parents = np.array([-1,0,1,1])
rest = np.array([[0.,0,0],[0,1,0],[1,1,0],[-1,1,0]])
frames, poses, speeds = intervals(dict(frames=2,loop=False,rot=keys),rest,parents,2)
arms = motion_levers([2,3],parents,rest,[.1,.1],[(0,1)])
report(min(gaps),result['extraCrestPoses'],result['crestIntervalLowerBoundM'],result['closestCrest']['metres'],
       frames,poses[2,2,:,:3]@rest[2]+poses[2,2,:,3],(speeds@arms.T).max(),speeds[:,1].max())
`);
  expect(atKeys).toBeGreaterThan(.3);
  expect(extra).toBeGreaterThan(0);
  expect(bound).toBe(0);
  expect(closest).toBe(0);
  expect(frames).toEqual([0, .5, 1]);
  expect(end[0]).toBeCloseTo(0, 10);
  expect(end[1]).toBeCloseTo(2, 10);
  expect(end[2]).toBeCloseTo(0, 10);
  expect(relative).toBe(0);
  expect(speed).toBeGreaterThan(Math.PI / 2);
});

test("the socket grid keeps solid interior and excludes an armour tile's sweep", async () => {
  const { SocketGrid } = await artModule("core/creatures/tek_stego/socket_grid.ts");
  const vertices = [-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1, -1, 1, -1, 1, 1, -1, 1, 1, 1, -1, 1, 1];
  const tile = new ClearanceMesh(vertices, [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6]);
  const grid = new SocketGrid([-.35, -.2, -.2], .1, [7, 15, 5]);
  grid.measureRest(tile);
  const cell = (x: number, y: number, z: number) => (x * 15 + y) * 5 + z;
  expect(grid.interior[cell(2, 6, 3)]).toBe(1);
  expect(grid.interior[cell(2, 1, 3)]).toBe(0);
  expect(grid.interior[cell(2, 13, 3)]).toBe(0);
  grid.accumulate(tile);
  tile.pose([1, 0, 0, 0, 0, 1, 0, -.21, 0, 0, 1, 0]);
  grid.accumulate(tile);
  expect(grid.roof[3 * 7 + 2]).toBeCloseTo(.79, 10);
  expect(grid.occupied[cell(2, 9, 3)]).toBe(1);
  expect(grid.occupied[cell(2, 6, 3)]).toBe(0);
});

artPythonTest("a moving carrier contributes to the plate distance bound between keys", () => {
  const [bare, layered, one] = measure(`
from fitted_clearance import between_keys
from scipy.spatial.transform import Rotation
turns = Rotation.from_rotvec([[0.,0.,0.],[0.,0.,.2]]).as_quat().ravel()
track = dict(frames=2,loop=False,rot=turns)
channels = dict(byName={'walk':track,'idle':track,'attack':track},modes=[])
d = np.full((3,1), .4)
levers = np.array([[.5]])
one = dict(frames=1,loop=False,rot=[0.,0.,0.,1.])
report(between_keys('walk',d,channels,levers),between_keys('attack',d,channels,levers),
       between_keys('flinch',d[:1],dict(byName={'flinch':one},modes=[]),levers))
`);
  expect(bare).toBeCloseTo(.375, 3);
  expect(layered).toBeCloseTo(.35, 3);
  expect(one).toBeCloseTo(.4, 3);
});
