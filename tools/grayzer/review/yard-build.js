import * as T from 'three';
import { DECK_TOP, DRIVE_BACK, DRIVE_RUN, HEAD_POST } from '../../../shared/grayzer.ts';

// These layouts only demo the snap grid. Nothing in the game spawns a building.
export function construction(piece,animal){
  const frame=new T.Group(), fixed=new T.Group(), structure=new T.Group(), samples=new T.Group();
  animal.add(frame);frame.add(fixed,structure,samples);
  const drive=piece(samples,'grayzer_driveway',0,-5,-DRIVE_BACK);
  const car=piece(samples,'patrol_jeep',0,0,-4);
  for(const x of [-1.5,1.5])for(let z=-10.5;z<3;z+=3)piece(fixed,'foundation_metal',x,-.1875,z);
  const accent=new T.MeshStandardMaterial({color:0xf49c36,emissive:0xb24a0e,emissiveIntensity:.5});
  const cool=new T.MeshStandardMaterial({color:0x70eff1,emissive:0x31ccc4,emissiveIntensity:1.1});
  const frameMetal=new T.MeshStandardMaterial({color:0x233339,metalness:.52,roughness:.43});
  const trim=new T.BoxGeometry();
  function edge(parent,x,y,z,w,h,d,material){
    const l=new T.Mesh(trim,material);
    l.scale.set(w,h,d);l.position.set(x,y,z);parent.add(l);return l;
  }
  const stripes=new T.Group();samples.add(stripes);
  for(const x of [-2.73,2.73]){
    for(let i=0;i<14;i++){
      const z=-(i+.5)*1.5;
      edge(stripes,x,DECK_TOP*z/DRIVE_RUN+.032,z,.104,.025,1.44,i%3?accent:cool).rotation.x=-Math.atan(DECK_TOP/DRIVE_RUN);
    }
  }
  stripes.position.z=-12;
  function assemble(which,floors){
    for(const o of structure.children)if(o.isInstancedMesh)o.dispose();structure.clear();
    fixed.visible=which>0;
    for(const panel of fixed.children)panel.visible=which!==3||panel.position.z<-6;
    let count=which===3?4:which?10:0;
    const place=(...args)=>{count++;return piece(structure,...args)};
    if(which===2){
      for(let i=0;i<floors;i++){
        const height=i*3;
        for(let j=0;j<5;j++){
          const z=1.5-j*3;
          for(const s of [-1,1]){
            const x=1.5*s;
            place('ceiling_metal',x,height+2.875,z);
            place((i+j)%4===0?'wall_metal':'windowframe_metal',2*x,height+1.5,z,Math.PI/2);
            edge(structure,3.11*s,height+2.78,z,.09,.11,2.94,i%3===0?accent:frameMetal);
            edge(structure,3.12*s,height+.35,z,.08,.065,.63,cool);
          }
        }
        for(const x of [-1.5,1.5]){
          place(x>0?'doorframe_metal':'wall_metal',x,height+1.5,3);
          if(i)place('windowframe_metal',x,height+1.5,-12);
        }
      }
      place('storage_large',-2.14,.5,1.47);
      place('smithy',1.92,.55,1.37,Math.PI/2);
      if(floors>=3){
        place('pillar_metal',0,7.5,HEAD_POST);
        for(let j=0;j<5;j++)for(const x of [-1.5,1.5])place('ceiling_metal',x,8.875,4.5+j*3);
        for(const s of [-1,1]){
          for(let j=0;j<3;j++)place('pillar_metal',3*s,1.5+3*j,3);
          edge(structure,s*3,8.81,10.5,.15,.24,15,frameMetal);
          edge(structure,s*3,8.88,10.5,.16,.057,14.95,accent);
        }
      }
    }
    if(which===3){
      place('pillar_metal',0,7.5,HEAD_POST);
      for(const s of [-1,1])place('ceiling_metal',s*1.5,8.875,13.5);
      for(let j=0;j<6;j++){
        const y=1.5*j,z=-4.5+j*3;
        for(const s of [-1,1]){
          place('roof_metal',1.5*s,y+.875,z);
          edge(structure,2.76*s,y+1.06,z,.15,.035,3.26,j%2?cool:accent).rotation.x=-Math.atan(.5);
        }
      }
    }
    // Batch repeated pieces for the tall-base stress view.
    const runs=new Map();
    for(const o of structure.children){
      const key=o.geometry.uuid+o.material.uuid;
      if(!runs.has(key))runs.set(key,[]);
      runs.get(key).push(o);
    }
    structure.clear();
    for(const run of runs.values()){
      const first=run[0];
      const batch=new T.InstancedMesh(first.geometry,first.material,run.length);
      batch.castShadow=batch.receiveShadow=true;
      run.forEach((o,i)=>{o.updateMatrix();batch.setMatrixAt(i,o.matrix)});
      structure.add(batch);
    }
    return count;
  }
  function pose(attachment,rotation,dock,progress,which){
    frame.position.fromArray(attachment);frame.quaternion.fromArray(rotation);
    drive.visible=stripes.visible=dock>.002;
    drive.scale.set(1,dock,dock);drive.position.set(0,-5*dock,-12-DRIVE_RUN*dock/2);
    stripes.scale.set(1,dock,dock);
    car.visible=which===2||progress>=0;
    let z=-5;
    if(progress>=0)z=-39+(which===3?65*progress:34*(1-(1-Math.min(1,progress))**1.3));
    const run=which===3&&z>-6;
    const launch=run&&z>12;
    const height=t=>run?Math.max(0,(t+6)*.5+.25):Math.min(0,Math.max(-10,(t+12)*10/21));
    const front=height(z+1.46),rear=height(z-1.46);
    car.position.set(0,(front+rear)/2+.108-(launch?.047*(z-12)**2:0),z);
    car.rotation.x=-Math.atan2(front-rear,2.92)+(launch?.057*(z-12):0);
  }
  return {assemble,pose,frame,car};
}
