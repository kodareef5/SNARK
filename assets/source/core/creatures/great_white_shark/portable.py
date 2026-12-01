"""Export the complete locally rigged shark, marine saddle and motion with embedded PBR maps."""
import argparse
import json
from pathlib import Path
import struct
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parents[4]


def export(target, tek=False):
    with TemporaryDirectory() as folder:
        stage = Path(folder)
        scripts = ['rig.py', 'model.py', 'saddle.py']
        if tek:
            scripts.append('tek_saddle.py')
        keep = 'saddle_tek' if tek else 'saddle'
        select = stage / 'select.py'
        select.write_text("import bpy\nfor obj in list(bpy.context.scene.objects):\n"
                          f"    if obj.type == 'MESH' and obj.name not in ('great_white_body', {keep!r}):\n"
                          "        bpy.data.objects.remove(obj, do_unlink=True)\n")
        job = {'folder': str(ROOT), 'scripts': [*scripts, str(select), 'clips.py'], 'out': str(stage/'mesh.glb')}
        (stage/'job.json').write_text(json.dumps(job))
        subprocess.run(['blender','-b','-t','4','--factory-startup','--disable-autoexec','--python-exit-code','1',
                        '--python',str(REPO/'tools/blender/build.py'),'--',str(stage/'job.json')],check=True)
        raw=(stage/'mesh.glb').read_bytes()
    json_size=struct.unpack_from('<I',raw,12)[0]
    data=json.loads(raw[20:20+json_size])
    buf=bytearray(raw[28+json_size:])
    views=data['bufferViews']
    images=data.setdefault('images',[])
    textures=data.setdefault('textures',[])
    def texture(path):
        content=(ROOT/path).read_bytes()
        while len(buf)%4:buf.append(0)
        idx=len(views)
        views.append({'buffer':0,'byteOffset':len(buf),'byteLength':len(content)})
        buf.extend(content)
        image=len(images)
        images.append({'name':Path(path).stem,'bufferView':idx,'mimeType':'image/jpeg' if path.endswith('.jpg') else 'image/png'})
        textures.append({'source':image})
        return {'index':len(textures)-1}
    for material in data['materials']:
        if material['name']=='white_shark_skin':
            base,normal,mro='tex/skin_base.png','tex/skin_normal.png','tex/skin_mro.png'
        elif material['name']=='shark_tack':
            base,normal,mro='tex/tack_base.png','tex/tack_normal.png','tex/tack_mro.png'
        elif material['name']=='tek_shark_shell':
            base,normal,mro='tex/tek_base.png','tex/tek_normal.png','tex/tek_mro.png'
        elif material['name']=='tek_shark_optic':
            material.update({'pbrMetallicRoughness': {'baseColorFactor': [.018,.52,.72,1],
                             'metallicFactor': .25, 'roughnessFactor': .26},
                             'emissiveFactor': [.015,.62,.92], 'extensions':
                             {'KHR_materials_emissive_strength': {'emissiveStrength': 1.65}}})
            extensions=data.setdefault('extensionsUsed',[])
            if 'KHR_materials_emissive_strength' not in extensions:
                extensions.append('KHR_materials_emissive_strength')
            continue
        else:raise ValueError('Unexpected material '+material['name'])
        pigment=texture(base); finish=texture(mro)
        material.update({'pbrMetallicRoughness':{'baseColorTexture':pigment,'metallicRoughnessTexture':finish,
                         'metallicFactor':1,'roughnessFactor':1},'occlusionTexture':finish,'normalTexture':texture(normal)})
    credit=ROOT/'CREDIT.txt'
    data['asset']['copyright']=credit.read_text().strip() if credit.exists() else 'Great White Shark by Mateus Schwaab (CC BY 4.0). SNARK refit, materials, motions and saddle.'
    while len(buf)%4:buf.append(0)
    data['buffers'][0]['byteLength']=len(buf)
    doc=json.dumps(data,separators=(',',':')).encode()
    doc+=b' '*(-len(doc)%4)
    total=12+8+len(doc)+8+len(buf)
    with target.open('wb') as f:
        f.write(struct.pack('<4sII',b'glTF',2,total))
        f.write(struct.pack('<I4s',len(doc),b'JSON')+doc)
        f.write(struct.pack('<I4s',len(buf),b'BIN\0')+buf)
    print(target,len(data['skins']),'rig,',len(data['animations']),'clips,',len(images),'embedded images,',total,'bytes')


if __name__=='__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('target', type=Path)
    cli.add_argument('--tek', action='store_true')
    args = cli.parse_args()
    export(args.target.resolve(), args.tek)
