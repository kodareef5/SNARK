"""Fieldstone refining hearth. Heights here are measured from the floor."""

import math
import random

from kit import Part, TILE, V, at, box, cylinder_between, loft, place, prism, ring

TILE.update(coals=.18, charcoal=.16, wrought=.16)
AXIS = (0, -.06)
PI = math.pi


def texel(index, u, v):
    return ((index % 2 + .018 + u*.964)/2, 1 - (index//2 + .038 + (1-v)*.924)/4)


class Hearth(Part):
    def face(self, idx, mat, uvs=None, **opts):
        if mat == "iron":
            mat = "wrought"
        if mat == "soot":
            mat = "masonry"
            uvs = [texel(7, .5 + .38*math.cos(i*math.tau/len(idx)), .5 + .38*math.sin(i*math.tau/len(idx))) for i in range(len(idx))]
        super().face(idx, mat, uvs, **opts)


def stone(p, front, back, tile, reveal=None):
    """A broken arris, a broad hand-cut face and a deep tail seated in the wall."""
    rng = p.rng
    centre = p.at @ (sum(front+back, V(0, 0, 0))/8)
    outline = []
    for corner, nxt in zip([(0,0),(1,0),(1,1),(0,1)], [(1,0),(1,1),(0,1),(0,0)]):
        for t in (rng.uniform(.047,.117), rng.uniform(.88,.956)):
            outline.append(tuple(a + (b-a)*t for a,b in zip(corner, nxt)))

    if max(v.z for v in front) < .14:
        outline = [(0,0),(1,0),(1,1),(0,1)]

    def sample(u, v, depth):
        def point(q):
            return q[0].lerp(q[1],u).lerp(q[3].lerp(q[2],u),v)
        return p.vert(point(front).lerp(point(back),depth))

    cap, edge, uv = [], [], []
    for u,v in outline:
        a = u + (.5-u)*rng.uniform(.07,.145)
        b = v + (.5-v)*rng.uniform(.1,.17)
        cap.append(sample(a, b, rng.uniform(-.006,.006)))
        edge.append(sample(u, v, min(.18, .015/(front[0]-back[0]).length)))

        uv.append(texel(tile, a, b))
    rear = [p.vert(v) for v in back]
    p.face(cap, "masonry", uvs=uv, inside=centre)
    p.face(rear, "soot", inside=centre)
    for i in range(len(outline)):
        j = (i+1)%len(outline)
        p.face([cap[i],cap[j],edge[j],edge[i]], "masonry",
               uvs=[uv[i],uv[j],texel(tile,*outline[j]),texel(tile,*outline[i])], inside=centre)
        # The return of each voussoir runs deep into the reveal, so its long UV axis runs inward.
        a, b = (i, j) if len(outline) == 4 else ((i+1)//2 % 4, (j+1)//2 % 4)
        verts = [edge[i],edge[j],rear[b]]
        if a != b:
            verts.append(rear[a])
        depth = (p.verts[rear[a]]-p.verts[edge[i]]).length
        span = (p.verts[edge[j]]-p.verts[edge[i]]).length
        shade = 6 if i == reveal else tile
        side_uv = [(.05,.15),(.05,.87),(.93,.87),(.93,.15)]
        if span > depth:
            side_uv = [(v,u) for u,v in side_uv]
        p.face(verts, "masonry", uvs=[texel(shade,u,v) for u,v in side_uv[:len(verts)]], inside=centre)


def circle(angle, radius, y):
    return V(radius*math.sin(angle), y, radius*math.cos(angle)+AXIS[1])


def courses(p):
    # The opening cuts right through the proud front courses to the flat smoke-blackened fireback.
    rng = p.rng
    gap = .845
    shell = [(0,.486),(.84,.474),(.94,.47)]
    loft(p, [[circle(gap + (math.tau-2*gap)*i/14, r, y) for i in range(15)] for y,r in shell], "soot")
    loft(p, [ring(AXIS,r,14,y) for y,r in ((.91,.466),(1.02,.415),(1.18,.249),(1.23,.175),(1.42,.167))], "soot")
    profile = [(0,.537),(.16,.532),(.32,.515),(.485,.513),(.65,.509),(.80,.507),(.936,.50),
               (1.034,.462),(1.147,.326),(1.235,.208),(1.332,.203),(1.416,.197)]
    for k, ((low,r0),(high,r1)) in enumerate(zip(profile,profile[1:])):
        open_wall = k < 6
        n = 8 if open_wall else (11 if k < 8 else 8 if k == 8 else 6)
        first = gap if open_wall else .40*k
        arc = math.tau - (2*gap if open_wall else 0)
        boundaries = [first + arc*(i+(rng.uniform(-.12,.12) + (-.18 if k%2 else .18) if 0<i<n else 0))/n for i in range(n+1)]
        for left,right in zip(boundaries,boundaries[1:]):
            a,b = left+.007,right-.007
            offset = rng.uniform(-.006,.006)

            def quad(delta):
                return [circle(u, r+delta, y) for u,r,y in
                        ((a,r0,low+.002),(b,r0,low+.002),(b,r1,high-.002),(a,r1,high-.002))]
            stone(p, quad(offset), quad(-.083), rng.choice([0,1,2,3,6] if k<9 else [1,3,6]))
    # Hoop iron below the taper and around the chimney.
    for y,r,h in ((.79,.515,.042),(1.225,.219,.034),(1.385,.207,.031)):
        loft(p,[ring(AXIS,rad,18,height) for rad,height in ((r-.02,y),(r,y+.003),(r,y+h-.003),(r-.02,y+h))],
             "iron",loop=True)
        for i in range(9):
            angle = math.tau*i/9
            if y < 1 and min(angle,math.tau-angle) < .86:
                continue
            rod(p,circle(angle,r-.009,y+h*.5),circle(angle,r+.007,y+h*.5),.0105,5)


def arch(p):
    # A continuous intrados behind the joints prevents light leaks between wedges.
    spring = .503
    def point(a, r, depth):
        return V(math.cos(a)*r, spring+math.sin(a)*r, depth)
    for i in range(11):
        a, b = PI*i/11, PI*(i+1)/11
        key = i == 5
        def wedge(f, cut, inner, outer):
            return [point(a+cut,inner,f),point(a+cut,outer,f),point(b-cut,outer,f),point(b-cut,inner,f)]
        loft(p,[wedge(f,0,.255,.408) for f in (.218,.535)],"soot")
        stone(p,wedge(.585 if key else p.rng.uniform(.555,.571),.008,.241 if key else .25,.449 if key else .418),
              wedge(.242,.004,.248,.404),4 if key else 5,6)
    for side in (-1,1):
        x = side*.334
        box(p,(x-.081,.12,.22),(x+.081,spring,.548),"soot")
        for k,(y,h) in enumerate(((.005,.148),(.158,.159),(.322,.179))):
            def jamb(f):
                return [V(x+dx,t,f) for dx,t in ((-.085,y),(.085,y),(.085,y+h),(-.085,y+h))]
            stone(p,jamb(.57+k*.004),jamb(.212),[2,3,4][k],6 if side > 0 else 2)
    for x in (-.127,.127):
        def sill(f):
            return [V(x+dx,y,f) for dx,y in ((-.127,0),(.127,0),(.127,.143),(-.127,.143))]
        stone(p,sill(.594),sill(.202),1)
    # The shoulders meet the arc of the outer stones and slope back to the neck of the furnace.
    for side in (-1,1):
        points = [(.002,.91,1.02),(.184,.854,1.004),(.312,.76,.962),(.422,.51,.884)]
        for k, (left,right) in enumerate(zip(points,points[1:])):
            x0,h0,t0 = left
            x1,h1,t1 = right
            def spandrel(f):
                return [V(x*side,y,f-.18*x) for x,y in ((x0,h0),(x1,h1),(x1,t1),(x0,t0))]
            stone(p,spandrel(.488),spandrel(.288),1 if k%2 else 3)


def rod(p,a,b,r=.012,sides=6,mat="iron"):
    cylinder_between(p,a,b,r,sides,mat)


def fuel(p,lit):
    heat = "coals" if lit else "charcoal"
    box(p,(-.252,.129,.215),(.252,.174,.572),"iron")
    box(p,(-.233,.174,.248),(.233,.208,.541),heat)
    for i in range(19):
        x = (i%6-2.5)*.076 + p.rng.uniform(-.012,.012)
        f = .504 - (i//6)*.068 + p.rng.uniform(-.012,.012)
        rad = p.rng.uniform(.034,.056)
        prism(p,(x,f),rad,5,.193,.214+rad*p.rng.uniform(.4,1.3),heat if i%4 else "soot",
              r1=rad*.59,phase=p.rng.random())
    for y in (.184,.265):
        box(p,(-.257,y,.55),(.257,y+.016,.57),"iron")
    for x in (-.212,-.107,0,.107,.212):
        rod(p,(x,.165,.563),(x,.307,.563),.011,5)
    # A billet pulled halfway forward, its cooler heel under the tongs.
    rod(p,(-.169,.301,.368),(.061,.308,.508),.028,6,heat)
    rod(p,(.051,.308,.502),(.175,.312,.576),.027)


def tools(p):
    # A pair of riveted forging tongs hung by the jaws from a turned hook.
    x, f = .462,.327
    rod(p,(.38,.762,.239),(x,.762,f),.023)
    rod(p,(x,.762,f),(x,.793,f+.014),.019)
    for s in (-1,1):
        d = f + s*.012
        path = [(x+s*.062,.073,d),(x+s*.043,.331,d),(x-s*.022,.667,d),
                (x-s*.045,.761,d),(x-s*.01,.804,d)]
        for a,b in zip(path,path[1:]):
            rod(p,a,b,.013)
    rod(p,(x,.554,f-.036),(x,.554,f+.036),.029,8)
    # The hooked poker hangs on a second peg beside the fire.
    rod(p,(-.381,.729,.236),(-.465,.729,.362),.017)
    rod(p,(-.465,.729,.362),(-.465,.759,.362),.016)
    ringpts = [V(-.464+.048*math.cos(i*PI/5),.69+.053*math.sin(i*PI/5),.33) for i in range(10)]
    for a,b in zip(ringpts,ringpts[1:]+ringpts[:1]):
        rod(p,a,b,.01,4)
    rod(p,(-.464,.644,.33),(-.489,.057,.397),.013)
    rod(p,(-.489,.057,.397),(-.537,.07,.409),.014)


def cowl(p):
    # Leave a bearing clearance between the stationary collar and the moving vanes.
    prism(p,AXIS,.183,16,1.41,1.444,"iron")
    prism(p,AXIS,.202,16,1.45,1.475,"iron")
    loft(p,[ring(AXIS,r,16,y) for y,r in ((1.605,.214),(1.626,.213),(1.67,.122),(1.68,.036))],"iron")
    prism(p,AXIS,.033,8,1.67,1.70,"iron")
    for i in range(12):
        a = i*math.tau/12
        def vane(t,y,r):
            return [circle(t+u,d,y) for u,d in ((0,r),(.025,r+.008),(.4,r-.043),(.39,r-.055))]
        loft(p,[vane(a,1.467,.193),vane(a+.16,1.537,.227),vane(a+.27,1.616,.202)],"iron")


def forge(lit):
    p = Hearth("forge_lit" if lit else "forge")
    p.rng = random.Random(5101)
    with at(p,place((0,-.85,0))):
        courses(p)
        arch(p)
        fuel(p,lit)
        tools(p)
        cowl(p)
    return p.build()


def forge_far(lit):
    # Preserve the recessed arch, poker, tongs and moving rotor as the surface falls back to flat colour.
    p = Part("forge_lit_LOD1" if lit else "forge_LOD1")
    with at(p,place((0,-.85,0))):
        loft(p, [[circle(.86+(math.tau-1.72)*i/12,r,y) for i in range(13)] for y,r in
                 ((0,.531),(.78,.503),(.94,.5))],"far_stone")
        loft(p,[ring(AXIS,r,12,y) for y,r in ((.91,.495),(1.04,.443),(1.23,.202),(1.44,.2))],"far_stone")
        prism(p,AXIS,.217,10,1.204,1.245,"far_iron")
        prism(p,AXIS,.22,10,1.451,1.637,"far_iron")
        prism(p,AXIS,.219,10,1.637,1.69,"far_stone",r1=.057)
        for x in (-.334,.334):
            box(p,(x-.082,0,.23),(x+.082,.502,.572),"far_stone")
            box(p,(x*1.38-.017,.048,.313),(x*1.38+.017,.772,.349),"far_iron")
        for i in range(9):
            a,b = PI*i/9,PI*(i+1)/9
            quad = ((a,.246),(a,.418),(b,.418),(b,.246))
            loft(p,[[V(r*math.cos(q),.502+r*math.sin(q),f) for q,r in quad] for f in (.22,.566)],
                 "far_stone" if i%2 else "far_clay")
        box(p,(-.267,0,.216),(.267,.173,.589),"far_stone")
        box(p,(-.232,.172,.261),(.232,.255,.54),"ember" if lit else "ash")
        box(p,(-.237,.203,.545),(.237,.232,.56),"far_iron")
    p.build(uv=False)

    p = Part("forge_lit_LOD2" if lit else "forge_LOD2")
    with at(p,place((0,-.85,0))):
        loft(p,[ring(AXIS,r,10,y) for y,r in ((0,.534),(.88,.503),(1.03,.453),(1.23,.207))],"far_stone")
        prism(p,AXIS,.201,8,1.21,1.441,"far_stone")
        prism(p,AXIS,.22,8,1.45,1.68,"far_iron")
        outline = [(-.416,0),(.416,0),(.416,.506),(.30,.78),(0,.931),(-.30,.78),(-.416,.506)]
        loft(p,[[V(x,y,f) for x,y in outline] for f in (.217,.57)],"far_clay")
        outline = [(-.247,.15),(.247,.15),(.247,.52),(.173,.68),(0,.753),(-.173,.68),(-.247,.52)]
        loft(p,[[V(x,y,f) for x,y in outline] for f in (.57,.579)],"far_iron")
        box(p,(-.21,.162,.576),(.21,.286,.59),"ember" if lit else "ash")
    return p.build(uv=False)
