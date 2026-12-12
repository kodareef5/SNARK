import { construction } from './yard-build.js';
import { extraction } from './extraction.js';
import { lockGrayzer } from '../../../shared/anim/grayzer.ts';
import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { parsePack, readIndices, lodVertices, lodSkin, lodSurface, VERTEX_BYTES } from '../../../shared/pack/pack.ts';
import { decodeSkin, decodeSurface } from '../../pack/surface.ts';
import { buildRig } from '../../../shared/anim/rigs.ts';
import { sampleClip } from '../../../shared/anim/clip.ts';
import { boneToModel, solve } from '../../../shared/anim/skeleton.ts';
import { GRAYZER_PAINT } from '../../../content/creatures/grayzer.ts';
const $ = id => document.getElementById(id);
const hex = n => '#'+n.toString(16).padStart(6,'0');
const title = s => s.charAt(0).toUpperCase()+s.slice(1);
const still=location.search.includes("still");
const renderer = new T.WebGLRenderer({canvas:$('stage'),alpha:true,antialias:!still,preserveDrawingBuffer:still});
const gl=renderer.getContext(), debug=gl.getExtension('WEBGL_debug_renderer_info');
const software=debug && /SwiftShader|llvmpipe/i.test(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL));
renderer.setPixelRatio(Math.min(software&&!still?.8:1.75,devicePixelRatio));
renderer.shadowMap.enabled=!software&&!still;
renderer.shadowMap.type=T.PCFShadowMap;
renderer.toneMapping=T.ACESFilmicToneMapping;
renderer.toneMappingExposure=1.15;
const scene=new T.Scene(), animal=new T.Group(), camera=new T.PerspectiveCamera(35,1,.025,260);
const controls=new OrbitControls(camera,$('stage'));
controls.enableDamping=true;controls.minDistance=.8;controls.maxDistance=140;controls.autoRotateSpeed=1.8;
scene.add(animal,new T.HemisphereLight(0xdaedff,0x93a4b7,1.75));
function sun(color,p,k,shadow=false){
  const l=new T.DirectionalLight(color,k);l.position.set(...p);l.castShadow=shadow&&renderer.shadowMap.enabled;
  if(shadow){
    Object.assign(l.shadow.camera,{left:-34,right:34,top:34,bottom:-34,near:.1,far:110});
    l.shadow.mapSize.set(2048,2048);l.shadow.bias=-.0003;l.shadow.normalBias=.018;
  }
  scene.add(l);
}
sun(0xffe1bd,[-20,38,22],2.65,true);sun(0x93ceff,[-6,6,-7],3.8);sun(0xfbeee3,[-15,3,6],1.2);

const grid=new T.GridHelper(120,60,0x96d0d3,0x8cb6bc);
grid.material.transparent=true;grid.material.opacity=.15;grid.material.depthWrite=false;
grid.position.y=-.07;scene.add(grid);
const soft=document.createElement('canvas');soft.width=soft.height=256;
const ctx=soft.getContext('2d'),gradient=ctx.createRadialGradient(128,128,0,128,128,128);
gradient.addColorStop(0,'#000d');gradient.addColorStop(.51,'#0006');gradient.addColorStop(1,'#0000');
ctx.fillStyle=gradient;ctx.fillRect(0,0,256,256);
const shadowTex=new T.CanvasTexture(soft);
function shade(w,h,x,z,density){
  const m=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({map:shadowTex,transparent:true,depthWrite:false,opacity:density}));
  m.rotation.x=-Math.PI/2;m.position.set(x,-.02,z);scene.add(m);return m;
}
shade(17,40,.9,-3,.75);
const shadows=Array.from({length:4},()=>shade(4.5,5,0,0,.89));
const ruler=[];
for(let j=0;j<240;j++){
  const angle=j*Math.PI/120;
  if(j%2===0) for(const n of [0,1.9])ruler.push(Math.sin(angle+n*Math.PI/120)*15,0,Math.cos(angle+n*Math.PI/120)*15-3);
  for(const n of [14.86,j%10===0?14.12:14.69])ruler.push(Math.sin(angle)*n,0,Math.cos(angle)*n-3);
}
const ring=new T.BufferGeometry();ring.setAttribute('position',new T.Float32BufferAttribute(ruler,3));
scene.add(new T.LineSegments(ring,new T.LineBasicMaterial({color:0x97d3da,transparent:true,opacity:.36})));
const texture = async file=>{
  const t=await new T.TextureLoader().loadAsync('tex/'+file+'.png?r=3');
  t.flipY=false; t.anisotropy=4;
  return t;
};
const [pack,parts,base,bump,mask,mask2,surface] = await Promise.all([
  fetch('grayzer.snpk?r=3').then(r=>r.arrayBuffer()).then(a=>parsePack(new Uint8Array(a))),
  fetch('rider.json?r=3').then(r=>r.json()),...['base','normal','mask','mask2','surface'].map(texture),
]);
base.colorSpace=T.SRGBColorSpace;
const paint=Array.from({length:6},()=>new T.Color());
const hide=new T.MeshStandardMaterial({map:base,normalMap:bump,roughnessMap:surface,roughness:1,metalnessMap:surface,metalness:.65,side:T.DoubleSide});
hide.onBeforeCompile = shader=>{
  Object.assign(shader.uniforms,{dyes:{value:paint},m1:{value:mask},m2:{value:mask2},mro:{value:surface}});
  shader.fragmentShader='uniform vec3 dyes[6];uniform sampler2D m1,m2,mro;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
    #include <map_fragment>
    vec3 lo=texture2D(m1,vMapUv).rgb, hi=texture2D(m2,vMapUv).rgb;
    vec3 ink=lo.r*dyes[0]+lo.g*dyes[1]+lo.b*dyes[2]+hi.r*dyes[3]+hi.g*dyes[4]+hi.b*dyes[5];
    diffuseColor.rgb*=ink*texture2D(mro,vMapUv).r;
    totalEmissiveRadiance+=1.65*hi.b*diffuseColor.rgb;
  `);
};
function palette(n){
  const [r,g,b]=pack.palette.subarray(n*4,n*4+3);
  return new T.Color().setRGB(r/255,g/255,b/255,T.SRGBColorSpace);
}
const driver=new T.Group();animal.add(driver);
for(const part of parts){
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(part.p,3));geo.setIndex(part.f);
  geo.setAttribute('color',new T.Float32BufferAttribute(part.c.flatMap(n=>palette(n).toArray()),3));geo.computeVertexNormals();
  const m=new T.Mesh(geo,new T.MeshStandardMaterial({vertexColors:true,roughness:.44,metalness:.36}));
  m.castShadow=true;driver.add(m);
}
const line=new T.LineSegments(new T.BufferGeometry(),new T.LineBasicMaterial({color:0x99ffe8,depthTest:false,transparent:true,opacity:.74}));line.renderOrder=50;line.frustumCulled=false;animal.add(line);

const rig=buildRig(pack.header.rigs[0],pack.clips);
const m=pack.header.meshes[0];
let model,level=0,flat,action='walk',frame=0,span=60,playing=true,load=1;
for(const [i,l] of m.lods.entries())$('lod').add(new Option("LOD "+i+"   ·   "+(l.indexCount/3).toLocaleString('en-US')+" triangles",i));
function rebuild(){
  if(model){animal.remove(model);model.geometry.dispose();model.skeleton.dispose();if(model.material!==hide)model.material.dispose()}
  level=+$('lod').value;
  const l=m.lods[level], data=lodVertices(pack,l), view=new DataView(data.buffer,data.byteOffset,data.byteLength);
  const positions=new Float32Array(3*l.vertexCount),geo=new T.BufferGeometry();
  const attr=(n,a,k)=>geo.setAttribute(n,new T.BufferAttribute(a,k));
  const J=new Uint8Array(4*l.vertexCount),W=new Float32Array(4*l.vertexCount);flat=[];
  for(let v=0;v<l.vertexCount;v++){
    for(let k=0;k<3;k++)positions[3*v+k]=m.center[k]+m.half[k]*view.getInt16(v*VERTEX_BYTES+k*2,true)/32767;
    flat.push(data[v*VERTEX_BYTES+6]-240);J[v*4]=data[v*VERTEX_BYTES+7];W[v*4]=1;
  }
  attr('position',positions,3);geo.setIndex(new T.BufferAttribute(readIndices(pack,l),1));
  if(level<2){
    const s=decodeSurface(lodSurface(pack,l),m.uv), skin=lodSkin(pack,l);
    attr('normal',s.normals,3);attr('tangent',s.tangents,4);attr('uv',s.uvs,2);
    if(skin){const w=decodeSkin(skin);J.set(w.joints);W.set(w.weights)}
  }else{geo.computeVertexNormals();attr('color',new Float32Array(positions.length),3)}
  attr('skinIndex',J,4);attr('skinWeight',W,4);
  model=new T.SkinnedMesh(geo,level<2?hide:new T.MeshStandardMaterial({vertexColors:true,flatShading:true,side:T.DoubleSide}));
  model.castShadow=model.receiveShadow=true;model.frustumCulled=false;
  const bones=rig.names.map(()=>new T.Bone());
  const inverses=bones.map((b,i)=>new T.Matrix4().makeTranslation(-rig.rest[i*3],-rig.rest[i*3+1],-rig.rest[i*3+2]));
  model.add(...bones);model.bind(new T.Skeleton(bones,inverses),new T.Matrix4());
  animal.add(model);
  line.geometry.dispose();line.geometry=new T.BufferGeometry();
  line.geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(6*(rig.bones-1)),3));

  $('stats').textContent=rig.bones+' JOINTS';
  recolor();
}
function recolor(){
  if(level<2)return;
  const c=model.geometry.attributes.color;
  flat.forEach((n,i)=>{const v=paint[n]||paint[0];c.setXYZ(i,v.r,v.g,v.b)});c.needsUpdate=true;
}
const stock=await fetch('pieces.json?r=3').then(r=>r.json());

const steel=new T.MeshStandardMaterial({roughness:.54,metalness:.19,vertexColors:true,side:T.DoubleSide});
// Use the same geometry as placement. The brushed finish and countersunk
// fasteners are a yard material, so a thousand plates add no extra draws.
const tread=steel.clone();
tread.metalness=.48;tread.roughness=.58;
tread.onBeforeCompile=s=>{
  s.vertexShader='varying vec3 panelP;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n panelP=position;');
  s.fragmentShader='varying vec3 panelP;\n'+s.fragmentShader.replace('#include <color_fragment>',`
    #include <color_fragment>
    vec2 tile=abs(fract(panelP.xz/3.+.5)-.5)*3.;
    float edge=max(tile.x,tile.y);
    float aa=min(.18,fwidth(edge)+.002);
    float frame=smoothstep(1.36-aa,1.36+aa,edge);
    float seam=smoothstep(1.48-aa,1.48+aa,edge);
    float screw=1.-smoothstep(.022,.04+aa,length(tile-1.416));
    float grain=sin(panelP.z*62.)*(1.-smoothstep(.009,.08,aa));
    float stripe=1.-smoothstep(.013,.018+aa,abs(tile.y-.98));
    diffuseColor.rgb*=vec3(.44,.56,.65)*(.76+.04*grain-.15*stripe-.28*frame-.33*seam+.53*screw);
  `);
};
function piece(group,name,x,y,z,turn=0){
  const p=stock[name];
  if(!p.geo){
    const g=p.geo=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(p.p,3));g.setIndex(p.f);
    const colors=[];
    for(let i=0;i<p.c.length;i+=3){
      const c=new T.Color().setRGB(p.c[i]/255,p.c[i+1]/255,p.c[i+2]/255,T.SRGBColorSpace);
      colors.push(c.r,c.g,c.b);
    }
    g.setAttribute('color',new T.Float32BufferAttribute(colors,3));g.computeVertexNormals();
  }
  const mesh=new T.Mesh(p.geo,/^(grayzer_|foundation_|roof_|ceiling_)/.test(name)?tread:steel);
  mesh.position.set(x,y,z);mesh.rotation.y=turn;mesh.castShadow=mesh.receiveShadow=true;
  group.add(mesh);return mesh;
}
const deck=construction(piece,animal);
const deposit=new T.Group();scene.add(deposit);
const rock=piece(deposit,'metal_rock_1',0,0,26);
rock.scale.setScalar(1.5);
deposit.add(shade(6,6,0,26,.83));
const harvest=extraction(scene,rock,deposit);
const start=new T.Vector3();
let dock=0,lower=false,progress=-1,floors=3;
const point=new Float64Array(3);
function socket(key){
  const s=rig.sockets.get(key);
  boneToModel(rig.solved,s.bone,s.x,s.y,s.z,point);
  return point;
}
function dye(i,value){
  paint[i].set(value);recolor();
}
GRAYZER_PAINT.forEach((r,i)=>{
  const field=document.createElement('input');field.type='color';field.title=r.name;
  field.setAttribute('aria-label',r.name);
  field.value=("#"+palette(r.colors[0][0]).getHexString());field.oninput=()=>dye(i,field.value);
  field.onmouseenter=field.onfocus=()=>$('region').textContent=(i+1)+'  /  '+r.name;
  $('colors').append(field);dye(i,field.value);
});
$('reset').onclick=()=>GRAYZER_PAINT.forEach((r,i)=>dye(i,$('colors').children[i].value=("#"+palette(r.colors[0][0]).getHexString())));
const actNames={jump:'Jump',land:'Landing',idle:'Idle',walk:'Walk',run:'Run',beam:'Harvest',attack:'Stomp',fall:'Drop',turn:'Pivot',torpor_in:'Power down',torpor_out:'Reboot',torpor_idle:'Standby'};
for(const key of rig.clips.keys())$('action').add(new Option(actNames[key]||title(key.replaceAll('_',' ')),key));
function buttons(id,key,val){
  for(const b of $(id).children)b.classList.toggle('on',b.dataset[key]===String(val));
}
let view='main';
function fit(which){
  view=which;tracked='';
  const aspect=Math.min(camera.aspect,1.8);
  const k=Math.max(1,1.55/aspect);
  const top=load===2?10+3*floors:load===3?21:16;
  const [target,offset]={
    main:action==='beam'?[[0,6,3],[-56,12,28]]:lower?[[0,top*.42,-6],[-61,20,-35]]:[[0,top*.43,-4],[-42,10,23]],
    seat:[[0,10.8,4.3],[-3.4,1.28,2.4]],
    head:[[0,15,13.8],[-7,2.1,5]],
    deck:[[0,load===2?top-4:10.4,-4.5],[-14,14,10]],
    ore:[[0,2.6,24],[-16,6,10]],
    ramp:[[0,5,-16],[19,13,-46]]
  }[which];
  const zoom=which==='main'?Math.max(1,(top+4)/27):1;
  camera.position.fromArray(offset).multiplyScalar(k*zoom).add(controls.target.fromArray(target));
  controls.update();buttons('views','view',which);
}
function play(on){
  playing=on;$('play').textContent=on?'II':'▶';$('play').setAttribute('aria-label',on?'Pause motion':'Play motion');
}
function choose(name){
  const recenter=action==='beam'||name==='beam'||lower;
  if(lower||dock){lower=false;dock=0;progress=-1;$('test').classList.remove('on');$('drive').classList.remove('on')}
  action=name;frame=0;span=rig.clips.get(name).frames;$('action').value=name;
  $('motion').textContent=$('action').selectedOptions[0].textContent;
  buttons('modes','act',name);
  $('beam').classList.toggle('on',name==='beam');
  $('energy').textContent='1 Element shard per successful pulse';
  if(recenter)fit('main');play(true);
}
function build(n){
  load=n;
  if(!load && lower)toggle(false);
  $('pieces').textContent=deck.assemble(load,floors)+' PIECES';
  buttons('loads','load',n);
  $('height').hidden=load!==2;
  $('help').textContent=['No starter hardware. Park with ten metal foundations in cargo and press C.','Ten ordinary metal foundations. The whole assembly follows the chassis.', 'Example build with a ground-level garage. Change the floor count to inspect taller builds.', 'Six pairs of sloped panels meet two ceilings on the head pillar. Choose Test drive to launch.'][n];
  if(view==='main')fit(view);
}
function toggle(on){
  if(on){
    choose('idle');if(!load)build(1);
    progress=-1;
  }
  lower=on;play(true);
  if(!on)$('motion').textContent=$('action').selectedOptions[0].textContent;
  $('drive').classList.toggle('on',lower);
  $('test').classList.remove('on');
  progress=-1;fit('main');
}
$('drive').onclick=()=>toggle(!lower);
addEventListener('keydown',e=>{
  if(e.repeat||e.ctrlKey||e.altKey||e.metaKey||e.target.closest('input,select,textarea'))return;
  if(e.code==='KeyX')toggle(!lower);
  if(e.code==='Space'&&!e.target.closest('button')){e.preventDefault();play(!playing)}
});
$('test').onclick=()=>{
  if(!lower)toggle(true);
  dock=1;progress=0;play(true);$('test').classList.add('on');fit('main');
};
$('floors').oninput=e=>{floors=+e.target.value;$('storeys').textContent=floors;build(load)};
function resize(){
  const w=$('stage').clientWidth,h=$('stage').clientHeight;
  renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();fit(view);
}
for(const b of $('views').children)b.onclick=()=>fit(b.dataset.view);
for(const b of $('loads').children)b.onclick=()=>build(+b.dataset.load);
for(const b of $('modes').children)b.onclick=()=>choose(b.dataset.act);
$('action').onchange=e=>choose(e.target.value);$('beam').onclick=()=>choose('beam');
$('play').onclick=()=>play(!playing);$('lod').onchange=rebuild;
$('timeline').oninput=e=>{play(false);frame=+e.target.value*(span-1)/1000};
addEventListener('resize',resize);
const follow=new T.Vector3();
let tracked='',prev=performance.now();
function render(now){
  const dt=playing?Math.min(80,now-prev)*.001*+$('speed').value:0;
  frame+=dt*30;
  if(frame>=span){
    if(action==='death'){frame=span-1;play(false)}
    else if(action==='torpor_in')choose('torpor_idle');
    else if(action==='jump')choose('land');
    else if(action==='land'||action==='torpor_out')choose('idle');
    else frame%=span;
  }
  if(playing){
    dock=T.MathUtils.clamp(dock+(lower?1:-1)*dt*.59,0,1);
    if(progress>=0){
      progress+=dt/(load===3?5.4:4);
      if(progress>1.16){progress=-1;$('test').classList.remove('on')}
    }
  }
  prev=now;
  sampleClip(rig.clips.get(action),frame,rig.a);
  const brace=load===3||load===2&&floors>=3;
  lockGrayzer(rig,rig.a,T.MathUtils.smoothstep(dock,0,.72),brace);
  solve(rig,rig.a,rig.solved);
  const {rot,pos}=rig.solved;
  const hull=rig.sockets.get('deck').bone;
  const old=follow.clone();
  const lift=action==='jump'?Math.max(0,frame*(25-frame))*.00555:0;
  animal.position.y=lift;
  deck.pose(socket('deck'),rot.subarray(hull*4,hull*4+4),T.MathUtils.smootherstep(dock,0,1),progress,load);
  const aim=view==='seat'?'seat':view==='head'?'collector':view==='deck'?'deck':null;
  if(aim){
    follow.fromArray(socket(aim));follow.y+=lift;
    if(tracked===view){
      old.subVectors(follow,old);camera.position.add(old);controls.target.add(old);
    }else{
      old.subVectors(follow,controls.target);camera.position.add(old);controls.target.add(old);
    }
    tracked=view;
  }else tracked='';
  const v=line.geometry.attributes.position;
  line.visible=$('rig').checked;
  for(let i=0;i<rig.bones;i++){
    const bone=model.skeleton.bones[i];
    bone.position.fromArray(pos,i*3);bone.quaternion.fromArray(rot,i*4);
    if(i&&line.visible){
      const k=rig.parent[i]*3;
      v.setXYZ(i*2-2,pos[k],pos[k+1],pos[k+2]);v.setXYZ(i*2-1,...bone.position);
    }
  }
  if(line.visible)v.needsUpdate=true;
  driver.visible=$('rider').checked;
  if(driver.visible){
    const bone=model.skeleton.bones[rig.sockets.get('seat').bone];
    driver.position.copy(bone.position);driver.quaternion.copy(bone.quaternion);
  }
  for(const [i,name] of ['fore_foot_l','fore_foot_r','hind_foot_l','hind_foot_r'].entries()){
    const p=socket(name);
    shadows[i].position.set(p[0],-.015,p[2]);shadows[i].material.opacity=.78/Math.max(1,1+p[1]*1.6);
  }
  model.material.wireframe=$('wire').checked;
  harvest(action==='beam',frame,start.fromArray(socket('collector')),camera);
  if(action==='beam')$('energy').textContent=frame>12&&frame<60?'Extracting  /  Ore returning to cargo':'Aligning intake';
  if(lower)$('motion').textContent=progress>=0?'Drive test':dock<1?'Deploying':'Parked';
  controls.update();$('timeline').value=Math.min(1000,Math.round(frame/(span-1)*1000));
  $('tick').textContent=String(Math.floor(frame)).padStart(3,'0');
  renderer.render(scene,camera);
}
rebuild();build(1);resize();choose('walk');
window.yard={deck,rig,pose:()=>[dock,progress],inspect(d,t){dock=d;lower=d>0;progress=t;play(false);render(performance.now())},show(name,t,n=1,l=0,which='main'){
  choose(name);play(false);frame=t;build(n);$('lod').value=l;rebuild();fit(which);render(performance.now());
}};
$('status').textContent='Rig online';
function loop(now){render(now);requestAnimationFrame(loop)}
if(still){window.yard.show('walk',15);addEventListener('resize',()=>render(prev))}else loop(prev);
