// Metres; Blender Z is vertical and +Y points into the picture.
// The same editable relative shape keys drive the offline and live surfaces.
const sin = Math.sin, cos = Math.cos, pi = Math.PI;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const mix = (a, b, f) => a + (b - a) * f;
const smooth = x => x*x*(3 - 2*x);
const dot = (a,b) => a.reduce((sum,x,i) => sum + x*b[i], 0);
const unit = a => {const n = Math.hypot(...a) || 1; return a.map(x => x/n);};
const linear = c => {const v = c/255; return v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4;};
const dye = (a,b,t) => a.map((v,i) => mix(linear(v), linear(b[i]), clamp(t)));

// Palette endpoints are sRGB swatches. The renderer receives linear RGB.
// Each palette has a base pair and a second pair for the travelling dye front.
export const layerDefs = [
  {name:'Cyan', label:'Glacial blue', palette:[[37,144,178],[115,194,232],[33,169,174],[159,207,252]],alpha:.67},
  {name:'Rose', label:'Rose', palette:[[170,56,111],[230,105,139],[151,70,155],[246,145,147]],alpha:.60},
  {name:'Amber',label:'Amber', palette:[[173,102,33],[240,156,57],[191,104,65],[247,190,99]],alpha:.57},
  {name:'Indigo',label:'Indigo',palette:[[17,53,102],[44,106,151],[38,57,117],[38,135,156]],alpha:.52},
];
const waveNumber = [.57,.63,.65,.48];
const initialPhase = [.23,2.34,-1.12,-.48];
const amplitude = [1.18,1.02,.90,.87];
const halfSpan = [8.20,8.42,8.75,9.25];
const keyNames = ['Traveling wave · sine','Traveling wave · cosine','Fold','Width','Shear'];
const probeCount = 12;
const hasTrace = k => k < 2;

// A strip follows a 3D spine. Each cross-section is offset along a curved
// normal in Y/Z, rather than a rectangle extruded along the camera plane.
function patch(k,u,v) {
  const x = (2*u-1)*halfSpan[k], w = 2*v-1, theta = waveNumber[k]*x + initialPhase[k];
  const ripple = [.16,.20,.23,.29][k]*sin([1.01,.95,.74,.83][k]*x + [1,-.20,.90,-1][k]);
  const z = [.06,.13,.18,-.98][k] + amplitude[k]*sin(theta) + ripple + [0,-.075,.038,.045][k]*x;
  const y = [.50,.39,.65,.73][k]*sin([.52,.49,.43,.47][k]*x + [-.6,1.63,2.12,-1][k]);
  const width = [.54,.68,.81,.83][k] + [.17,.12,.21,.26][k]*cos(.62*x + [.60,-1.57,1.62,1.2][k]);
  const tilt = [.22,-.15,.13,-.32][k] + [.54,.69,.79,.62][k]*sin(.57*x + [1.08,-.85,.53,1.72][k]);
  const twist = [.58,.51,.66,.49][k]*sin(.47*x + [1.74,.05,-1.08,-1.3][k]);
  const a = tilt + .6*w*twist;
  const crossZ = w*width*cos(a), crossY = w*(width+.24)*sin(a);
  const sideSkew = w*(.12+.19*sin(.72*x + initialPhase[k]));
  const ridge = .037*sin(1.12*x+2.5*w+initialPhase[k])*(.4+.6*w*w);
  return {
    basis:[x+sideSkew, y+crossY+.12*w*w*cos(theta), z+crossZ+ridge],
    x,w,theta,crossY,crossZ
  };
}
function displacement(k,u,v,patch,i) {
  const {x,w,theta,crossY,crossZ} = patch, phase = initialPhase[k];
  if(i===0 || i===1) {
    const wave = i===0 ? sin(theta) : cos(theta);
    const depthWave = i===0 ? sin(theta+.85) : cos(theta+.85);
    return [0, .28*depthWave*(1+.32*w), amplitude[k]*wave*(1+.09*w)];
  }
  if(i===2) return [.16*w*sin(.62*x+phase), .54*cos(.64*x+phase)*(.8+.28*w),
    .39*sin(.83*x-phase)+.21*w*cos(.78*x+phase)];
  if(i===3) return [.08*w*sin(.70*x),.52*crossY+.13*w*w*cos(theta),.53*crossZ];
  if(i===4) return [.23*w*cos(.37*x+phase),.37*w*sin(.65*x-phase),.22*w*cos(.57*x+phase)];
  // Attached traces span the part of the strip inside the normal camera path.
  // Windowed cosine basis reconstructs the probe values without sharp kinks.
  const at = (x+4.5)/9*(probeCount-1), distance = Math.abs(at-(i-keyNames.length));
  if(distance>=1) return [0,0,0];
  const edge = k===0 ? v : 1-v;
  const value = (.5+.5*cos(pi*distance))*(.10+.9*edge*edge);
  return [.019*value,.047*value,.126*value];
}

let cachedMeshes;
export function fieldMeshes() {
  if(cachedMeshes) return cachedMeshes;
  const nx=60, ny=18, columns=nx+1;
  cachedMeshes = layerDefs.map((def,k)=>{
    const vertices=[], uv=[], faces=[], targets=keyNames.map(name => ({name,vertices:[]}));
    if(hasTrace(k)) for(let i=0;i<probeCount;i++) targets.push({name:(k===0?'Oz ':'Cz ')+String(i+1).padStart(2,'0'),vertices:[]});
    for(let j=0;j<=ny;j++) for(let i=0;i<=nx;i++) {
      const u=i/nx,v=j/ny,p=patch(k,u,v);
      vertices.push(...p.basis); uv.push(u,v);
      targets.forEach((key,n)=>{
        const d=displacement(k,u,v,p,n);
        key.vertices.push(...p.basis.map((a,h)=>a+d[h]));
      });
      if(j<ny && i<nx) {const n=j*columns+i; faces.push([n,n+1,n+1+columns,n+columns]);}
    }
    return {name:def.name,label:def.label,vertices,uv,faces,targets};
  });
  return cachedMeshes;
}

export function posedVertices(mesh,layer,out=new Float32Array(mesh.vertices.length)) {
  out.set(mesh.vertices);
  mesh.targets.forEach((target,i)=>{
    const w=layer.weights[i];
    if(!w) return;
    for(let j=0;j<out.length;j++) out[j]+=w*(target.vertices[j]-mesh.vertices[j]);
  });
  return out;
}

// Nine samples quarter of a second apart, triangular kernel [1,2,3,4,5,4,3,2,1]/25.
// This causal 2 s visual filter can be evaluated at arbitrary playback positions.
export function dreamInputs(frame, readFrame, t) {
  const rows = [Array(3).fill(0),Array(3).fill(0),Array(3).fill(0)];
  let pressure=0,dyeBalance=0,coefficient=0,progress=0,openness=0;
  for(let i=0;i<9;i++){
    const f=i===0 || !readFrame ? frame : readFrame(Math.max(0,t-.25*i));
    const w=(5-Math.abs(4-i))/25;
    f.groups.forEach((row,j)=>row.forEach((x,k)=>{rows[j][k]+=w*x;}));
    pressure+=w*f.rawTexture;
    progress+=w*f.progress; openness+=w*f.openness;
    dyeBalance+=w*Math.tanh(2.8*((f.de[2]-f.de[4])-.06));
    coefficient+=w*clamp(f.coefficients[1]*1.7,-1,1);
  }
  return {...frame, dream:{rows,pressure,dyeBalance,coefficient,progress,openness}};
}
function probes(values) {
  return Array.from({length:probeCount},(_,i)=>{
    if(!values?.length) return 0;
    const x=i*(values.length-1)/(probeCount-1),left=Math.floor(x);
    return clamp(mix(values[left],values[Math.min(left+1,values.length-1)],x-left),-1,1);
  });
}
export function fieldState(frame,t,duration=30) {
  const f=frame.dream || dreamInputs(frame,null,t).dream;
  const [voice,tone,space]=f.rows, open=f.openness, axis=frame.axis||0;
  const travel=clamp(f.progress);
  const glide=.33*smooth(clamp(t/duration))+.67*travel;
  const camera={
    position:[-2.06+4.16*glide,-7.37+.38*glide+.23*(space[2]-space[0]),.32+.30*sin(pi*glide)+.17*(open-.5)],
    target:[-.75+1.65*glide,.35+.23*open,.13+.19*sin(pi*glide+.29)+.08*(tone[1]-tone[2])],
    lens:38.0+1.15*(open-.5),sensor:36
  };
  // The last phrase rounds the rising edge from the other side. The clock
  // opens this shot; cumulative dictionary travel determines its reach.
  const lateWindow=smooth(clamp((t/duration-.72)/.28));
  const approach=lateWindow*(.24+.76*smooth(clamp((glide-.61)/.39)));
  const eyeSlide=[-4.60,4.80,-.08], lookSlide=[-2.02,-.63,.05];
  camera.position=camera.position.map((v,i)=>v+approach*eyeSlide[i]);
  camera.target=camera.target.map((v,i)=>v+approach*lookSlide[i]);
  const heading=unit(camera.target.map((x,i)=>x-camera.position[i]));
  const trade=Math.tanh(3.1*(tone[0]-tone[1]));
  const depthSwing=.83+.54*open;
  const positions=[
    [-.29+.40*(space[0]-space[2]),-.80-depthSwing*trade, .09+.30*(voice[0]-.33)],
    [.02+.36*(space[1]-space[0]),-.64+depthSwing*trade,-.15+.24*(voice[1]-.33)],
    [.12+.44*(space[2]-space[0]), .44+.93*(space[0]-space[2])+.54*open, .08+.24*(voice[2]-.33)],
    [.25+.36*(space[0]-space[1]), 1.98+.80*open+.72*(space[2]-space[1]),-.19+.26*(tone[2]-.33)]
  ];
  const layers=layerDefs.map((def,k)=>{
    const a=k%3,b=(k+1)%3,c=(k+2)%3;
    const curvature=clamp(1.04*(tone[a]-tone[b])+.17*(voice[b]-voice[c]),-1,1);
    const width=clamp(1.12*(voice[c]-.33)+.65*(open-.5),-1,1);
    const shear=clamp(1.37*(space[c]-space[a])+.32*(tone[b]-tone[a]),-1,1);
    // Cosine/sine keys move the crest along its own continuous spine. Phase
    // keeps moving with accumulated dictionary distance while instantaneous
    // changes in the mixture pull adjacent lobes towards or away from it.
    const phi=[1.13,-1.07,.98,-.76][k]*glide+.45*(space[a]-space[c])+.25*(tone[b]-tone[a]);
    const weights=[cos(phi)-1,sin(phi),curvature,width,shear];
    if(hasTrace(k)) weights.push(...probes(k===0?frame.traces?.oz:frame.traces?.cz));
    const tint=clamp(.46+.71*(tone[a]-tone[b])+.20*f.dyeBalance+.09*f.coefficient);
    const band=clamp(.49+.53*(tone[c]-tone[a])+.18*(open-.5)+.06*axis,.15,.85);
    const position=positions[k];
    return {name:def.name,label:def.label,position,
      rotation:[.045*(space[a]-space[b]),.046*(voice[c]-voice[b]),.035*(space[c]-space[b])],
      scale:[1,1,1],weights,color:dye(def.palette[0],def.palette[1],tint),
      accent:dye(def.palette[2],def.palette[3],clamp(.52+.63*(voice[b]-voice[c])-.18*f.dyeBalance)),
      colorBlend:.72+.23*voice[a],band,alpha:clamp(def.alpha+.10*(voice[a]-.33)+.028*(f.pressure-.5)),
      depth:dot(position.map((v,i)=>v-camera.position[i]),heading),curvature};
  });
  return {t,camera,layers,frontOrder:layers.slice().sort((a,b)=>a.depth-b.depth).map(l=>l.label)};
}
