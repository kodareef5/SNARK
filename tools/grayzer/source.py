"""Read the original Grayzer GLB. Engine space is +Y up, +Z forward."""
from pathlib import Path
import json, os, struct, sys
import numpy as np
work=Path(os.environ["GRAYZER_WORK"])
SCALE=40.
center=.047
def point(z,y,x=0.):
    return np.array([x,y,z-center])*SCALE
def load(file):
    with open(file,'rb') as f:
        magic,ver,_,size,_=struct.unpack('<5I',f.read(20))
        assert magic==0x46546c67 and ver==2
        doc=json.loads(f.read(size))
        f.read(8)
        start=f.tell()
        def view(i):
            desc=doc['bufferViews'][i]
            f.seek(start+desc.get('byteOffset',0))
            return f.read(desc['byteLength'])
        for i,image in enumerate(doc['images']):
            (work/f'Image_{i}').write_bytes(view(image['bufferView']))
        def get(i,d,n):
            a=doc['accessors'][i]
            return np.frombuffer(view(a['bufferView']),d,count=a['count']*n,offset=a.get('byteOffset',0)).reshape(-1,n)
        def axes(v):
            return np.c_[-v[:,2],v[:,1],v[:,0]]
        p=axes(get(1,'<f4',3))
        p[:,2]-=center
        # Nest the two source aerials flush in their deck recesses.
        lowdeck=(p[:,2]<.13)&(p[:,2]>-.34)&(p[:,1]>.246)
        p[lowdeck,1]=.246+.003*np.tanh((p[lowdeck,1]-.246)*38)
        np.savez(work/'scan.npz',pos=p*SCALE,faces=get(0,'<u4',1).reshape(-1,3),uv=get(2,'<f4',2),normal=axes(get(3,'<f4',3)))
if __name__=='__main__':load(sys.argv[1])
