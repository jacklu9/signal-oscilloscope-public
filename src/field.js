// Hue, density and ambient light are calculated from the same continuous
// expression as the harmony. Signal motion still deforms each editable mesh.
import {fieldState as veilState, dreamInputs, fieldMeshes, posedVertices, layerDefs as originalLayers} from './veils.js';
import {deriveExpression} from './expression.js';
export {dreamInputs,fieldMeshes,posedVertices};
const offsets=[0,-16,15,-35];
const labels=['Veil I','Veil II','Veil III','Veil IV'];
export const layerDefs=originalLayers.map((layer,i)=>({...layer,label:labels[i]}));
const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
const degrees=h=>((h%360)+360)%360;
function hslFromLinear(rgb){
  const [r,g,b]=rgb.map(x=>x<=.0031308?12.92*x:1.055*Math.pow(x,1/2.4)-.055);
  const high=Math.max(r,g,b),low=Math.min(r,g,b),range=high-low,light=(high+low)/2;
  if(range<1e-9)return [0,0,light];
  const hue=high===r?(g-b)/range:high===g?(b-r)/range+2:(r-g)/range+4;
  return [degrees(60*hue),range/(1-Math.abs(2*light-1)),light];
}
function linearPigment(h,s,l){
  const c=(1-Math.abs(2*l-1))*s;
  const k=degrees(h)/60,x=c*(1-Math.abs(k%2-1)),m=l-c/2;
  const sectors=[[c,x,0],[x,c,0],[0,c,x],[0,x,c],[x,0,c],[c,0,x]];
  return sectors[Math.floor(k)].map(v=>{const p=v+m;return p<=.04045?p/12.92:((p+.055)/1.055)**2.4;});
}
function rms(xs){return xs?.length?Math.sqrt(xs.reduce((s,v)=>s+v*v,0)/xs.length):0;}
export function fieldState(frame,t,duration=30){
  const f=frame.dream?frame:dreamInputs(frame,null,t);
  const pose=veilState(f,t,duration),{rows,dyeBalance,pressure}=f.dream;
  const [voice,tone,space]=rows, expression=deriveExpression(frame);
  const {intensity,warmth,resolution,pigment}=expression;
  const [hue,saturation,lightness]=hslFromLinear(pigment);
  const oz=rms(frame.traces?.oz),cz=rms(frame.traces?.cz);
  for(const [k,layer] of pose.layers.entries()){
    const a=k%3,b=(k+1)%3,c=(k+2)%3;
    const local=[oz,cz,(oz+cz)/2,Math.abs(oz-cz)][k];
    const h=degrees(hue+7*warmth+offsets[k]*(.40+.60*warmth)+9*(space[b]-space[c])+4*dyeBalance+3*(oz-cz));
    const s=clamp(saturation*(.81+.26*intensity+.13*resolution)+.045*tone[a],.08,.96);
    const light=clamp(.30+.34*lightness+[.015,.065,-.03,-.075][k]+.065*(voice[b]-.33)+.04*warmth-.04*expression.pressure,.26,.69);
    layer.label=labels[k];layer.hueDegrees=h;
    layer.color=linearPigment(h,s,light);
    layer.accent=linearPigment(h+7+12*(tone[c]-tone[b]),Math.max(.08,s-.05),Math.min(.77,light+.09));
    layer.alpha=layer.density=clamp(.20+.27*intensity+.21*voice[a]+.12*tone[b]+.09*pressure+.16*local,.20,.9);
  }
  const glow=(.008+.057*warmth+.008*intensity)*(.45+.55*resolution);
  pose.backgroundTint=pigment.map(v=>v*glow);
  pose.frontOrder=pose.layers.slice().sort((a,b)=>a.depth-b.depth).map(l=>l.label);
  return pose;
}
