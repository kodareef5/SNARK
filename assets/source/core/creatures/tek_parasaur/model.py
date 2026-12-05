"""Attach the complete mechanical assembly to the shared 27-joint armature."""
from pathlib import Path
import sys

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parent))
from geometry import GLASS, LENS, SERVICE, detail


def build(level=0):
    a=detail(level)
    mesh=bpy.data.meshes.new('Tek service chassis')
    mesh.from_pydata([(x,-z,y) for x,y,z in a.xyz],[],a.faces)
    mesh.update()
    name='tek_parasaur_body' if level==0 else f'tek_parasaur_body_LOD{level}'
    obj=bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(obj)
    for name in ('tek_shell','tek_lens'):
        mesh.materials.append(bpy.data.materials.get(name) or bpy.data.materials.new(name))
    uv=mesh.uv_layers.new(name='Panel atlas')
    for poly, tile, loops, smooth in zip(mesh.polygons,a.tiles,a.uv,a.smooth,strict=True):
        poly.material_index=int(tile==LENS)
        poly.use_smooth=smooth
        for loop,(u,v) in zip(poly.loop_indices,loops,strict=True):
            u,v=.085+.83*u,.085+.83*v
            if tile == LENS:
                uv.data[loop].uv = (u,v)
            else:
                cell = SERVICE if tile == GLASS else tile
                if tile == GLASS:
                    u = .70+.27*u
                elif tile == SERVICE:
                    u *= .63
                uv.data[loop].uv = ((cell%4+u)/4,(3-cell//4+v)/4)
    rig=bpy.data.objects['parasaur']
    for bone in rig.data.bones:
        group=obj.vertex_groups.new(name=bone.name)
        group.add([i for i,name in enumerate(a.bones) if name==bone.name],1,'REPLACE')
    obj.modifiers.new('Triangulate bevel caps','TRIANGULATE')
    obj.parent=rig
    obj.modifiers.new('Shared Parasaur joint kit','ARMATURE').object=rig
    return obj


if __name__=='__main__':
    for level in range(4):
        build(level)
