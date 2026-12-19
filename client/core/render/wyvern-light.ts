// Analytic emissive surfaces shared by the WebGL detail pass and the local viewer.
// Like Meridian's exhaust, a steady spine carries travelling compression bands.
// The channel axis is y, the cross section x. Output is premultiplied display
// colour with an additive fringe, before the game's HDR transform.
export const WYVERN_LIGHT = `
float wyHash(vec2 p) {
  vec3 v = fract(p.xyx * vec3(.1031,.11369,.13787));
  v += dot(v,v.yzx+19.19);
  return fract((v.x+v.y)*v.z);
}
float wyNoise(vec2 p) {
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(wyHash(i),wyHash(i+vec2(1,0)),f.x),
             mix(wyHash(i+vec2(0,1)),wyHash(i+vec2(1)),f.x),f.y);
}
float wyBell(float x) { return exp2(-x*x); }
float wyLine(float d,float w,float px) {
  return 1.0-smoothstep(w*.45,w+px,abs(d));
}
float wyBolt(float t,float seed,float steps) {
  float x=t*steps;
  return mix(wyHash(vec2(floor(x),seed)),wyHash(vec2(floor(x)+1.0,seed)),fract(x))-.5;
}
vec4 wyvernLight(vec2 c, int kind, float sec, vec3 hot, vec3 rim) {
  float t=c.y*.5+.5, x=c.x, r=length(c);
  float px=clamp(fwidth(x)*.66,.001,.095);
  float ends=smoothstep(0.0,.014,t)*(1.0-smoothstep(.976,1.0,t));
  float halo=1.0-smoothstep(.69,1.0,r);
  if(kind==13) {
    float fringe = wyBell(2.45*x);
    float streak = wyBell(8.0*x)*(.62+.38*sin(6.283*t-16.0*sec));
    vec3 light = mix(rim,hot,.72)*fringe*.67+hot*streak*.87;
    return vec4(light, .17*fringe+.28*streak)*ends;
  }
  if(kind==12) {
    // Forks crawl out along the bell. Each pair shares its first bend.
    float sector = atan(c.y,c.x+.00001)*1.27324 + .23*sin(5.0*sec);
    float seed = floor(sector) + 8.0*floor(sec*11.0);
    float bend = .65*wyBolt(r,seed,6.0)+.35*wyBolt(r,seed,18.0);
    float d = (fract(sector)-.5-bend)*r;
    float fork = d + max(0.0,r-.31)*(.29+.43*wyBolt(r,seed+19.0,15.0));
    float span = max(.002,px);
    float wire = wyLine(d,.009,span)+.61*wyLine(fork,.005,span);
    float aura = .38*wyBell(15.0*d)+.28*wyBell(20.0*fork);
    float core = wyBell(r*6.7);
    vec3 light = vec3(.83,.98,1.0)*wire+hot*(aura+.63*core)+rim*.44*wyBell(2.2*r);
    return vec4(light,clamp(.85*wire+.31*aura+.37*core,0.0,1.0))*halo;
  }
  if(kind==11) {
    // The socket's plasma dial carries its completed fraction in the red byte of the second colour.
    float a=fract(atan(c.x,c.y+.00001)*.159155+1.0);
    float q=rim.r;
    float w=clamp(fwidth(r),.002,.11);
    float track=wyLine(r-.82,.043,w);
    float segment=mix(smoothstep(.045,.14,abs(fract(a*24.0)-.5)),.81,smoothstep(.03,.09,w));
    float lit=step(a,q);
    float head=wyBell((a-q)*62.0);
    vec2 p=c*1.64;
    float z=sqrt(max(0.0,1.0-dot(p,p)));
    float cloud=wyNoise(4.6*p/(.65+z)+vec2(sec,-2.4*sec));
    float vein=wyBell((cloud-.53)*12.0);
    float sphere=1.0-smoothstep(.58,.61+w,r);
    float limb=wyBell((r-.53)*16.0);
    float core=wyBell(r*5.6)*(.86+.14*sin(6.0*sec));
    vec3 power=hot*(.20+.52*cloud+.56*limb+.54*vein)+vec3(.94,.98,1.0)*(core+.31*limb+.42*vein*z);
    vec3 dial=hot*(.24+.76*lit)+vec3(.65,.88,1.0)*(.26*lit+head);
    vec3 glow=hot*(.39*wyBell(2.2*r)+.22*wyBell((r-.82)*12.0)*lit);
    return vec4(sphere*power+track*dial*segment+glow,.83*sphere+track*(.38+.52*lit)*segment);
  }
  if(kind==2 || kind==3 || kind==14) {
    // A linked hierarchy of angular discharges. The main conductor stays
    // lit while the two side paths restrike on different clocks.
    float n=kind==2 ? 22.0 : 10.0;
    float seed=floor(sec*14.0), fine=floor(sec*31.0);
    float swell=sin(3.14159*t);
    float path=(.76*wyBolt(t,seed,n*.32)+.31*wyBolt(t,fine,n)+.21*wyBolt(t,fine+11.0,2.4*n))*swell;
    if(kind==14) {
      float signArc = sin(sec*3.1) > 0.0 ? 1.0 : -1.0;
      path = path*.79 + signArc*swell*.43;
    }
    float dx=x-path;
    float side=dx-swell*(.70*wyBolt(t,seed+5.0,n)+.27*sin(t*16.0+sec*17.0));
    float whip=dx+swell*(.43*wyBolt(t,fine+7.0,n*1.5)+.14);
    float white=wyLine(dx,.041,px)+.58*wyLine(side,.016,px)+.39*wyLine(whip,.013,px);
    float arc=wyBell(dx*7.9)+.39*wyBell(side*15.0)+.28*wyBell(whip*14.0);
    vec3 col=vec3(.84,.99,1.0)*white+hot*arc*.86+rim*wyBell(dx*2.55)*.53;
    return vec4(col,clamp(white+arc*.28,0.0,1.0))*ends*(1.0-smoothstep(.8,1.0,abs(x)));
  }
  if(kind==0 || kind==1 || kind==6 || kind==7) {
    bool ice=kind==1, wake=kind>=6;
    float s=wake ? 1.0-t : t;
    float q=sec*(ice ? 4.3 : 3.1);
    float width=wake ? .56-.39*s : .118+s*(ice ? .62 : .70);
    float bend=s*(.102*sin(s*7.2-q*1.5)+.037*sin(s*19.0-q*4.1));
    float y=(x-bend)/width;
    float u=s*6.0-q;
    float curl=wyNoise(vec2(u,y*1.9+.32*sin(u*3.0)))-.5;
    float drift=wyNoise(vec2(2.5*u+curl,y*6.1+curl))-.5;
    float edge=abs(y)+(.22+.48*s)*(curl+drift*.58);
    float cells=.5+.5*cos(5.9*u+5.4*edge+2.4*curl);
    // Let the outer tongues fall away first. A wake dissipates along its
    // length while the centre of a jet reaches the actual contact point.
    float tip=s*(1.0+.16*edge*edge)+curl*.11;
    float envelope=(1.0-smoothstep(wake ? .39 : .86,1.03,tip))*(1.0-smoothstep(.82,1.0,abs(x)));
    float core=wyBell(edge*2.05)*(.78+.22*cells);
    float heat=(1.0-smoothstep(.26,1.0,edge))*(.88+.24*cells);
    float flame=1.0-smoothstep(.78,1.24,edge);
    float sheath=wyBell(y*.76);
    vec3 color;
    if(ice) {
      // Refracting ribs and short facets stream along the two outer edges.
      float helix=wyLine(y-.59*sin(u*1.87+curl),.037,px/width)
                 +wyLine(y+.55*sin(u*1.87+curl+.86),.026,px/width);
      vec2 tile=vec2(u*1.9+y*.24,y*2.6);
      vec2 d=fract(tile)-.5;
      float shard=(1.0-smoothstep(.72,1.0,abs(d.x)*2.4+abs(d.y+d.x*.45)*5.5))*step(.54,wyHash(floor(tile)))*(1.0-smoothstep(.82,1.3,abs(y)));
      color=rim*(.36*sheath+.37*flame)+hot*(.44*heat+.40*helix+.66*shard)+vec3(.95,1,1)*(.68*core+.5*shard);
      flame=.53*flame+.45*core;
    } else {
      float lick=wyBell((edge-.68+.18*sin(u*6.0+y*4.0))*8.0);
      float streak=wyBell((y-.21*sin(3.7*u+drift*3.0))*5.0);
      color=rim*(.80*flame+.30*sheath)+hot*(.65*heat+.40*lick)+vec3(1,.95,.65)*(.83*core+.35*streak)*(1.0-.54*s);
      if(kind==7) color=rim*.64*sheath+hot*(.32*flame+.67*lick)+vec3(.84,1,.32)*core;
    }
    return vec4(color,clamp(.86*flame+.18*core,0.0,1.0))*envelope*ends;
  }
  if(kind==4 || kind==5) {
    // Spherical surface, moving veins, a receding limb and a specular cap.
    vec2 p=c*1.78;
    float z=sqrt(max(0.0,1.0-dot(p,p)));
    vec2 surf=p/(.8+z);
    float cloud=wyNoise(surf*4.0+vec2(sec*2.1,-sec*3.2));
    float vein=wyNoise(surf*8.0+vec2(cloud*2.7,sec*3.1));
    float shell=1.0-smoothstep(.94,1.03,length(p)+.12*(cloud-.5));
    float fil=wyBell((vein-.56)*15.0);
    float crown=wyBell((length(p)-.89)*10.0);
    float glint=wyBell(length(p-vec2(-.31,.42))*6.1);
    vec3 color=rim*(.70+.24*cloud)+hot*(.32+.55*cloud+.5*fil);
    color+=vec3(1,.96,.55)*(kind==4 ? .84*z*z : .23*fil)+vec3(.99,1,.81)*(glint+.41*crown);
    if(kind==4) {
      float crust=1.0-smoothstep(.3,.75,.5*cloud+.5*vein);
      color=mix(color,vec3(.7,.067,.004),.83*crust*(1.0-.8*fil));
      color+=hot*(.54*crown+.34*fil);
    } else color=mix(vec3(.014,.16,.092),color,.28+.45*cloud+.43*crown+.48*glint);
    return vec4(color*shell+hot*.36*wyBell(r*2.1),shell)*halo;
  }
  if(kind==10) {
    // The cloud describes the active damage radius. Vapour rolls inward
    // and dissolves into the air, leaving a thin luminous boundary.
    vec2 p=c; p.y=p.y*1.35-.12;
    float a=wyNoise(p*3.7+vec2(.32*sec,-.67*sec));
    float haze=wyNoise(p*8.0+a*2.6-vec2(0,sec*1.08));
    float gas=(1.0-smoothstep(.42,.98,length(p)+(a-.5)*.34))*smoothstep(.08,.76,haze*.64+a*.48);
    float ring=wyBell((length(vec2(c.x,c.y*3.7))-.89)*36.0);
    return vec4(rim*.59*gas+hot*(.47*gas*gas+.34*ring),gas*.65+ring*.13)*halo;
  }
  float theta=atan(c.y,c.x+.00001);
  float rays=pow(abs(cos(theta*6.0+sin(theta*4.0+sec*6.0))),8.0);
  if(kind==9) {
    float u=1.0-(1.0-sec)*(1.0-sec);
    float shock=wyBell((r-u*.89)*29.0);
    float bloom=wyBell(r/(.09+.56*u));
    float shards=rays*wyBell((r-u*.71)*8.0);
    return vec4(hot*(shock*.68+bloom+.65*shards)+rim*wyBell(r*2.2),.51*bloom+.24*shock)*halo*(1.0-sec);
  }
  float star=wyBell(r*(kind==8 ? 6.0 : 4.3)) + .4*rays*wyBell(r*2.6);
  float flash=.88+.12*sin(sec*57.0);
  return vec4((hot*wyBell(r*2.34)+vec3(1)*star)*flash,star*.72)*halo;
}
`;
