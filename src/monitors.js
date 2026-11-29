// Waveforms always show their own source. The optional patch rack follows the
// channel selected in the input bay and has no influence on either engine.
import {updateScope} from './probe-display.js';
import {voiceNames} from './voice-bank.js';
import {deriveExpression,expressions} from './expression.js';

function inkHex(rgb){
  return '#'+rgb.map(x=>{const v=Math.min(1,Math.max(0,x)),srgb=v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055;
    return Math.round(255*srgb).toString(16).padStart(2,'0');}).join('');
}
const el=id=>document.getElementById(id);
const number=(value,digits=2)=>Number.isFinite(value)?value.toFixed(digits):'—';
const clamp=(value,lo=0,hi=1)=>Math.min(hi,Math.max(lo,value));
const append=(parent,tag,value,cls)=>{
  const node=document.createElement(tag);node.textContent=value;
  if(cls)node.className=cls;parent.append(node);return node;
};
const bandNums=[],groupNums=[],voiceNums=[],sceneNums=[],rawNums=[];
for(const band of ['δ','θ','α','β','γ']){
  const cell=append(el('de-bands'),'span',band);bandNums.push(append(cell,'b','—'));
}
for(const name of ['Voices','Timbre','Space']){
  const row=append(el('groups'),'div','','group-row');
  append(row,'span',name);const group=append(row,'div','','group-values');
  groupNums.push(Array.from({length:3},()=>append(group,'b','—')));
}
for(const name of voiceNames){
  const row=append(el('voices'),'div','','voice-line');append(row,'span',name,'voice-name');
  voiceNums.push(append(row,'output','—'));
}
const routes=['Color layers · near to far','Nearest front layer','Front layer separation','Fold of the first veil',
  'Recent edge samples','Camera offset / focal length','Dye front on first veil'];
for(const label of routes){
  const row=append(el('scene-routes'),'div','');append(row,'dt',label);sceneNums.push(append(row,'dd','—'));
}
const expressionGroup=document.createElement('dl');expressionGroup.className='scene-routes';
expressionGroup.setAttribute('aria-label','Signal to expression mapping');expressionGroup.id='expression-parameters';
el('encoder-source').parentNode.append(expressionGroup);
const expressionFields=['Leading harmony','Warmth','Pressure','Withdrawal','Intensity','Band coverage'];
const expressionValues=expressionFields.map(label=>{
  const row=append(expressionGroup,'div','');append(row,'dt',label);return append(row,'dd','—');
});
const mixDetails=document.createElement('details');mixDetails.className='patch-note';
append(mixDetails,'summary','Nine expression weights');
const mixRows=append(mixDetails,'dl','','scene-routes');
const mixValues=Object.keys(expressions).map(key=>{
  const row=append(mixRows,'div','');
  append(row,'dt',key[0].toUpperCase()+key.slice(1));
  return [key,append(row,'dd','—')];
});
expressionGroup.after(mixDetails);
const cables=[
  ['out-raw','in-raw','#d3a878'],['out-de','in-de','#9dc8a7'],['out-story','in-story','#bfabd5'],
  ['out-texture','in-mix-t','#d3a878'],['out-texture','in-scene-t','#d3a878'],
  ['out-groups','in-mix-g','#9dc8a7'],['out-groups','in-scene-g','#9dc8a7'],
  ['out-travel','in-travel','#9dc8a7'],['out-opening','in-mix-v','#bfabd5'],['out-opening','in-scene-v','#bfabd5']
];
function resolution(canvas){
  const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return null;
  const dpr=Math.min(2,window.devicePixelRatio||1);
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
  const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);return {ctx,w,h};
}
export function drawCables(){
  if(!el('backstage').open)return;
  const surface=resolution(el('cables'));if(!surface)return;
  const {ctx,w,h}=surface;ctx.clearRect(0,0,w,h);
  const origin=el('board').getBoundingClientRect();
  for(const [from,to,color] of cables){
    const a=el(from).getBoundingClientRect(),b=el(to).getBoundingClientRect();
    const x1=a.x+a.width/2-origin.x,x2=b.x+b.width/2-origin.x,y1=a.y+a.height/2-origin.y,y2=b.y+b.height/2-origin.y;
    ctx.beginPath();ctx.moveTo(x1,y1);ctx.bezierCurveTo(x1+(x2-x1)*.56,y1,x2-(x2-x1)*.56,y2,x2,y2);
    ctx.lineWidth=3.2;ctx.strokeStyle='#111812';ctx.stroke();ctx.lineWidth=1.25;ctx.strokeStyle=color;ctx.stroke();
  }
}
function clearMeters(){
  for(const node of [...voiceNums,...sceneNums,...expressionValues,...groupNums.flat(),...bandNums]){
    node.textContent='—';node.style.removeProperty('--v');
  }
  for(const [,node] of mixValues)node.textContent='—';
  el('pigment-values').replaceChildren();
  for(const name of ['texture','open']){el(name+'-val').textContent='—';el(name+'-bar').style.width='0%';}
  const canvas=el('atoms');canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);
}
function setupRack(view,slot){
  clearMeters();rawNums.length=0;el('raw-values').replaceChildren();
  el('raw-node').querySelector('h4').textContent='Raw samples';
  el('reference-mode').textContent='CH '+(slot+1)+(view?' · '+view.name:' · No signal');
  el('rack-time').textContent='00:00.0';
  for(const id of ['raw-description','de-source','encoder-source','story-source','story-value','v-condition','room-time','scene-caption','scene-note','camera-note','voice-note','method-note'])el(id).textContent='—';
  if(!view)return;
  const archived=!!view.profile,names=view.raw.channels.map(c=>c.name);
  names.slice(0,2).forEach(name=>{
    const cell=append(el('raw-values'),'span','','raw-read');append(cell,'b',name);rawNums.push(append(cell,'output','—'));
  });
  el('raw-description').textContent=names.join(', ')+' · '+view.raw.sampleRate.toLocaleString('en-US')+' Hz';
  el('raw-node').querySelector('h4').textContent=archived?'Electrode potential':'Raw samples';
  el('story-value').textContent=archived?number(view.axisInfo?.storyProjection,3):'—';
  el('story-source').textContent=archived?'Qwen3-4B · story PC1':'No paired story projection';
  el('v-condition').textContent='Spatial condition V = '+number(view.axisInfo?.value??0,3)+' · cumulative dictionary travel';
  el('room-time').textContent='Delay return to probe mix';
  el('scene-caption').textContent='Four translucent surfaces, folded and dyed by the incoming signal.';
  el('scene-note').textContent='The last 0.96 seconds of electrode data displace two edges. Nine dictionary shares and short-term signal motion shape the folds, widths and layer spacing.';
  el('camera-note').textContent='Accumulated changes in the dictionary move the camera sideways. The near layers can switch their order as their tone shares change.';
  el('voice-note').textContent='The five lanes show gain, internal pan and filter cutoff. The probe sums its voices and echoes before the Stereo separation control places it between the speakers.';
  el('method-note').textContent=archived?'A complete one-second window releases its archived 30-electrode, five-band encoder coefficients.':'A complete one-second window provides band estimates and a calibrated proxy for the 32 coefficients. The story axis defaults to its midpoint.';

}
const deSources={waiting:'Collecting first second',computed:'Verified DE · median over 30 electrodes',provided:'Supplied one-second five-band DE',estimated:'Band estimate from received samples',relative:'Relative band power in source units',unavailable:'Sample rate below all analysis bands'};
function windowReadout(views){
  const waiting=views.flatMap((v,i)=>v?.frame.deSource==='waiting'?[{v,i}]:[]);
  el('window-status').hidden=!waiting.length;
  if(waiting.length){
    el('window-fill').value=Math.min(...waiting.map(({v})=>clamp(v.time)));
    el('window-progress').textContent=waiting.map(({v,i})=>'CH '+(i+1)+' first window '+Math.round(clamp(v.time)*100)+'%').join(' · ');
  }
}
function paintRack(v){
  const {frame,raw,time,voices,pose}=v;
  el('rack-time').textContent=v.elapsed??number(time,2)+' s';
  el('de-source').textContent=(deSources[frame.deSource]||'Five-band representation')+
    (Number.isInteger(frame.windowIndex)?' · window '+(frame.windowIndex+1):'');
  const ready=!['waiting','unavailable'].includes(frame.deSource);
  el('encoder-source').textContent=ready?(v.profile?'Frozen 30 × 5 encoder → 32 coefficients':'Five-band interpolation → 32 coefficients'):
    frame.deSource==='waiting'?'Waiting for a complete window':'No usable bands · neutral mixture';
  const index=Math.min(raw.channels[0].values.length-1,Math.ceil((time-raw.startTime)*raw.sampleRate-1e-7)-1);
  rawNums.forEach((node,i)=>node.textContent=index>=0?number(raw.channels[i].values[index],2)+' '+raw.unit:'—');
  bandNums.forEach((node,i)=>node.textContent=frame.bandsAvailable?.[i]===false?'—':number(frame.de[i]));
  groupNums.forEach((group,j)=>group.forEach((node,i)=>{
    node.textContent=ready?number(frame.groups[j][i]):'—';
    node.style.setProperty('--v',ready?100*frame.groups[j][i]+'%':'0%');
  }));
  const size=resolution(el('atoms'));
  if(size){
    const {w,h,ctx}=size,mid=h/2,step=w/frame.coefficients.length;ctx.clearRect(0,0,w,h);
    ctx.fillStyle='#4a5a4c';ctx.fillRect(0,mid,w,1);
    if(ready)frame.coefficients.forEach((c,i)=>{const a=Math.min(mid,Math.max(1,Math.abs(c)*mid));
      ctx.fillStyle=c>=0?'#a4c8aa':'#ccac85';ctx.fillRect(Math.floor(step*i),c>=0?mid-a:mid,Math.max(1,Math.floor(step)-1),a);});
  }
  const expression=deriveExpression(frame);
  const stats=[expression.mode,...['warmth','pressure','withdrawal','intensity','resolution'].map(key=>Math.round(100*expression[key])+'%')];
  expressionValues.forEach((field,i)=>{field.textContent=stats[i];});
  for(const [key,node] of mixValues)node.textContent=number(100*expression.mixture[key],1)+'%';
  for(const [key,val] of [['texture',frame.rawTexture],['open',frame.openness]]){
    el(key+'-bar').style.width=100*clamp(val)+'%';el(key+'-val').textContent=number(val);
  }
  voices.forEach((voice,i)=>{
    const pan=Math.round(100*Math.abs(voice.pan));
    voiceNums[i].textContent=number(voice.gain??voice.level)+' / '+(pan?(voice.pan<0?'L':'R')+pan:'C')+' / '+Math.round(voice.cutoff)+' Hz';
  });
  if(!pose)return;
  const optics=el('pigment-values');
  while(optics.children.length<pose.layers.length){
    const row=append(optics,'div','','pigment-row'),title=append(row,'b','');
    append(title,'i','','pigment-swatch');append(title,'span','');append(row,'code','');
  }
  pose.layers.forEach((layer,i)=>{
    const row=optics.children[i],base=inkHex(layer.color),accent=inkHex(layer.accent);
    row.firstChild.firstChild.style.background='linear-gradient(90deg,'+base+','+accent+')';
    row.firstChild.lastChild.textContent=layer.label+' · '+base+' / '+accent;
    row.lastChild.textContent=number(layer.hueDegrees,0)+'° · density '+number(layer.density)+' · '+number(layer.depth)+' m';
  });
  const order=[...pose.layers].sort((a,b)=>a.depth-b.depth);
  if(!sceneNums[0].children.length)sceneNums[0].replaceChildren();
  while(sceneNums[0].children.length<order.length)append(sceneNums[0],'span','','layer-chip');
  order.forEach((layer,i)=>{
    const node=sceneNums[0].children[i];node.textContent=layer.label;
    node.style.setProperty('--pigment',inkHex(layer.color));node.title=number(layer.depth)+' m';
  });
  const [first,second]=pose.layers;
  sceneNums[1].textContent=first.depth<second.depth?first.label:second.label;
  sceneNums[2].textContent=number(Math.abs(first.depth-second.depth))+' m';
  sceneNums[3].textContent=number(first.curvature);
  sceneNums[4].textContent=[first,second].map(layer=>number(layer.weights.at(-1))).join(' / ');
  sceneNums[5].textContent=number(pose.camera.position[0])+' m / '+number(pose.camera.lens,1)+' mm';
  sceneNums[6].textContent=number(100*first.band,1)+'%';
}
let previousSlot=-1,previousId=null,lastViews=[null,null],inspected=0;
export function renderInstrumentMonitors(views,selectedSlot){
  updateScope(views);windowReadout(views);
  lastViews=views.slice();inspected=selectedSlot;
  const v=views[selectedSlot];
  if(selectedSlot!==previousSlot||previousId!==v?.id){
    setupRack(v,selectedSlot);previousSlot=selectedSlot;previousId=v?.id;
  }
  if(v&&el('backstage').open)paintRack(v);
}
el('backstage').addEventListener('toggle',()=>{
  if(el('backstage').open&&lastViews[inspected])paintRack(lastViews[inspected]);drawCables();
});
new ResizeObserver(drawCables).observe(el('board'));
const pane=document.querySelector('.patch-scroll'),buttons=[...document.querySelectorAll('[data-rack]')];
function columns(){
  const start=el('board').getBoundingClientRect().left,limit=Math.max(0,pane.scrollWidth-pane.clientWidth);
  return buttons.map(b=>clamp(el(b.dataset.rack).getBoundingClientRect().left-start-15,0,limit));
}
function currentColumn(){
  const distances=columns().map(v=>Math.abs(v-pane.scrollLeft)),index=distances.indexOf(Math.min(...distances));
  buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)));
}
buttons.forEach((button,i)=>button.addEventListener('click',()=>pane.scrollTo({left:columns()[i],behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})));
pane.addEventListener('scroll',currentColumn,{passive:true});new ResizeObserver(currentColumn).observe(pane);
document.querySelectorAll('.patch-note').forEach(node=>node.addEventListener('toggle',drawCables));
renderInstrumentMonitors([null,null],0);
