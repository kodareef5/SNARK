"""Optimize across several poses, then unwrap a single contiguous model."""
from bind import *
import xatlas, subprocess
v,ix,rev=np.unique(pos,axis=0,return_index=True,return_inverse=True)
tris=rev.reshape(-1)[raw['faces']]
attr=np.column_stack([raw['normal'][ix]]+[skin(actions[k][f]@inv,j,w)[ix] for k,f in [('Idle.Breathe',0),('Air.Fly',15),('Air.Dive',21)]])
# Give the small silhouettes of the horns, face, primary hooks and tail
# more importance than a similar error on a broad section of membrane.
x,h,z=axes(v).T
feature=np.maximum.reduce([np.clip((h-3.86)*3,0,1)*np.clip((z-.2)*2,0,1),
                           np.clip((-z-4.7)*1.5,0,1),np.clip((abs(x)-4.1)*1.4,0,1)])
attr=np.c_[attr,feature[:,None]*v]
def reduce(name,p,faces,features,stage):
    for key,array,dtype in [('pos',p,'f'),('faces',faces,'I'),('attr',features,'f')]:
        array.astype(dtype).tofile(work/(name+'.'+key))
    subprocess.run(['node',Path(__file__).with_name('reduce.mjs'),work,stage],check=True)
reduce('body',v,tris,attr,'raw')
f=np.fromfile(work/'faces40000','I').reshape(-1,3)
used,back=np.unique(f,return_inverse=True)
a=xatlas.Atlas()
a.add_mesh(v[used],back.reshape(-1,3).astype('uint32'))
co=xatlas.ChartOptions()
co.normal_deviation_weight=1.4
co.max_cost=3.2
po=xatlas.PackOptions()
po.padding=6
po.resolution=2048
a.generate(chart_options=co,pack_options=po)
mapping,indices,uv=a[0]
print(a.width,a.height,a.utilization,a.chart_count,len(mapping),flush=True)
m=used[mapping]
assert np.all(f==m[indices])
np.savez(work/'layout.npz',index=ix[m],uv=uv,faces=indices,unique=ix)
reduce('atlas',v[m],indices,np.c_[attr[m],uv],'surface')
