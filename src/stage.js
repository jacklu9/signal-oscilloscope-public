// The scope evaluates the same shape keys, colour bands and camera as Blender.
import {dreamSurface,weaveMap,shadeSilk,dust,dustVertex,dustFragment} from './material.js';

const objects = new WeakMap();
const finishes=[[1.21,.73,42,.19],[1.28,.78,61,.225],[1.28,.74,29,.26],[1.22,.69,51,.295]];
const clamp = (x,lo=0,hi=1) => Math.max(lo,Math.min(hi,x));
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit = a => {const n=Math.hypot(...a)||1;return a.map(x=>x/n);};
function cameraView(camera,aspect) {
  const eye=camera.position,back=unit(eye.map((x,i)=>x-camera.target[i]));
  const right=unit(cross(Math.abs(back[2])>.999?[0,1,0]:[0,0,1],back)), up=cross(back,right);
  const fl=2*camera.lens/(camera.sensor||36), near=.05,far=160;
  const a=(far+near)/(near-far), b=2*far*near/(near-far);
  return new Float32Array([
    fl*right[0],fl*aspect*up[0],a*back[0],-back[0],
    fl*right[1],fl*aspect*up[1],a*back[1],-back[1],
    fl*right[2],fl*aspect*up[2],a*back[2],-back[2],
    -fl*dot(right,eye),-fl*aspect*dot(up,eye),b-a*dot(back,eye),dot(back,eye)
  ]);
}
function coordinates(layer) {
  const [x,y,z]=layer.position, [a,b,c]=layer.rotation||[0,0,0], [sx,sy,sz]=layer.scale||[1,1,1];
  const ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b),cc=Math.cos(c),sc=Math.sin(c);
  return new Float32Array([cc*cb*sx,sc*cb*sx,-sb*sx,0,(cc*sb*sa-sc*ca)*sy,(sc*sb*sa+cc*ca)*sy,cb*sa*sy,0,
    (cc*sb*ca+sc*sa)*sz,(sc*sb*ca-cc*sa)*sz,cb*ca*sz,0,x,y,z,1]);
}
function topology(mesh){
  const {faces}=mesh, triangles=[];
  if(Array.isArray(faces[0]) || ArrayBuffer.isView(faces[0])){
    for(const face of faces)for(let i=1;i<face.length-1;i++)triangles.push(face[0],face[i],face[i+1]);
  }else for(let i=0;i<faces.length;i+=4)triangles.push(faces[i],faces[i+1],faces[i+2],faces[i],faces[i+2],faces[i+3]);
  return {...mesh,triangles:new Uint32Array(triangles),posed:new Float32Array(mesh.vertices.length),vertexNormals:new Float32Array(mesh.vertices.length)};
}
function normals(p,indices,n){
  n.fill(0);
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i]*3,b=indices[i+1]*3,c=indices[i+2]*3;
    const bx=p[b]-p[a],by=p[b+1]-p[a+1],bz=p[b+2]-p[a+2],cx=p[c]-p[a],cy=p[c+1]-p[a+1],cz=p[c+2]-p[a+2];
    const x=by*cz-bz*cy,y=bz*cx-bx*cz,z=bx*cy-by*cx;
    n[a]+=x;n[a+1]+=y;n[a+2]+=z;n[b]+=x;n[b+1]+=y;n[b+2]+=z;n[c]+=x;n[c+1]+=y;n[c+2]+=z;
  }
  for(let i=0;i<n.length;i+=3){const s=1/(Math.hypot(n[i],n[i+1],n[i+2])||1);n[i]*=s;n[i+1]*=s;n[i+2]*=s;}
  return n;
}

const surfaceVertex=`#version 300 es
precision highp float;
layout(location=0) in vec3 pos;layout(location=1) in vec3 nor;layout(location=2) in vec2 uvIn;
uniform mat4 model,vp;out vec3 world,n;out vec2 uv;
void main(){vec4 q=model*vec4(pos,1);world=q.xyz;uv=uvIn;n=transpose(inverse(mat3(model)))*nor;gl_Position=vp*q;}`;
const surfaceFragment=`#version 300 es
precision highp float;
in vec3 world,n;in vec2 uv;out vec4 pixel;
uniform sampler2D previous;uniform bool behind;
uniform vec3 eye,pigment,accent;uniform float opacity,band,blend;
uniform vec4 finish; // dye saturation, dye value, fibre count, fibre slant
// The reflected ray picks out the five editable rectangular studio lights.
// The projected half extents give each reflection the same long/short orientation as its source.
mat2x3 softBox(vec3 N,vec3 V,vec3 pos,vec3 aim,vec2 size,vec3 color,float power,float rough){
  vec3 toLight=pos-world;
  float distanceToLight=length(toLight);
  vec3 L=toLight/distanceToLight,dir=normalize(aim-pos);
  vec3 across=normalize(cross(dir,vec3(0.,0.,1.))),along=cross(across,dir);
  vec3 R=reflect(-V,N);
  float cosine=dot(dir,R);
  float hit=dot(dir,toLight)/(abs(cosine)>.0001?cosine:-.0001);
  vec3 offset=hit*R-toLight;
  vec2 delta=vec2(dot(offset,across),dot(offset,along))/(size*.47+rough*distanceToLight);
  float glossy=hit>0.?exp(-1.60*dot(delta,delta)) : 0.;
  float diffuse=max(dot(N,L),0.)+.17*max(dot(-N,L),0.);
  float fall=power/(8.+distanceToLight*distanceToLight);
  return mat2x3(color*fall*diffuse,color*glossy*power*.044);
}
void main(){
  if(behind){float d=texelFetch(previous,ivec2(gl_FragCoord.xy),0).r;if(gl_FragCoord.z<=d+0.00000055)discard;}
  vec3 N=normalize(n),V=normalize(eye-world);if(dot(N,V)<0.)N=-N;
  float facing=max(.0,dot(N,V)),edge=pow(1.-facing,1.65);
  float u=uv.x+.13*uv.y,tide=blend*mix(.02,.98,smoothstep(band-.22,band+.21,u));
  vec3 ink=mix(pigment,accent,clamp(tide,0.,1.));
  float top=max(ink.r,max(ink.g,ink.b));
  ink=max(vec3(0.),top+(ink-top)*finish.x)*finish.y;
  float warp=.009*sin(uv.x*16.-uv.y*8.)+.005*sin(uv.y*19.+uv.x*9.);
  float phase=(uv.y+uv.x*finish.w+warp)*finish.z;
  float strand=smoothstep(.74,.98,cos(phase*6.2831853))*(1.-smoothstep(.3,.95,fwidth(phase)));
  float rough=.078+.035*strand;
  mat2x3 litBoxes=softBox(N,V,vec3(-4,-4,6),vec3(0,.6,0),vec2(6.7,2.6),vec3(.83,.94,1),36.,rough)
    +softBox(N,V,vec3(5.4,3.9,3.2),vec3(0,.4,0),vec2(3.8,1.9),vec3(.58,.72,1),39.,rough)
    +softBox(N,V,vec3(-4.3,3.8,-2.3),vec3(0),vec2(4.3,1.7),vec3(1,.65,.48),34.,rough)
    +softBox(N,V,vec3(4.1,-2.3,-1.5),vec3(0,.1,0),vec2(5.4,.55),vec3(.79,.96,.93),18.,rough)
    +softBox(N,V,vec3(.8,.3,5.8),vec3(-1,0,0),vec2(6.7,.72),vec3(.96,.91,1),16.,rough);
  vec3 base=mix(ink,vec3(.65,.78,.81),strand*edge*.15);
  vec3 lit=base*(.085+.48*litBoxes[0])+litBoxes[1]*(vec3(.13,.15,.17)+base*.74)*(1.+1.8*edge)+vec3(.015,.021,.027)*edge;
  float a=clamp(.83*opacity+.34*edge+.038*strand,.03,.96);
  pixel=vec4(lit*a,a);
}`;
const fullscreen=`#version 300 es
out vec2 uv;void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(2.*p-1.,0,1);}`;
const compose=`#version 300 es
precision highp float;in vec2 uv;out vec4 pixel;uniform sampler2D layer;uniform bool transmission;
void main(){pixel=texelFetch(layer,ivec2(gl_FragCoord.xy),0);if(transmission&&pixel.a==0.)pixel=vec4(1,1,1,0);}
`;
const display=`#version 300 es
precision highp float;in vec2 uv;out vec4 pixel;uniform sampler2D layers;uniform bool dream;uniform vec3 ambientTint;
void main(){
  vec4 f=texture(layers,uv);
  float halo=exp(-2.8*dot((uv-vec2(.43,.56))*vec2(1.3,1.),(uv-vec2(.43,.56))*vec2(1.3,1.)));
  vec3 bg=mix(vec3(.0006,.0015,.0032),vec3(.0023,.0042,.0073),halo);
  if(dream)bg=mix(vec3(.00035,.0029,.0081),vec3(.0008,.0048,.0125),halo);
  vec3 light=f.rgb+(1.-f.a)*(bg+ambientTint*(.3+.7*halo));
  vec3 mapped=(light*(2.51*light+.03))/(light*(2.43*light+.59)+.14);
  pixel=vec4(pow(clamp(mapped,0.,1.),vec3(1./2.2)),1.);
}`;
function link(gl,vs,fs,names){
  const pr=gl.createProgram();
  for(const [type,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
    const shader=gl.createShader(type);gl.shaderSource(shader,source);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(pr,shader);gl.deleteShader(shader);
  }
  gl.linkProgram(pr);if(!gl.getProgramParameter(pr,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(pr));
  return Object.fromEntries([['pr',pr],...names.map(name=>[name,gl.getUniformLocation(pr,name)])]);
}
function gpu(gl,meshes,geometry,dream){
  const coat=link(gl,surfaceVertex,dream?dreamSurface:surfaceFragment,['vp','model','eye','previous','behind','pigment','accent','opacity','band','blend','finish','weave','threadMask']);
  const stars=dream?link(gl,dustVertex,dustFragment,['vp','focalPixels','previous','behind']):null;
  let starsVAO;
  if(stars){
    starsVAO=gl.createVertexArray();gl.bindVertexArray(starsVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(dust.flat()),gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,4,gl.FLOAT,false,28,0);
    gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,3,gl.FLOAT,false,28,16);
  }
  const merge=link(gl,fullscreen,compose,['layer','transmission']),final=link(gl,fullscreen,display,['layers','dream','ambientTint']);
  const useHDR=!!gl.getExtension('EXT_color_buffer_float'), emptyVao=gl.createVertexArray();
  const chunks=meshes.map((m,i)=>{
    const vao=gl.createVertexArray();gl.bindVertexArray(vao);
    function attr(location,size,length,staticData){
      const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,staticData||length*4,staticData?gl.STATIC_DRAW:gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(location);gl.vertexAttribPointer(location,size,gl.FLOAT,false,0,0);return b;
    }
    const pos=attr(0,3,m.vertices.length),normal=attr(1,3,m.vertices.length);attr(2,2,m.uv.length,new Float32Array(m.uv));
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,m.triangles,gl.STATIC_DRAW);
    let weave,thread;
    if(dream){
      const map=weaveMap(i);
      function materialTexture(data,single){
        let {w,h}=map;
        const max=gl.getParameter(gl.MAX_TEXTURE_SIZE),channels=single?1:4;
        if(w>max||h>max){
          const step=Math.ceil(Math.max(w,h)/max),smallW=Math.floor(w/step),smallH=Math.floor(h/step),reduced=new Uint8Array(smallW*smallH*channels);
          for(let y=0;y<smallH;y++)for(let x=0;x<smallW;x++){
            const k=channels*(step*y*w+step*x);
            for(let ch=0;ch<channels;ch++)reduced[(y*smallW+x)*channels+ch]=data[k+ch];
          }
          w=smallW;h=smallH;data=reduced;
        }
        const texture=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,texture);
        gl.texImage2D(gl.TEXTURE_2D,0,single?gl.R8:gl.RGBA,w,h,0,single?gl.RED:gl.RGBA,gl.UNSIGNED_BYTE,data);
        gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
        for(const dir of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,dir,gl.CLAMP_TO_EDGE);
        return texture;
      }
      weave=materialTexture(map.data,false);thread=materialTexture(map.thread,true);
    }
    return {m,vao,pos,normal,weave,thread,finish:finishes[i]};
  });
  function tex(w,h,depth=false){
    const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);
    gl.texStorage2D(gl.TEXTURE_2D,1,depth?gl.DEPTH_COMPONENT24:useHDR?gl.RGBA16F:gl.RGBA8,w,h);
    for(const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);
    for(const k of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,k,gl.NEAREST);return t;
  }
  function target(w,h,depth=false){
    const framebuffer=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);
    const color=tex(w,h),z=depth?tex(w,h,true):null,through=dream&&depth?tex(w,h):null;
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,color,0);
    if(through){gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT1,gl.TEXTURE_2D,through,0);gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]);}
    if(z)gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,z,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Could not create the depth buffer for the translucent surfaces.');
    return {framebuffer,color,z,through};
  }
  let size='',peels=[],accum;
  function reshape(w,h){
    const key=w+'x'+h;if(size===key)return;
    for(const t of [...peels,accum].filter(Boolean)){gl.deleteTexture(t.z);gl.deleteTexture(t.through);gl.deleteTexture(t.color);gl.deleteFramebuffer(t.framebuffer);}
    peels=[target(w,h,true),target(w,h,true)];accum=target(w,h);size=key;
  }
  return (w,h,state)=>{
    reshape(w,h);gl.viewport(0,0,w,h);
    for(const c of chunks){
      const layer=state.layers.find(l=>l.name===c.m.name),p=geometry.posedVertices(c.m,layer,c.m.posed);
      c.layer=layer;c.model=coordinates(layer);
      gl.bindBuffer(gl.ARRAY_BUFFER,c.pos);gl.bufferSubData(gl.ARRAY_BUFFER,0,p instanceof Float32Array?p:new Float32Array(p));
      gl.bindBuffer(gl.ARRAY_BUFFER,c.normal);gl.bufferSubData(gl.ARRAY_BUFFER,0,normals(p,c.m.triangles,c.m.vertexNormals));
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,accum.framebuffer);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE0);gl.disable(gl.CULL_FACE);gl.depthMask(true);gl.clearDepth(dream?0:1);gl.depthFunc(dream?gl.GREATER:gl.LESS);
    // Each pass resolves the next nearest surface per pixel, including self-folds.
    // No mesh-wide sorting is used, so intersecting coloured layers can trade places within one frame.
    const passes=chunks.length*2+2,vp=cameraView(state.camera,w/h);
    for(let pass=0;pass<passes;pass++){
      const curr=peels[pass%2],prev=peels[(pass+1)%2];
      gl.bindFramebuffer(gl.FRAMEBUFFER,curr.framebuffer);gl.enable(gl.DEPTH_TEST);gl.disable(gl.BLEND);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.useProgram(coat.pr);
      gl.uniformMatrix4fv(coat.vp,false,vp);gl.uniform3fv(coat.eye,state.camera.position);
      gl.bindTexture(gl.TEXTURE_2D,prev.z);gl.uniform1i(coat.previous,0);gl.uniform1i(coat.behind,pass>0?1:0);
      for(const c of chunks){
        const l=c.layer;gl.uniformMatrix4fv(coat.model,false,c.model);gl.uniform3fv(coat.pigment,l.color);gl.uniform3fv(coat.accent,l.accent);
        if(dream){
          gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,c.weave);gl.uniform1i(coat.weave,1);
          gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,c.thread);gl.uniform1i(coat.threadMask,2);gl.activeTexture(gl.TEXTURE0);
        }else gl.uniform4fv(coat.finish,c.finish);
        gl.uniform1f(coat.opacity,l.alpha);gl.uniform1f(coat.band,l.band);gl.uniform1f(coat.blend,l.colorBlend);
        gl.bindVertexArray(c.vao);gl.drawElements(gl.TRIANGLES,c.m.triangles.length,gl.UNSIGNED_INT,0);
      }
      if(stars){
        gl.useProgram(stars.pr);gl.uniformMatrix4fv(stars.vp,false,vp);
        gl.uniform1f(stars.focalPixels,w*state.camera.lens/(state.camera.sensor||36));
        gl.uniform1i(stars.previous,0);gl.uniform1i(stars.behind,pass>0?1:0);
        gl.bindVertexArray(starsVAO);gl.drawArrays(gl.POINTS,0,dust.length);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER,accum.framebuffer);gl.disable(gl.DEPTH_TEST);gl.enable(gl.BLEND);
      gl.useProgram(merge.pr);gl.bindVertexArray(emptyVao);
      if(dream){
        gl.blendFuncSeparate(gl.ZERO,gl.SRC_COLOR,gl.ZERO,gl.ONE_MINUS_SRC_ALPHA);
        gl.bindTexture(gl.TEXTURE_2D,curr.through);gl.uniform1i(merge.layer,0);gl.uniform1i(merge.transmission,1);gl.drawArrays(gl.TRIANGLES,0,3);
        gl.blendFunc(gl.ONE,gl.ONE);
      }else gl.blendFunc(gl.ONE_MINUS_DST_ALPHA,gl.ONE);
      gl.uniform1i(merge.transmission,0);
      gl.bindTexture(gl.TEXTURE_2D,curr.color);gl.uniform1i(merge.layer,0);gl.drawArrays(gl.TRIANGLES,0,3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.disable(gl.BLEND);gl.useProgram(final.pr);
    gl.bindTexture(gl.TEXTURE_2D,accum.color);gl.uniform1i(final.layers,0);gl.uniform1i(final.dream,dream?1:0);gl.uniform3fv(final.ambientTint,state.backgroundTint||[0,0,0]);gl.drawArrays(gl.TRIANGLES,0,3);gl.bindVertexArray(null);
  };
}

// In the software path the same five reflectors are evaluated at vertices.
const areaLights=[
  [[-4,-4,6],[0,.6,0],[6.7,2.6],[.83,.94,1],36],
  [[5.4,3.9,3.2],[0,.4,0],[3.8,1.9],[.58,.72,1],39],
  [[-4.3,3.8,-2.3],[0,0,0],[4.3,1.7],[1,.65,.48],34],
  [[4.1,-2.3,-1.5],[0,.1,0],[5.4,.55],[.79,.96,.93],18],
  [[.8,.3,5.8],[-1,0,0],[6.7,.72],[.96,.91,1],16]
].map(([position,target,size,color,power])=>{
  const dir=unit(target.map((v,i)=>v-position[i])),across=unit(cross(dir,[0,0,1])),along=cross(across,dir);
  return {position,size,color,power,dir,across,along};
});
function lightAt(world,normal,view,pigment,edge){
  const nv=dot(normal,view);
  const N=nv<0?normal.map(x=>-x):normal;
  const reflection=normal.map((v,i)=>2*nv*v-view[i]);
  const diffuse=[0,0,0],gloss=[0,0,0];
  for(const l of areaLights){
    const to=l.position.map((v,i)=>v-world[i]),length=Math.hypot(...to),angle=dot(l.dir,reflection);
    const hit=dot(l.dir,to)/(Math.abs(angle)>.0001?angle:-.0001);
    const direct=dot(N,to)/length,fall=l.power/(8+length*length)*(Math.max(direct,0)+.17*Math.max(-direct,0));
    let spec=0;
    if(hit>0){
      const offset=reflection.map((v,i)=>hit*v-to[i]),rough=.09*length;
      const u=dot(offset,l.across)/(.47*l.size[0]+rough),v=dot(offset,l.along)/(.47*l.size[1]+rough);
      spec=Math.exp(-1.6*(u*u+v*v))*l.power*.044;
    }
    for(let k=0;k<3;k++){diffuse[k]+=l.color[k]*fall;gloss[k]+=l.color[k]*spec;}
  }
  return pigment.map((p,k)=>p*(.085+.48*diffuse[k])+gloss[k]*([.13,.15,.17][k]+p*.74)*(1+1.8*edge)+[.015,.021,.027][k]*edge);
}
// A small per-pixel fragment list preserves crossings when hardware WebGL is unavailable.
// Scale only the raster resolution; model coordinates and camera remain unchanged.
function software(ctx,meshes,geometry,dream){
  const tile=document.createElement('canvas'),ink=tile.getContext('2d',{alpha:false});
  const slots=meshes.length*2+2;
  const projections=meshes.map(m=>new Float32Array(m.vertices.length/3*7));
  // Linear-light values above 8 already clip to white in the display transform.
  const displayLUT=new Uint8ClampedArray(65537);
  for(let i=0;i<displayLUT.length;i++){
    const q=i/8192;
    displayLUT[i]=255*clamp(q*(2.51*q+.03)/(q*(2.43*q+.59)+.14))**(1/2.2);
  }
  const displayByte=q=>displayLUT[Math.min(65536,Math.max(0,Math.round(q*8192)))];
  const dark=dream?[.00035,.0029,.0081]:[.0006,.0015,.0032];
  const light=dream?[.00045,.0019,.0044]:[.0017,.0027,.0041];
  let depth,red,green,blue,opacity,transR,transG,transB,image,used,sky,haloWeight;
  return (outW,outH,state)=>{
    const w=Math.min(352,outW),h=Math.max(1,Math.round(outH*w/outW));
    if(tile.width!==w||tile.height!==h||!image){
      tile.width=w;tile.height=h;image=ink.createImageData(w,h);
      depth=new Float32Array(w*h*slots);red=new Float32Array(depth.length);green=new Float32Array(depth.length);
      blue=new Float32Array(depth.length);opacity=new Float32Array(depth.length);
      if(dream){transR=new Float32Array(depth.length);transG=new Float32Array(depth.length);transB=new Float32Array(depth.length);}
      used=new Uint8Array(w*h);sky=new Float32Array(w*h*3);haloWeight=new Float32Array(w*h);
      for(let i=0;i<used.length;i++){
        const halo=Math.exp(-2.8*((1.3*(i%w/w-.43))**2+(1-Math.floor(i/w)/h-.56)**2));
        haloWeight[i]=.3+.7*halo;
        for(let k=0;k<3;k++)sky[i*3+k]=dark[k]+light[k]*halo;
      }
    }
    used.fill(0);
    const vp=cameraView(state.camera,w/h),eye=state.camera.position,material=new Float32Array(7);
    if(dream)for(const [x,y,z,r,cr,cg,cb] of dust){
      const d=vp[3]*x+vp[7]*y+vp[11]*z+vp[15];if(d<.06)continue;
      const cx=w*(.5+.5*(vp[0]*x+vp[4]*y+vp[8]*z+vp[12])/d),cy=h*(.5-.5*(vp[1]*x+vp[5]*y+vp[9]*z+vp[13])/d);
      const radius=w*state.camera.lens*r/((state.camera.sensor||36)*d),extent=Math.max(.68,radius);
      for(let iy=Math.max(0,Math.floor(cy-extent));iy<Math.min(h,Math.ceil(cy+extent));iy++){
        for(let ix=Math.max(0,Math.floor(cx-extent));ix<Math.min(w,Math.ceil(cx+extent));ix++){
          const coverage=clamp(1-Math.hypot(ix+.5-cx,iy+.5-cy)/extent)*Math.min(1,4*radius*radius);
          if(coverage<.003)continue;
          const pixel=iy*w+ix,k=pixel*slots;
          if(used[pixel] && depth[k]<d)continue;
          used[pixel]=1;
          depth[k]=d;red[k]=cr;green[k]=cg;blue[k]=cb;opacity[k]=coverage;transR[k]=transG[k]=transB[k]=1-coverage;
        }
      }
    }
    for(const [layerIndex,m] of meshes.entries()){
      const l=state.layers[layerIndex],p=geometry.posedVertices(m,l,m.posed),M=coordinates(l);
      const weave=dream?weaveMap(layerIndex):null;
      const norm=normals(p,m.triangles,m.vertexNormals), projected=projections[layerIndex];
      for(let i=0,j=0;i<p.length;i+=3,j+=7){
        const vx=p[i],vy=p[i+1],vz=p[i+2];
        const x=M[0]*vx+M[4]*vy+M[8]*vz+M[12],y=M[1]*vx+M[5]*vy+M[9]*vz+M[13],z=M[2]*vx+M[6]*vy+M[10]*vz+M[14];
        const d=vp[3]*x+vp[7]*y+vp[11]*z+vp[15];
        projected[j]=w*(.5+.5*(vp[0]*x+vp[4]*y+vp[8]*z+vp[12])/d);
        projected[j+1]=h*(.5-.5*(vp[1]*x+vp[5]*y+vp[9]*z+vp[13])/d);projected[j+2]=d;
        const nx=norm[i],ny=norm[i+1],nz=norm[i+2];
        const N=unit([M[0]*nx+M[4]*ny+M[8]*nz,M[1]*nx+M[5]*ny+M[9]*nz,M[2]*nx+M[6]*ny+M[10]*nz]);
        const V=unit([eye[0]-x,eye[1]-y,eye[2]-z]),oblique=1-clamp(Math.abs(dot(N,V)));
        if(dream){
          projected[j+3]=m.uv[i/3*2];projected[j+4]=m.uv[i/3*2+1];
          const q=clamp((oblique-.32)/(.91-.32));
          projected[j+5]=Math.abs(-.393*N[0]-.373*N[1]+.84*N[2]);projected[j+6]=q*q*(3-2*q);continue;
        }
        const rim=oblique**1.65;
        const u=m.uv[i/3*2]+.13*m.uv[i/3*2+1],bandT=clamp((u-l.band+.22)/.43);
        const tint=l.colorBlend*(.02+.96*bandT*bandT*(3-2*bandT));
        const ink=l.color.map((v,k)=>v+(l.accent[k]-v)*tint),top=Math.max(...ink),finish=finishes[layerIndex];
        const dye=ink.map(v=>Math.max(0,top+(v-top)*finish[0])*finish[1]);
        const lit=lightAt([x,y,z],N,V,dye,rim);
        for(let k=0;k<3;k++)projected[j+3+k]=lit[k];
        projected[j+6]=clamp(.83*l.alpha+.34*rim,.03,.96);
      }
      for(let t=0;t<m.triangles.length;t+=3){
        const a=7*m.triangles[t],b=7*m.triangles[t+1],c=7*m.triangles[t+2];
        const ax=projected[a],ay=projected[a+1],bx=projected[b],by=projected[b+1],cx=projected[c],cy=projected[c+1];
        const az=projected[a+2],bz=projected[b+2],cz=projected[c+2];
        if(Math.min(az,bz,cz)<.05)continue;
        const denom=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);if(Math.abs(denom)<1e-6)continue;
        const x0=Math.max(0,Math.ceil(Math.min(ax,bx,cx)-.5)),x1=Math.min(w-1,Math.floor(Math.max(ax,bx,cx)-.5));
        const y0=Math.max(0,Math.ceil(Math.min(ay,by,cy)-.5)),y1=Math.min(h-1,Math.floor(Math.max(ay,by,cy)-.5));
        for(let iy=y0;iy<=y1;iy++)for(let ix=x0;ix<=x1;ix++){
          const w0=((by-cy)*(ix+.5-cx)+(cx-bx)*(iy+.5-cy))/denom,w1=((cy-ay)*(ix+.5-cx)+(ax-cx)*(iy+.5-cy))/denom,w2=1-w0-w1;
          if(Math.min(w0,w1,w2)<0)continue;
          const d=1/(w0/az+w1/bz+w2/cz),pixel=iy*w+ix,base=pixel*slots;
          const filled=base+used[pixel];
          let loc=base;while(loc<filled && depth[loc]<d-.00001)loc++;
          if(loc===base+slots || (loc<filled && Math.abs(depth[loc]-d)<.00001))continue;
          const fa=w0*d/az,fb=w1*d/bz,fc=w2*d/cz;
          const a0=fa*projected[a+3]+fb*projected[b+3]+fc*projected[c+3],a1=fa*projected[a+4]+fb*projected[b+4]+fc*projected[c+4];
          const a2=fa*projected[a+5]+fb*projected[b+5]+fc*projected[c+5],a3=fa*projected[a+6]+fb*projected[b+6]+fc*projected[c+6];
          if(dream){shadeSilk(weave,l,a0,a1,a2,a3,material);if(material[3]<.003)continue;}
          for(let n=Math.min(filled,base+slots-1);n>loc;n--){depth[n]=depth[n-1];red[n]=red[n-1];green[n]=green[n-1];blue[n]=blue[n-1];opacity[n]=opacity[n-1];if(dream){transR[n]=transR[n-1];transG[n]=transG[n-1];transB[n]=transB[n-1];}}
          if(used[pixel]<slots)used[pixel]++;
          depth[loc]=d;red[loc]=dream?material[0]:a0;green[loc]=dream?material[1]:a1;
          blue[loc]=dream?material[2]:a2;opacity[loc]=dream?material[3]:a3;if(dream){transR[loc]=material[4];transG[loc]=material[5];transB[loc]=material[6];}
        }
      }
    }
    const ambient=state.backgroundTint||[0,0,0];
    for(let i=0;i<w*h;i++){
      let r=0,g=0,b=0,left=1,lr=1,lg=1,lb=1;
      for(let n=i*slots,end=n+used[i];n<end;n++){const a=opacity[n];r+=(dream?lr:left)*a*red[n];g+=(dream?lg:left)*a*green[n];b+=(dream?lb:left)*a*blue[n];left*=1-a;if(dream){lr*=transR[n];lg*=transG[n];lb*=transB[n];}}
      image.data[4*i]=displayByte(r+left*(sky[3*i]+ambient[0]*haloWeight[i]));
      image.data[4*i+1]=displayByte(g+left*(sky[3*i+1]+ambient[1]*haloWeight[i]));
      image.data[4*i+2]=displayByte(b+left*(sky[3*i+2]+ambient[2]*haloWeight[i]));
      image.data[4*i+3]=255;
    }
    ink.putImageData(image,0,0);ctx.drawImage(tile,0,0,outW,outH);
  };
}
export async function prepareStage(canvas,geometry,dream){
  let renderers=objects.get(canvas);
  if(!renderers){renderers=new Map();objects.set(canvas,renderers);}
  if(renderers.has(geometry))return;
  const meshes=geometry.fieldMeshes().map(topology);
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,powerPreference:'high-performance'});
  const draw=gl?gpu(gl,meshes,geometry,dream):software(canvas.getContext('2d',{alpha:false}),meshes,geometry,dream);
  renderers.set(geometry,draw);
}
export function drawStage(canvas,geometry,pose){
  const draw=objects.get(canvas)?.get(geometry);if(draw)draw(canvas.width,canvas.height,pose);
}
