"""Bind the flat meshes and keep the strongest bone at each surviving point."""

import json

import bpy

from skin import bind


def save_levels(folder, arm, load):
    levels = []
    for level in (4, 5):
        obj, = load(folder / f'body_LOD{level}.glb')
        bind(obj, arm)
        points = {}
        for vertex in obj.data.vertices:
            x, y, z = vertex.co
            weight = max(vertex.groups, key=lambda g: g.weight)
            key = ','.join(str(round(c * 100000)) for c in (x, z, -y))
            points[key] = obj.vertex_groups[weight.group].name
        levels.append(points)
        bpy.data.objects.remove(obj, do_unlink=True)
    path = folder / 'distance.json'
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(levels, separators=(',', ':')) + '\n')
    temp.replace(path)
