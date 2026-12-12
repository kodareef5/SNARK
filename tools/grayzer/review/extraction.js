import * as T from 'three';
import { COLLECTOR_LIGHT } from '../../../client/core/render/collector-light.ts';

// A shared analytic field, a lit contact surface and a solid-to-voxel cut
// through the deposit. All motion can be scrubbed forward or backward.
export function extraction(scene, rock, deposit) {
  const phase={value:0}, gain={value:0}, cut={value:2}, node=new T.Group();
  scene.add(node);
  const flare=(layer,size)=>{
    const m=new T.ShaderMaterial({
      uniforms:{phase,gain},transparent:true,blending:T.CustomBlending,blendSrc:T.SrcAlphaFactor,blendDst:T.OneFactor,blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor,
      depthWrite:false,side:T.DoubleSide,forceSinglePass:true,
      vertexShader:`varying vec2 st;
      void main(){st=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:COLLECTOR_LIGHT+`
      varying vec2 st;uniform float phase,gain;
      void main(){gl_FragColor=vec4(collectorLight(st,phase,${layer}.0,1.),gain);}`
    });
    const p=new T.Mesh(new T.PlaneGeometry(size,size),m);node.add(p);return p;
  };
  const cone=flare(0,1),lens=flare(1,3.7),contact=flare(1,8),scan=flare(2,8.3);
  scan.position.set(0,.08,26);scan.rotation.x=-Math.PI/2;
  const light=new T.PointLight(0x49ffee,40,8), tip=new T.PointLight(0x57fff0,15,4);
  node.add(light,tip);
  const end=new T.Vector3(),axis=new T.Vector3(),side=new T.Vector3(),normal=new T.Vector3();
  const material=rock.material.clone();
  rock.material=material;
  material.onBeforeCompile=s=>{
    s.uniforms.level=cut;
    s.vertexShader='varying vec3 ore;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nore=position;');
    s.fragmentShader='uniform float level; varying vec3 ore;\n'+s.fragmentShader.replace('#include <map_fragment>',`
      #include <map_fragment>
      vec3 voxel=floor(ore*6.);
      float lip=level-ore.y+.27*fract(sin(dot(voxel.xz,vec2(31.7,11.2)))*539.4);
      if(lip<0.)discard;
      float lines=step(.91,max(fract(ore.x*6.),fract(ore.z*6.)));
      totalEmissiveRadiance+=vec3(.048,1.4,1.18)*(4.*exp(-13.*lip)+lines*exp(-2.5*lip));
    `);
  };
  // A deterministic array of cut cells. As the face recedes, the broken
  // material lifts in lanes before resolving into the light.
  const cells=new T.InstancedMesh(new T.BoxGeometry(),new T.MeshBasicMaterial({toneMapped:false}),104);
  cells.frustumCulled=false;node.add(cells);
  const cell=new T.Object3D(),c=new T.Color(),fract=x=>x-Math.floor(x);
  for(let i=0;i<cells.count;i++)cells.setColorAt(i,c.set(i%9===0?0xffbc54:i%3?0x75ffff:0x17c9c4));
  const ease=x=>(x=T.MathUtils.clamp(x,0,1),x*x*(3-2*x));
  return (enabled,frame,start,camera)=>{
    deposit.visible=enabled;
    node.visible=enabled&&frame>10&&frame<62;
    if(!enabled)return;
    const u=ease((frame-14)/44);
    cut.value=1.62-1.89*u;
    if(!node.visible)return;
    const h=Math.max(.12,cut.value*1.5+.19);
    end.set(0,h,26);
    phase.value=(frame-10)/9;
    gain.value=ease((frame-10)/6)*(1-ease((frame-55)/7));
    const len=axis.subVectors(end,start).length();
    axis.normalize();side.subVectors(camera.position,start).cross(axis).normalize();
    normal.crossVectors(side,axis);
    cone.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(side,axis,normal));
    cone.position.lerpVectors(start,end,.5);cone.scale.set(7.6,len,1);
    lens.position.copy(start);contact.position.copy(end);
    for(const p of [lens,contact])p.quaternion.copy(camera.quaternion);
    tip.position.copy(start).addScaledVector(axis,.24);
    light.position.copy(end).addScaledVector(axis,-1.1);
    light.intensity=46*gain.value;tip.intensity=16*gain.value;
    for(let i=0;i<cells.count;i++){
      const t=fract((frame-10)/21+i*.618034),theta=i*2.4+t*.72;
      const r=(.54+1.65*fract(i*.41421))*(1-t)**1.45;
      cell.position.lerpVectors(end,start,.73*t**1.65);
      cell.position.x+=r*Math.cos(theta);
      cell.position.z+=r*Math.sin(theta);
      cell.position.y+=t*.7;
      cell.rotation.set(t*.91,i+t,.5*t);
      cell.scale.setScalar((.08+.14*fract(i*.117))*Math.sin(Math.PI*t)**.48*gain.value*(1-t*.6));
      cell.updateMatrix();cells.setMatrixAt(i,cell.matrix);
    }
    cells.instanceMatrix.needsUpdate=true;
  };
}
