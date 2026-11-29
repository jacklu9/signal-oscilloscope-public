// Material coordinates are attached to the editable 3-D sheets. Each texel
// stores cloud density, spun fibres and edge threads; signal pigments stay live.
const clamp=x=>Math.max(0,Math.min(1,x));
function smooth(a,b,x){const t=clamp((x-a)/(b-a));return t*t*(3-2*t);}
function hash(i,j,seed){
  let n=Math.imul(i,1597334677)^Math.imul(j,3812015801)^Math.imul(seed,374761393);
  n=Math.imul(n^(n>>>16),2246822507);
  return ((n^(n>>>13))>>>0)/4294967295;
}
function noise(x,y,seed){
  const i=Math.floor(x),j=Math.floor(y),p=x-i,q=y-j;
  const u=p*p*(3-2*p),v=q*q*(3-2*q);
  const a=hash(i,j,seed),b=hash(i+1,j,seed),c=hash(i,j+1,seed),d=hash(i+1,j+1,seed);
  return a+u*(b-a)+v*((c-a)+u*(a-b-c+d));
}
const woven=[];
let loading;
export function weaveMap(layer){
  if(woven[layer])return woven[layer];
  const w=768,h=256,data=new Uint8Array(w*h*4),seed=31+29*layer;
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const u=i/(w-1),v=j/(h-1);
    const flow=.64*noise(u*8.3,v*2.95,seed)+.26*noise(u*16.6+7,v*5.90+3,seed+1)+.10*noise(u*33.2,v*11.8,seed+2);
    const swirl=.58*(flow-.5),x=u,y=v+[-.13,.09,.04,-.10][layer]*u+swirl;
    const warpA=noise(14*x,5*y,seed+3)-.5,warpB=noise(17*x+4,5.7*y,seed+4)-.5;
    const cx=29*x+1.62*warpA,cy=3.25*y+1.43*warpB;
    const cloud=.61*noise(cx,cy,seed+5)+.24*noise(2.02*cx+4,1.99*cy,seed+6)
      +.10*noise(4.09*cx,4.04*cy+5,seed+7)+.05*noise(8.1*cx,8.2*cy,seed+8);
    const smoky=.035+.965*smooth(.29,.71,cloud);
    const ribbon=.73*noise(13.5*x+.59*warpB,15.2*y+.60*warpA,seed+9)+.27*noise(27*x,30.4*y,seed+10);
    const filament=(1-smooth(.002,.029,Math.abs(ribbon-.505)))*smoky;
    const capillary=smooth(.47,.65,noise(12*x+.28*warpA,94*y+.28*warpB,seed+11));
    const k=4*(j*w+i);
    data[k]=255*smoky;data[k+1]=255*capillary;data[k+2]=255*filament;data[k+3]=255*clamp(swirl+.5);
  }
  return woven[layer]={w,h,data,thread:new Uint8Array(w*h)};
}
export const dreamSurface=`#version 300 es
precision highp float;
in vec3 world,n;in vec2 uv;layout(location=0) out vec4 pixel;layout(location=1) out vec4 through;
uniform sampler2D previous,weave,threadMask;uniform bool behind;
uniform vec3 eye,pigment,accent;uniform float opacity,band,blend;
void main(){
  if(behind){float d=texelFetch(previous,ivec2(gl_FragCoord.xy),0).r;if(gl_FragCoord.z>=d-.00000055)discard;}
  vec4 tex=texture(weave,uv);
  float fog=tex.r,silk=tex.g,line=tex.b,swirl=tex.a-.5,stitch=texture(threadMask,uv).r;
  float edge=smoothstep(.005,.165,min(uv.y,1.-uv.y));
  vec3 N=normalize(n),V=normalize(eye-world);
  float grazing=smoothstep(.32,.91,1.-abs(dot(N,V)));
  float tide=blend*mix(.02,.98,smoothstep(band-.22,band+.22,uv.x+.13*uv.y+.60*swirl));
  vec3 ink=mix(pigment,accent,tide);
  vec3 pearl=mix(ink,vec3(.70,.80,.90),.044*line+.014*grazing+.13*stitch);
  vec3 lit=pearl*(.22+.91*fog+.20*line+.038*silk+.08*abs(dot(N,normalize(vec3(-.4,-.38,.85)))));
  float thickness=edge*(.17+.90*fog+.22*grazing+.10*line+.24*stitch);
  float a=1.-pow(max(.00001,1.-opacity),thickness);
  through=vec4((1.-a)*mix(vec3(1.),ink,.12*a),a);
  if(a<.003)discard;
  pixel=vec4(lit*a,a);
}`;
export function shadeSilk(map,l,u,v,illum,grazing,out){
  // The fallback filters the same optical-density texture over each projected triangle.
  const x=clamp(u)*(map.w-1),y=clamp(v)*(map.h-1);
  const i=Math.floor(x),j=Math.floor(y), k=4*(j*map.w+i), p=x-i,q=y-j, d=map.data;
  const sx=i<map.w-1?4:0,sy=j<map.h-1?4*map.w:0;
  function channel(c){return ((1-q)*((1-p)*d[k+c]+p*d[k+sx+c])+q*((1-p)*d[k+sy+c]+p*d[k+sx+sy+c]))/255;}
  const fog=channel(0),silk=channel(1),line=channel(2),swirl=channel(3)-.5;
  const base=k/4,hx=sx/4,hy=sy/4,mask=map.thread;
  const stitch=((1-q)*((1-p)*mask[base]+p*mask[base+hx])+q*((1-p)*mask[base+hy]+p*mask[base+hx+hy]))/255;
  const edge=smooth(.005,.165,Math.min(v,1-v));
  const tide=l.colorBlend*(.02+.96*smooth(l.band-.22,l.band+.22,u+.13*v+.60*swirl));
  const light=.22+.91*fog+.20*line+.038*silk+.08*illum,glow=.044*line+.014*grazing+.13*stitch;
  for(let k=0;k<3;k++){
    const pigment=l.color[k]+(l.accent[k]-l.color[k])*tide,pearl=[.70,.80,.90][k];
    out[k]=(pigment+(pearl-pigment)*glow)*light;
  }
  const a=1-Math.pow(1-l.alpha,edge*(.17+.90*fog+.22*grazing+.10*line+.24*stitch));out[3]=a;
  for(let k=0;k<3;k++){const dye=l.color[k]+(l.accent[k]-l.color[k])*tide;out[k+4]=(1-a)*(1+.12*a*(dye-1));}
}
// Native octahedra are subpixel in the preview. Their projected dots use the
// same world coordinates, radii and emission, with fractional pixel coverage.
function halton(n,base){
  let value=0,p=1;while(n){p/=base;value+=(n%base)*p;n=Math.floor(n/base);}return value;
}
export const dust=Array.from({length:480},(_,index)=>{
  const i=index+1,q=halton(i,13),power=.12+1.10*halton(i,11)**4;
  return [-18+36*halton(i,2),-3+15*halton(i,3),-6+12*halton(i,5),.004+.018*halton(i,7)**5,
    (.46+.40*q)*power,(.68+.21*q)*power,(.92-.36*q)*power];
});
export const dustVertex=`#version 300 es
precision highp float;
layout(location=0) in vec4 mote;layout(location=1) in vec3 ink;
uniform mat4 vp;uniform float focalPixels;
out vec3 emitted;out float energy;
void main(){gl_Position=vp*vec4(mote.xyz,1.);float diameter=2.*focalPixels*mote.w/max(.05,gl_Position.w);
  gl_PointSize=max(1.,diameter);energy=min(1.,diameter*diameter);emitted=ink;}`;
export const dustFragment=`#version 300 es
precision highp float;
uniform sampler2D previous;uniform bool behind;
in vec3 emitted;in float energy;layout(location=0) out vec4 pixel;layout(location=1) out vec4 through;
void main(){
  if(behind){float d=texelFetch(previous,ivec2(gl_FragCoord.xy),0).r;if(gl_FragCoord.z>=d-.00000055)discard;}
  float a=energy*(1.-smoothstep(.24,.5,length(gl_PointCoord-.5)));if(a<.003)discard;
  through=vec4(vec3(1.-a),a);pixel=vec4(emitted*a,a);
}`;
