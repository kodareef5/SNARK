// Heights are in millimetres. Each periodic recipe covers half its painted tile at its original texel density.
import { TILED_GLSL } from "../tiled-noise.ts";

const NOISE = `
${TILED_GLSL}
float periodicNoise(vec2 p, ivec2 frequency, int seed) {
  ivec2 cycles = max(ivec2(1), ivec2(floor(vec2(frequency) * PERIOD + 0.5)));
  p *= vec2(cycles) / (PERIOD * vec2(frequency));
  return tiled(p.x, p.y, cycles.x, cycles.y, seed);
}
float signedNoise(vec2 u,int n,int s) {
  return periodicNoise(u*float(n),ivec2(n),s)*2.-1.;
}
float octaves(vec2 u,int n,int s,int o) {
  float a=1.,t=0.,w=0.;
  for(int i=0;i<o;i++) {
    t+=a*signedNoise(u,n,s+i*31);
    w+=a;
    a*=.55;
    n*=2;
  }
  return t/w;
}
// Scattered blobs, one at most to a cell: how deep in one the point is, 0 to 1, and its number. r is in cells.
vec2 blobs(vec2 u,int n,int s,float share,float r0,float r1,float rag,float edge) {
  int cycles=max(1,int(floor(float(n)*PERIOD+.5)));
  vec2 p=u*float(cycles)/PERIOD;
  p+=rag*vec2(signedNoise(u,n*5,s+7)+.6*signedNoise(u,n*11,s+8),signedNoise(u,n*5,s+9)+.6*signedNoise(u,n*11,s+10));
  ivec2 i=ivec2(floor(p));
  float best=0.,id=0.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++) {
    ivec2 c=i+ivec2(x,y),w=ivec2(wrapi(c.x,cycles),wrapi(c.y,cycles));
    if(hash3(w.x,w.y,s)>share)continue;
    float k=hash3(w.x,w.y,s+3);
    vec2 d=vec2(c)+vec2(hash3(w.x,w.y,s+1),hash3(w.x,w.y,s+2))-p;
    float a=hash3(w.x,w.y,s+4)*6.2832,e=mix(.6,1.,hash3(w.x,w.y,s+5));
    d=vec2(d.x*cos(a)+d.y*sin(a),(d.y*cos(a)-d.x*sin(a))/e);
    float r=mix(r0,r1,k*k*k);
    float v=(1.-smoothstep(r*edge,r,length(d)))*mix(.45,1.,hash3(w.x,w.y,s+6));
    if(v>best) {
      best=v;
      id=k;
    }
  }
  return vec2(best,id);
}
// Broken stone: each cell its own tilted face, its edge a small step.
float facets(vec2 u,int n,int s,float tilt,float step_,float rag) {
  int cycles=max(1,int(floor(float(n)*PERIOD+.5)));
  vec2 p=u*float(cycles)/PERIOD+rag*vec2(octaves(u,n*2,s+7,2),octaves(u,n*2,s+9,2));
  ivec2 i=ivec2(floor(p));
  float b=99.,h=0.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++) {
    ivec2 c=i+ivec2(x,y),w=ivec2(wrapi(c.x,cycles),wrapi(c.y,cycles));
    vec2 d=p-vec2(c)-vec2(hash3(w.x,w.y,s),hash3(w.x,w.y,s+1));
    float q=dot(d,d);
    if(q<b) {
      b=q;
      float a=hash3(w.x,w.y,s+2)*6.2832;
      h=dot(d,vec2(cos(a),sin(a)))*tilt*(.4+hash3(w.x,w.y,s+3))+(hash3(w.x,w.y,s+4)-.5)*step_;
    }
  }
  return h;
}
`;
const GRAIN = `
// Each recipe returns height in millimetres and a light multiplier.
vec2 grain(int layer,vec2 u) {
  float h=0.,l=1.;
  // Weathered limestone and its dark crust share the same pits.
  if(layer==0||layer==1) {
    vec2 a=blobs(u,17,11,.95,.05,.15,.045,.6),b=blobs(u,40,21,.75,.07,.19,.05,.5),c=blobs(u,105,31,.7,.12,.28,.06,.3);
    float d=blobs(u,190,41,.7,.2,.4,.1,.2).x;
    h=-15.*a.x-5.*b.x-1.3*c.x-.6*d+.55*octaves(u,170,51,2)+.8*octaves(u,24,52,2);
    float dark=max(max(a.x,b.x*.85),max(c.x*.6,d*.35));
    l=layer==0?1.10-.62*dark+.10*octaves(u,150,53,2):1.06-.55*dark+.34*octaves(u,90,54,3);
  }
  // The fresh limestone beneath the crust.
  else if(layer==2) {
    vec2 a=blobs(u,62,61,.8,.09,.2,.05,.5);
    float w=octaves(u,26,62,3);
    h=-9.*a.x*a.x+3.4*(1.-abs(w)*2.2)+2.0*octaves(u,55,63,3);
    l=1.-.14*a.x+.09*octaves(u,200,64,2)+.05*w;
  }
  // Bark leaves two directions of narrow ridges.
  else if(layer==3) {
    float w=octaves(u,3,71,3),g=smoothstep(-.12,.12,octaves(u,4,79,2));
    vec2 b=vec2(u.x+.02*octaves(u,9,73,2),u.y+.07*w),c=vec2(u.y+.02*octaves(u,9,83,2),u.x+.07*w);
    float s=mix(periodicNoise(b*vec2(22.,150.),ivec2(22,150),74),periodicNoise(c*vec2(22.,150.),ivec2(22,150),84),g)*2.-1.;
    float t=mix(periodicNoise(b*vec2(50.,320.),ivec2(50,320),75),periodicNoise(c*vec2(50.,320.),ivec2(50,320),85),g)*2.-1.;
    float z=octaves(u,16,76,3);
    h=-1.5*pow(max(0.,s*.8+.35*z),1.5)+.40*t+.4*z+.2*octaves(u,160,77,2);
    l=1.+.15*clamp(h,-1.2,.6)+.16*octaves(u,12,78,4);
  }
  // Cast concrete has scattered bubbles.
  else if(layer==7) {
    vec2 a=blobs(u,70,131,.35,.07,.16,.04,.5);
    h=-3.2*a.x+.75*octaves(u,34,132,4)+.16*octaves(u,300,133,1);
    l=1.-.3*a.x+.17*octaves(u,10,134,4)+.06*octaves(u,260,135,1);
  }
  // Broken concrete shows aggregate.
  else if(layer==8) {
    vec2 a=blobs(u,31,141,.75,.10,.27,.09,.6),b=blobs(u,36,151,.6,.06,.17,.05,.5),c=blobs(u,90,161,.5,.1,.28,.08,.4);
    float m=1.-step(.05,a.x);
    h=9.*a.x-9.*b.x*m-3.*c.x*m+2.8*octaves(u,42,142,4);
    l=.97+.45*smoothstep(0.,.25,a.x)-.28*b.x*m-.2*c.x*m+.10*octaves(u,240,143,2);
  }
  // Cracked stucco over a rough trowelled finish.
  else if(layer==11) {
    float f=octaves(u,5,211,5),e=smoothstep(-.015,.015,f),g=smoothstep(-.2,.2,octaves(u,4,218,2));
    vec2 q=u+.03*vec2(octaves(u,6,212,2),octaves(u,6,213,2));
    float t=mix(periodicNoise(q*vec2(90.,330.),ivec2(90,330),214),periodicNoise(q.yx*vec2(90.,330.),ivec2(90,330),219),g)*2.-1.;
    float cr=1.-smoothstep(0.,.004,abs(octaves(u,2,217,4)-.1));
    h=.5*e+.5*t+.3*signedNoise(u,420,215)+.25*octaves(u,40,220,3)-.5*cr-1.4*blobs(u,22,216,.3,.04,.12,.06,.6).x;
    l=1.+.10*t+.06*signedNoise(u,300,218)-.1*cr;
  }
  // Rust pits the exposed metal.
  else {
    float f=octaves(u,12,221,5)+.5*octaves(u,110,222,2),p=smoothstep(.10,.26,f);
    h=.8*facets(u,120,223,1.,.8,.6)+.7*signedNoise(u,240,224)+.7*p*(.5+.5*signedNoise(u,130,228))+.3*octaves(u,20,226,3);
    l=.84+1.0*p*(.75+.5*signedNoise(u,300,225))+.16*octaves(u,180,227,2);
  }
  return vec2(h,l);
}
`;

export const ROCK_HEIGHT_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform int uLayer;
out vec2 heightLight;
#define PERIOD 0.5
${NOISE}${GRAIN}
void main() { heightLight = grain(uLayer, gl_FragCoord.xy / 1024.0); }
`;

export const ROCK_FINISH_FRAGMENT = `#version 300 es
precision highp float;
uniform highp sampler2D uHeight;
uniform vec3 uFinish;
out vec4 colour;
float heightAt(ivec2 p) { return texelFetch(uHeight, (p + 512) % 512, 0).r; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 slope = vec2(heightAt(p + ivec2(1,0)) - heightAt(p - ivec2(1,0)),
                    heightAt(p + ivec2(0,1)) - heightAt(p - ivec2(0,1))) * uFinish.x;
  vec2 normal = vec2(-slope.x, slope.y) * inversesqrt(1.0 + dot(slope,slope));
  float light = 1.0 + (texelFetch(uHeight,p,0).g - uFinish.y) * uFinish.z;
  colour = vec4(sqrt(clamp(light,0.42,1.8)*0.5), normal*0.5+0.5, 1.0);
}
`;
