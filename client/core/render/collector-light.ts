// One optical profile for both game tiers and the inspection yard. Coordinates
// run from -1 to 1 across the light, and from the intake to the ore along it.
export const COLLECTOR_LIGHT = `
float gzBell(float d) { return exp2(-d*d); }
float gzHash(vec2 p) { return fract(52.982*fract(dot(p,vec2(.06711,.005837)))); }
vec3 collectorLight(vec2 uv,float phase,float layer,float lock) {
  vec3 mint=vec3(.12,1.,.82), azure=vec3(.035,.35,1.), white=vec3(.92,1.,1.);
  float t=phase*6.2831853, pulse=.88+.12*cos(t);
  if(layer>1.5){
    // Projected alignment marks and an expanding ripple on the contact plane.
    float d=length(uv), a=atan(uv.y,uv.x);
    float ring=gzBell((d-.59)*112.)*(.24+.76*smoothstep(.2,.27,abs(sin(3.*a+.22*t))));
    float gauge=gzBell((d-.66)*63.)*smoothstep(.80,.86,cos(48.*a));
    float trail=gzBell((d-.38-.51*fract(phase))*34.)*(1.-fract(phase));
    return mint*(.72*ring+.59*gauge+.41*trail)+azure*.37*gzBell(d*2.2);
  }
  if(layer>.5){
    float r=length(uv);
    float star=gzBell(uv.y*52.)*gzBell(uv.x*2.6);
    return pulse*(white*(gzBell(r*9.)+.41*star)+mint*.56*gzBell(r*4.)+azure*.34*gzBell(r*2.1));
  }
  float h=uv.y*.5+.5, x=abs(uv.x);
  float radius=.046+.78*h;
  float r=x/radius, rim=abs(r-1.);
  // Chord length through the tapered field. Filaments sit at distinct
  // azimuths, with opposite phases on the two faces of the cone.
  float chord=sqrt(max(0.,1.-r*r)), a=asin(clamp(uv.x/radius,-1.,1.));
  float scan=fract(h*3.0+phase);
  float band=gzBell((scan-.5)*10.);
  float flux=.5+.5*cos(38.*h-2.3*chord+t);
  float lane=pow(.5+.5*cos(19.*a+1.8*h+.45*sin(5.*h+t)),12.);
  float seam=gzBell(rim*66.)+.26*gzBell(rim*13.);
  float focus=gzBell(x/(.026+.016*h));
  float haze=.19*gzBell(r*1.32)+.08*gzBell((r-.77)*2.);
  vec3 light=azure*haze+mint*(.10+.16*flux+.18*band+.18*lane)*chord;
  light+=mix(azure,mint,h)*seam*.65+mint*.31*gzBell(x/(.068+.09*h));
  light+=white*(.44+.25*flux+.24*band)*focus;
  // Quantized fragments accelerate back up the tractor field. They occupy
  // fixed lanes, so a paused frame or a slower renderer shows the same stream.
  vec2 grid=vec2((uv.x/radius)*15.,(1.-h)*47.-phase*6.);
  vec2 cell=floor(grid), q=abs(fract(grid)-.5);
  float rand=gzHash(vec2(cell.x,mod(cell.y,6.)));
  float bit=(1.-smoothstep(.21,.32,max(q.x,q.y*.72)))*step(.77,rand)*chord;
  light+=lock*(mix(mint,vec3(1.,.65,.16),step(.945,rand))*bit*1.7
              +azure*.44*gzBell((h-1.)*5.)*chord);
  return light*smoothstep(0.,.015,h)*(1.-smoothstep(.94,1.,h));
}
`;
