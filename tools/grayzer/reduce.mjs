// Run via Node using meshoptimizer 1.3. Retain articulation around pivots and small silhouette features.
import { readFileSync, writeFileSync } from 'node:fs';
import { MeshoptSimplifier as mesh } from 'meshoptimizer';
await mesh.ready;
const path = process.argv[2];
function load(name,T) { return new T(Uint8Array.from(readFileSync(path+'/'+name)).buffer); }
for (const count of [54000,50500,18500,5600,1600,490]) {
  const textured = count===18500||count===50500;
  if (textured !== (process.argv[3]==='surface')) continue;
  const s = textured?'atlas':'body';
  const f=load(s+'.faces',Uint32Array), v=load(s+'.pos',Float32Array), a=load(s+'.attr',Float32Array);
  const weights = [.005,.005,.005, .11,.11,.11, .09,.09,.09];
  if(textured) weights.push(.12,.12);
  const [indices,error]=mesh.simplifyWithAttributes(f,v,3,a,weights.length,weights,null,count*3,1,['RegularizeLight']);
  console.log(count, indices.length/3, error);
  if(indices.length>count*3) throw Error('Too many chart boundaries');
  writeFileSync(path+'/faces'+count,indices);
}
