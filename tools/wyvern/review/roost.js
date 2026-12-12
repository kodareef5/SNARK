import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { parsePack, readIndices, lodVertices, lodSkin, lodSurface, VERTEX_BYTES } from '../../../shared/pack/pack.ts';
import { decodeSkin, decodeSurface } from '../../pack/surface.ts';
import { buildRig } from '../../../shared/anim/rigs.ts';
import { sampleClip } from '../../../shared/anim/clip.ts';
import { boneToModel, solve } from '../../../shared/anim/skeleton.ts';
import { CreatureAnim, poseCreatureOn } from '../../../shared/anim/creature.ts';
import { AnimState } from '../../../shared/anim/pose.ts';
import { MODE_FLYER, MODE_WALK } from '../../../shared/sim/character.ts';
import { ACT_DRAW } from '../../../shared/sim/weapon.ts';
import '../../../shared/anim/soared.ts';
import { WYVERNS, ROYAL_SCALE } from '../../../content/creatures/wyvern.ts';
import { BREATHS, ELEMENTS, LAUNCH, CONTACT, FORK, STREAM_HIT, breathPoint, breathVelocity, streamTime, fireball } from '../../../shared/sim/wyvern.ts';
import { WYVERN_LIGHT } from '../../../client/core/render/wyvern-light.ts';
import { breathLight } from '../../../client/core/wyvern-fx.ts';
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
controls.enableDamping=true;controls.minDistance=.8;controls.maxDistance=60;controls.autoRotateSpeed=1.8;
scene.add(animal,new T.HemisphereLight(0xdaedff,0x98a8c0,1.15));
function sun(color,p,k,shadow=false){
  const l=new T.DirectionalLight(color,k);l.position.set(...p);l.castShadow=shadow&&renderer.shadowMap.enabled;
  if(shadow){
    Object.assign(l.shadow.camera,{left:-12,right:12,top:12,bottom:-12,near:.1,far:55});
    l.shadow.mapSize.set(2048,2048);l.shadow.bias=-.0003;l.shadow.normalBias=.018;
  }
  scene.add(l);
}
sun(0xffe1bd,[8,13,9],2.65,true);sun(0x93ceff,[-6,6,-7],3.8);sun(0xfbeee3,[0,2,10],.62);
const floor=new T.Mesh(new T.CircleGeometry(27,120),new T.ShadowMaterial({opacity:.42,color:0x081521}));
floor.rotation.x=-Math.PI/2;floor.position.y=-.012;floor.receiveShadow=true;scene.add(floor);
const marks=new T.Group();scene.add(marks);
function linework(){
  const v=[];
  for(const radius of [2.4,5.9,6.0]){
    for(let i=0;i<360;i++){
      if(radius<3&&i%3)continue;
      for(const a of [i,i+1])v.push(Math.sin(a*Math.PI/180)*radius,0,Math.cos(a*Math.PI/180)*radius);
    }
  }
  for(let i=0;i<120;i++){
    const a=i*Math.PI/60;
    for(const r of [5.9,i%10===0?5.6:5.82])v.push(Math.cos(a)*r,0,Math.sin(a)*r);
  }
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(v,3));
  marks.add(new T.LineSegments(g,new T.LineBasicMaterial({color:0xc8e6e5,transparent:true,opacity:.2})));
}
linework();
const texture = async file=>{
  const t=await new T.TextureLoader().loadAsync('tex/'+file+'.png?v=2');
  t.flipY=false; t.anisotropy=4;
  return t;
};
const [pack,parts,base,bump,mask,mask2,surface] = await Promise.all([
  fetch('wyvern.snpk?v=2').then(r=>r.arrayBuffer()).then(a=>parsePack(new Uint8Array(a))),
  fetch('rider.json?v=2').then(r=>r.json()),...['base','normal','mask','mask2','surface'].map(texture),
]);
base.colorSpace=T.SRGBColorSpace;
const paint=Array.from({length:6},()=>new T.Color());
const hide=new T.MeshStandardMaterial({map:base,normalMap:bump,roughnessMap:surface,roughness:1,metalness:0,side:T.DoubleSide});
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
let element='fire',rank='',scale=1,def,rig,anim,model,level=0,frame=0,playing=true,span=120,shots=[],action='idle',flat,travel=0;
function rebuild(){
  if(model){animal.remove(model);model.geometry.dispose();model.skeleton.dispose();if(model.material!==hide)model.material.dispose()}
  rank=$('rank').value; scale=ROYAL_SCALE[rank]||1;
  def=WYVERNS.find(d=>d.tag===(rank?rank+'_':'')+'wyvern_'+element);
  rig=buildRig(pack.header.rigs.find(r=>r.id===def.mesh),pack.clips);
  anim=new CreatureAnim(rig,def.walkSpeed*1.6,def.swimSpeed,{...def.combat,soar:def.fly.soar},true);
  const m=pack.header.meshes.find(a=>a.id===def.mesh);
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
    const s=decodeSurface(lodSurface(pack,l),m.uv), w=decodeSkin(lodSkin(pack,l));
    attr('normal',s.normals,3);attr('tangent',s.tangents,4);attr('uv',s.uvs,2);
    J.set(w.joints);W.set(w.weights);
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
  $('rider').disabled=!!def.wildOnly;
  $('rider').parentElement.style.opacity=def.wildOnly?.35:1;
  $('species').textContent=title(element)+' Wyvern';
  $('strain').textContent=(rank?rank:'Elemental')+'   /   '+(def.wildOnly?'wild only   /   '+scale.toFixed(2)+'× scale':'bareback');
  $('stats').textContent=l.indexCount/3+' tris  ·  '+rig.bones+' joints  ·  '+def.stats.health[0].toLocaleString('en-US')+' HP';
  $('cast').textContent=def.fly.soar.breath.name;
  $('ball').hidden=element!=='fire';
  const choices=[['idle','Rest'],['walk','Wrist walk'],['run','Gallop'],['take_off','Takeoff'],['fly','Flight'],['glide','Glide'],['dive','Dive'],['alight','Landing'],['cast','Ground breath'],['cast_air','Air breath'],['tail_spin','Tail spin'],['whip','Barb vault'],['attack_air','Hook rake']];
  if(element==='fire')choices.splice(10,0,['cast_ball','Ground fireball'],['cast_ball_air','Air fireball']);
  else if(action.startsWith('cast_ball'))action=action.replace('_ball','');
  for(const k of rig.clips.keys())if(!k.startsWith('breath_')&&!choices.some(x=>x[0]===k))choices.push([k,title(k.replaceAll('_',' '))]);
  $('clip').replaceChildren(...choices.map(([key,name])=>new Option(name,key)));
  select(choices.some(x=>x[0]===action)?action:'idle');
  restore();
}
function restore(){
  $('paints').replaceChildren();
  def.regions.forEach(({name,colors},i)=>{
    const label=document.createElement('label'), input=document.createElement('input');
    label.textContent=name;input.type='color';paint[i].copy(palette(colors[0][0]));input.value='#'+paint[i].getHexString();
    input.oninput=()=>{paint[i].set(input.value);recolor()};
    label.append(input);$('paints').append(label);
  });
  document.documentElement.style.setProperty('--a',hex(BREATHS[element].colors[1]));
  [...$('elements').children].forEach((button,i)=>button.classList.toggle('on',element===ELEMENTS[i]));
  recolor();
}
function recolor(){
  if(level<2)return;
  const c=model.geometry.attributes.color;
  flat.forEach((n,i)=>{const v=paint[n]||paint[0];c.setXYZ(i,v.r,v.g,v.b)});c.needsUpdate=true;
}
const st=new AnimState(), mouth=new Float64Array(3);
function pose(t){
  let up=0;
  if(action.startsWith('cast')){
    const air=action.endsWith('_air');
    st.mode=air?MODE_FLYER:MODE_WALK;st.grounded=!air;st.speed=air?5:0;st.ridden=!def.wildOnly&&$('rider').checked;
    st.action=t<def.fly.soar.breath.ticks?ACT_DRAW|(element==='fire'&&!action.includes('ball')?8:0):0;st.actionStart=0;st.pitch=air?-5:0;
    poseCreatureOn(anim,st,t,null,0,0,0,0);up=air?2.15*scale:0;
  }else{
    sampleClip(rig.clips.get(action),t,rig.a);solve(rig,rig.a,rig.solved);
    if(action==='take_off'||action==='alight'){
      const tr=def.fly.soar[action==='alight'?'alight':'takeOff'].travel, f=t/tr.every,i=Math.floor(f);
      up=tr.up[i]+((tr.up[i+1]??tr.up[i])-tr.up[i])*(f-i);
    }else if(['fly','fly_fast','hover','fall','dive','glide','attack_air','whip','carry','grab','release','bank_l','bank_r','strafe_l','strafe_r'].includes(action))up=(action==='whip'?3.95:2.15)*scale;
  }
  animal.position.y=up;travel=up;
}
function select(key){
  action=key;$('clip').value=key;frame=0;shots=[];
  if(key.startsWith('cast')){
    const b=key.includes('ball')?fireball(def.fly.soar.breath):def.fly.soar.breath;
    span=b.ticks+(element==='poison'?79:15);
    pose(b.release);
    const p=jaw(), v=breathVelocity(b,0,key.endsWith('_air')?-.253:0);
    const life=Math.min(7.3*scale/b.speed,b.reach/b.speed);
    shots.push({b,p,v,at:b.release,life,end:breathPoint(p,v,b.gravity,life)});
  }else span=rig.clips.get(key).frames;
  pose(0);
}
function reset(){
  const air=['fly','glide','cast_air','cast_ball_air','hover','bank_l','bank_r','attack_air','fly_fast','carry','dive'].includes(action), breath=action.startsWith('cast');
  const fit=Math.max(1,1.46/camera.aspect), cloud=breath&&element==='poison';
  controls.target.set(0,(air?3.7:action==='whip'?5.85:action==='take_off'||action==='alight'?3:2)*scale,(cloud?4.75:breath?3.7:-.86)*scale);
  const dist=(cloud?24.8:breath?21.7:air?16:action==='whip'?17.2:11.6)*fit*scale;
  camera.position.set(.84,air?.5:.22,breath?.18:.54).normalize().multiplyScalar(dist).add(controls.target);controls.update();
}
for(const e of ELEMENTS){
  const b=document.createElement('button');
  b.innerHTML='<i style="color:'+hex(BREATHS[e].colors[1])+'"></i>'+title(e);
  b.onclick=()=>{element=e;rebuild();if(action.startsWith('cast'))reset()};$('elements').append(b);
}
$('rank').onchange=()=>{rebuild();reset()};
$('lod').onchange=rebuild;
$('clip').onchange=()=>{select($('clip').value);reset()};
$('restore').onclick=restore;$('home').onclick=reset;
$('auto').onclick=()=>{$('auto').classList.toggle('on',controls.autoRotate=!controls.autoRotate)};
$('portrait').onclick=()=>{
  const s=rig.sockets.get('head');boneToModel(rig.solved,s.bone,s.x,s.y,s.z,mouth);
  controls.target.set(mouth[0],mouth[1]+travel,mouth[2]);
  camera.position.set(2.4,.65,2.55).multiplyScalar(scale).add(controls.target);controls.update();
};
function play(on){playing=on;$('play').textContent=on?'Pause':'Play'}
$('play').onclick=()=>play(!playing);
function cast(ball){
  const fly=action.endsWith('_air')||['fly','glide','dive','hover','whip','fly_fast'].includes(action);
  select('cast'+(ball?'_ball':'')+(fly?'_air':''));
  reset();play(true);
}
$('cast').onclick=()=>cast(false);
$('ball').onclick=()=>cast(true);
$('vault').onclick=()=>{select('whip');reset();play(true)};
$('timeline').oninput=()=>{play(false);frame=+$('timeline').value/1000*(span-1)};
window.onkeydown=e=>{if(e.target.type==='color'||(e.target.tagName==='INPUT'&&e.code==='Space'))return;if(e.code==='Space'){e.preventDefault();play(!playing)}if(e.key==='b')$('cast').click();if(e.key==='f'&&element==='fire')$('ball').click();if(e.key==='v')$('vault').click()};
const resize=()=>{const el=$('stage').parentNode;camera.aspect=el.clientWidth/el.clientHeight;camera.updateProjectionMatrix();renderer.setSize(el.clientWidth,el.clientHeight,false)};
window.onresize=resize;resize();rebuild();reset();
function jaw(){
  const s=rig.sockets.get('mouth');
  boneToModel(rig.solved,s.bone,s.x,s.y,s.z,mouth);
  return [mouth[0],mouth[1]+travel,mouth[2]];
}
const sheets=[], plane=new T.PlaneGeometry(2,2);
const across=new T.Vector3(), along=new T.Vector3(), toward=new T.Vector3();
let count=0;
function tint(v,color){v.set((color>>16)/255,((color>>8)&255)/255,(color&255)/255)}
function stroke(a,z,r,shape,time,hot,rim,opacity){
  if(count===sheets.length){
    const material=new T.ShaderMaterial({
      transparent:true,depthWrite:false,side:T.DoubleSide,forceSinglePass:true,toneMapped:false,
      blending:T.CustomBlending,blendSrc:T.OneFactor,blendDst:T.OneMinusSrcAlphaFactor,
      uniforms:{hot:{value:new T.Vector3()},rim:{value:new T.Vector3()},kind:{value:0},clock:{value:0},strength:{value:1}},
      vertexShader:`varying vec2 corner;
      void main(){corner=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
      fragmentShader:WYVERN_LIGHT+`
      varying vec2 corner;
      uniform vec3 hot,rim;
      uniform int kind;
      uniform float clock,strength;
      void main(){gl_FragColor=wyvernLight(corner,kind,clock,hot,rim)*strength;}`
    });
    const mesh=new T.Mesh(plane,material);
    mesh.matrixAutoUpdate=false;mesh.frustumCulled=false;
    sheets.push(mesh);scene.add(mesh);
  }
  const mesh=sheets[count++], u=mesh.material.uniforms;
  mesh.visible=true;
  u.clock.value=time;u.kind.value=shape;u.strength.value=opacity;
  tint(u.hot.value,hot);tint(u.rim.value,rim);
  mesh.position.fromArray(a);along.fromArray(z).sub(mesh.position).multiplyScalar(.5);
  mesh.position.add(along);
  toward.copy(camera.position).sub(mesh.position).normalize();
  across.crossVectors(along,toward);
  if(across.lengthSq()<.0000001){
    across.set(1,0,0).applyQuaternion(camera.quaternion);
    along.crossVectors(toward,across).setLength(r);
  }
  across.setLength(r);
  mesh.matrix.makeBasis(across,along,toward).setPosition(mesh.position);
  mesh.matrixWorldNeedsUpdate=true;
}
function effects(){
  count=0;
  for(const shot of shots){
    const {p,v,b,end,life}=shot;
    const t=(frame-shot.at)/30;
    if(t<0)continue;
    if(b.count>1){
      const sample=Math.max(0,t-streamTime(b)+b.interval/30);
      const live=breathLight(stroke,b,STREAM_HIT,1,jaw(),end,t,sample);
      if(live && element==='lightning')for(const sign of [-1,1]){
        breathLight(stroke,b,FORK,2,end,[sign*2.1,end[1]-.72,end[2]+1.25],t%.163);
      }
    }else if(t<=life)breathLight(stroke,b,LAUNCH,1,p,v,t);
    else breathLight(stroke,b,CONTACT,1,end,v,t-life);
  }
  for(let i=count;i<sheets.length;i++)sheets[i].visible=false;
}
let prev=performance.now();
function render(now){
  if(playing)frame=(frame+Math.min(75,now-prev)*.03*+$('speed').value)%span;
  prev=now;
  pose(frame);
  const {rot,pos}=rig.solved;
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
  driver.visible=!def.wildOnly&&$('rider').checked;
  if(driver.visible){
    const bone=model.skeleton.bones[rig.sockets.get('seat').bone];
    driver.position.copy(bone.position);driver.quaternion.copy(bone.quaternion);
  }
  controls.update();effects();
  $('timeline').value=Math.min(1000,Math.round(frame/(span-1)*1000));$('tick').textContent=String(Math.floor(frame)).padStart(3,'0');
  renderer.render(scene,camera);
}
window.roost={focus(i){const h=rig.sockets.get(i==="snout"?"head":"seat");boneToModel(rig.solved,h.bone,h.x,h.y,h.z,mouth);controls.target.set(mouth[0],mouth[1]+travel+.2,mouth[2]);camera.position.set(3.15,0.7,1.5).add(controls.target);controls.update();render(prev)},set(e,r,a,t,l=0){
  play(false);element=e;$('rank').value=r;$('lod').value=l;rebuild();select(a);frame=t;reset();render(prev);
},get report(){return {element,rank,action,frame,count,triangles:renderer.info.render.triangles}}};
$('load').hidden=true;
let dirty=true;
controls.addEventListener('change',()=>{dirty=true});
for(const event of ['click','change','input','keydown','resize'])window.addEventListener(event,()=>{dirty=true});
function loop(now){
  const ready=!software||now-prev>=80||dirty;
  if(ready&&(playing||dirty||controls.autoRotate)){dirty=false;render(now)}
  else if(!playing)prev=now;
  if(!still)requestAnimationFrame(loop);
}
if(!still)loop(prev);
