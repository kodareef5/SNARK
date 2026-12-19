"""Machined parts in millimetres. The trigger palm is the origin, the guide points forward."""
import json
from math import cos, pi, sin
from pathlib import Path
import bpy
import bmesh

HERE = Path(__file__).resolve().parent
FIT = json.loads((HERE.parents[4]/'client/core/render/chainsaw.json').read_text())
BLACK, GUN, STEEL, SILVER, SHELL, EDGE, GRIP, VENT = range(8)
BRONZE, GOLD, DEEP, BLUE, GRAPHITE, ALLOY, CHROME, ARC = range(8, 16)
points, faces, finishes = [], [], []


def face(ids, shade):
    faces.append(tuple(ids))
    finishes.append(shade)


def loft(stations, shades, cap):
    n = len(stations[0])
    start = len(points)
    face(range(start, start+n), cap)
    for j, ring in enumerate(stations):
        at = len(points)
        points.extend((x*.001, -z*.001, y*.001) for x, y, z in ring)
        if j:
            for k in range(n):
                a, b = at+k, at+(k+1)%n
                face((a-n, b-n, b, a), shades[j-1])
    face(range(at+n-1, at-1, -1), cap)


def plate(a, b, outline, shade, rim=None, bevel=0):
    z0, y0 = (sum(v)/len(v) for v in zip(*outline))
    def ring(x, inset):
        return [(x, y+(y0-y)*inset, z+(z0-z)*inset) for z, y in outline]
    if bevel:
        trim = (b-a)*.2
        loft([ring(a, bevel), ring(a+trim, 0), ring(b-trim, 0), ring(b, bevel)], [rim, shade, rim], shade)
    else:
        loft([ring(a, 0), ring(b, 0)], [shade], shade)


def circle(z, y, radius, count):
    return [(z+radius*cos(i*2*pi/count), y+radius*sin(i*2*pi/count)) for i in range(count)]


def disc(a, b, z, y, r, shade, n=12):
    plate(a, b, circle(z, y, r, n), shade)


def case():
    plate(-72, 72, [(67,-35),(76,47),(122,91),(262,81),(378,50),(388,-36),(320,-83),(145,-86)], GUN, STEEL, .14)
    plate(-63, 63, [(81,36),(128,96),(213,104),(267,79),(235,54),(108,10)], SHELL, EDGE, .10)
    plate(-57, 57, [(86,-41),(130,-95),(285,-101),(339,-64),(262,-44)], BLACK, ALLOY, .13)
    for i in range(6):
        z = 135+i*13
        plate(-47, 47, [(z,93),(z+3,100),(z+11,101),(z+8,94)], VENT)
        plate(-37, 37, [(z+1,99),(z+2,102),(z+7,102),(z+7,100)], BLUE if i%2 else ARC)
    # Rear knuckle guard and canted trigger.
    plate(-24, 24, [(-32,-78),(-39,-53),(97,-56),(121,-84),(43,-91)], GRAPHITE, STEEL, .14)
    plate(-27, 27, [(-1,49),(7,71),(104,78),(94,31),(43,31)], GUN, EDGE, .14)
    plate(-17, 17, [(-30,-62),(-6,58),(31,46),(2,-65)], GRIP, BLACK, .18)
    plate(-10, 10, [(13,2),(42,32),(42,46),(12,23)], BRONZE, GOLD, .16)
    for i in range(6):
        y = -53+16*i
        z = y*.24
        plate(-18, 18, [(z-17,y),(z-16,y+4),(z+16,y+4),(z+15,y)], BLACK)
    # Front handle with ferrules and ceramic hand stop.
    disc(-119, 119, 287,175,16, GRIP)
    for s in (-1, 1):
        for i in range(5):
            disc(s*(68+i*6), s*(71+i*6),287,175,18, STEEL if i != 2 else ARC)
        plate(93*s, 120*s, [(225,64),(253,132),(277,190),(302,185),(307,116),(288,43)], BLACK, STEEL, .14)
        plate(119*s, 123*s, [(243,86),(269,136),(295,137),(284,76)], SHELL)
        plate(123*s, 124*s, [(260,100),(274,129),(288,129),(277,99)], DEEP)
        disc(117*s, 124*s,287,175,14,STEEL,8)
        disc(124*s, 125*s,287,175,9,VENT,6)
        disc(125*s, 126*s,287,175,6,BRONZE,6)
    plate(-96,96, [(319,60),(333,155),(354,142),(354,54)], GRAPHITE, STEEL, .13)
    plate(-82,82, [(328,116),(331,132),(338,133),(337,116)], ARC)
    for s in (-1,1):
        cheek(s)


def cheek(s):
    def panel(a,b,profile,shade,trim=None,ratio=0):
        plate(s*a, s*b, profile,shade,trim,ratio)
    def hub(a,b,r,shade,n=20):
        disc(s*a, s*b,276,0,r,shade,n)
    panel(57,85, [(74,33),(115,78),(213,95),(264,66),(237,39),(171,53),(125,9)], SHELL, EDGE, .11)
    panel(72,86, [(82,-22),(122,17),(207,41),(186,-37),(125,-51)], BLACK, STEEL, .09)
    panel(86,88, [(98,-19),(129,10),(191,29),(174,-22),(123,-37)], VENT)
    for i in range(5):
        z = 111+14*i
        y = -21+i*3
        panel(88,92, [(z,y),(z+13,y+23+i*4),(z+21,y+26+i*4),(z+8,y)], STEEL, SILVER, .09)
    panel(71,88, [(117,-49),(174,-37),(216,11),(241,-52),(194,-85),(142,-78)], ALLOY, SILVER, .1)
    panel(88,89, [(142,-54),(181,-50),(202,-29),(211,-41),(188,-65),(150,-67)], BLACK)
    panel(89,90, [(151,-58),(184,-55),(202,-37),(205,-41),(186,-60),(154,-62)], ARC)
    panel(85,86, [(110,52),(121,67),(185,78),(167,64)], BRONZE)
    panel(85,86, [(179,65),(199,81),(211,82),(195,68)], GOLD)
    panel(52,80, [(304,62),(373,76),(432,41),(400,17),(329,20)], SHELL, EDGE, .14)
    panel(54,80, [(298,-62),(390,-67),(434,-31),(383,-17),(341,28)], GRAPHITE, STEEL, .12)
    panel(79,81, [(335,-18),(408,-29),(384,-48),(318,-44)], STEEL)
    for i in range(3):
        z = 341+16*i
        panel(81,83, [(z,-27),(z+9,-28),(z+2,-40),(z-7,-39)], GOLD if i == 2 else BLACK)
    # Concentric stator, exposed field and slotted rotor cap.
    for a,b,r,f,n in [(63,91,92,GUN,12),(91,94,82,SILVER,24),(94,96,78,VENT,24),
                       (96,99,70,BRONZE,24),(99,101,64,ARC,32),(101,106,55,GUN,24),
                       (106,110,46,BLACK,12),(110,112,33,STEEL,6),(112,113,26,VENT,6),
                       (113,115,21,BLUE,6),(115,116,15,ARC,6)]:
        hub(a,b,r,f,n)
    for i in range(6):
        a = pi*i/3
        panel(99,108, [(276+r*cos(a+d), r*sin(a+d)) for d,r in [(-.16,73),(.11,73),(.28,49),(-.02,49)]], ALLOY)
        disc(s*108,s*109,276+66*cos(a),66*sin(a),4.2,VENT,6)
    for z,y,w in [(123,34,86),(222,63,86),(180,-72,89),(370,53,81),(397,31,81),(370,-55,81)]:
        disc(s*w,s*(w+1),z,y,5,BLACK,8)
        disc(s*(w+1),s*(w+2),z,y,3,CHROME,6)


def guide():
    z = FIT['nose']*1000
    curve = [(z+45*cos(i*pi/16),45*sin(i*pi/16)) for i in range(-8,9)]
    plate(-5,5,[(330,-45),*curve,(330,45)], STEEL)
    for s in (-1,1):
        plate(5*s, 7*s, [(357,-38),(z,-38),(z+32,-10),(z+32,10),(z,38),(357,38)], BLACK)
        for d in (-1,1):
            plate(7*s, 9*s, [(392,d*35),(929,d*35),(903,d*22),(524,d*17),(468,d*9)], EDGE)
            plate(9*s, 10*s, [(446,d*33),(895,d*33),(875,d*31),(451,d*29)], SILVER)
        plate(7*s, 8*s, [(403,-18),(508,-12),(897,-15),(938,0),(902,14),(540,10),(418,17)], DEEP)
        plate(8*s, 9*s, [(418,-9),(870,-5),(927,0),(885,5),(480,6)], ARC)
        for i in range(5):
            x = 471+i*86
            plate(9*s,10*s,[(x,-12),(x+11,-11),(x+28,12),(x+23,12)], GRAPHITE)
        for i,(r,f) in enumerate([(30,ALLOY),(25,VENT),(19,ARC),(15,BLACK),(7,CHROME)]):
            disc(s*(7+i),s*(8+i),z,0,r,f,16)
        for i in range(4):
            x = 425+i*13
            plate(s*10,s*11,[(x,-31),(x+6,-31),(x-1,-21),(x-7,-21)], GOLD)


def finish():
    mesh = bpy.data.meshes.new('tek_chainsaw')
    mesh.from_pydata(points, [], faces)
    mat = bpy.data.materials.new('tek_chainsaw')
    mesh.materials.append(mat)
    mesh.update()
    uv = mesh.uv_layers.new()
    for f, shade in zip(mesh.polygons, finishes):
        axis = max(range(3), key=lambda i: abs(f.normal[i]))
        axes = [i for i in (1,2,0) if i != axis]
        for j in f.loop_indices:
            p = mesh.vertices[mesh.loops[j].vertex_index].co
            uv.data[j].uv = ((shade%4+.5+(p[axes[0]]-f.center[axes[0]])*.76)/4,
                             1-(shade//4+.5+(p[axes[1]]-f.center[axes[1]])*1.52)/4)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(mesh.name, mesh)
    bpy.context.collection.objects.link(obj)


def chain():
    r, rear, nose = FIT['radius'], FIT['hub'], FIT['nose']
    span = nose-rear
    links = FIT['links']
    points, faces, shades = [], [], []
    for i in range(links):
        d = (i % (links//2))*(span+pi*r)/(links//2)
        angle = max(d-span, 0)/r
        side = 1 if i < links//2 else -1
        c, s = side*cos(angle), side*sin(angle)
        centre = (rear if side > 0 else nose) + side*min(d, span)
        # Alternating bevels take opposite sides of the kerf.
        start = len(points)
        profile = [(-.010, -.003), (-.010, .002), (.002, .009), (.009, .009), (.005, .002), (.010, -.003)]
        for x in (-.006, .006):
            for u, h in profile:
                height = r+h-(.004 if h > .006 and (x < 0) == (i % 2 == 0) else 0)
                points.append((x, -(centre+height*s+u*c), FIT['height']+height*c-u*s))
        n = len(profile)
        faces.append(tuple(range(start+n-1, start-1, -1)))
        faces.append(tuple(range(start+n, start+n+n)))
        shades.extend((0, 0))
        for k, shade in enumerate((1, 0, 2, 1, 0, 1)):
            a, b = start+k, start+(k+1)%n
            faces.append((a, b, b+n, a+n))
            shades.append(shade)
    mesh = bpy.data.meshes.new('cutters')
    mesh.from_pydata(points, [], faces)
    mesh.update()
    obj = bpy.data.objects.new('cutters', mesh)
    bpy.context.collection.objects.link(obj)
    for name, rgb in [('steel', (.31, .34, .38)), ('gullet', (.039, .051, .064)), ('edge', (.82, .91, 1.))]:
        mat = bpy.data.materials.new(name)
        mat.diffuse_color = (*rgb, 1.)
        mesh.materials.append(mat)
    for f, shade in zip(mesh.polygons, shades):
        f.material_index = shade


case()
guide()
finish()
chain()
