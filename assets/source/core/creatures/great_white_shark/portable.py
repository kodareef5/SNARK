"""Export the complete locally rigged shark, marine saddle and motion with embedded PBR maps."""
import json
from pathlib import Path
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parents[4]


def export(target):
    with TemporaryDirectory() as folder:
        stage = Path(folder)
        job = {'folder': str(ROOT), 'scripts':['rig.py','model.py','saddle.py','clips.py'], 'out':str(stage/'mesh.glb')}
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
            base,normal,mro='source/RGB_Alpha.jpg','tex/skin_normal.png','tex/skin_mro.png'
        elif material['name']=='shark_tack':
            base,normal,mro='tex/tack_base.png','tex/tack_normal.png','tex/tack_mro.png'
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
    export(Path(sys.argv[1]).resolve())
