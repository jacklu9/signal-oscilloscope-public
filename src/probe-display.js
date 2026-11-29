// Both probes occupy one graticule. A sample's x position is its age in the
// sweep, independent of the file's position when the other probe was plugged in.
import {rawWindow} from './records.js';

const el=id=>document.getElementById(id);
const eeg=el('eeg'), ctx=eeg.getContext('2d');
const limit=(v,a,b)=>Math.min(b,Math.max(a,v));
const compact=v=>Number(v.toPrecision(3)).toString();
const history=17, mono='Menlo, Consolas, monospace';
const verticalDivisions=8;
const newProbe=()=>({electrode:0,electrodeName:null,unit:null,scale:'auto',shift:0,baseline:null});
const probes=[newProbe(),newProbe()];
let current=[null,null], held=null, initialized=false;
const laneName=i=>'CH '+(i+1);
const axisRows=()=>el('channel').value==='both'?[0,1]:[Number(el('channel').value)];
const shown=()=>held||current;

function choice(parent,title,control,description){
  const label=document.createElement('label');
  label.className='setting-line';
  const span=document.createElement('span');span.textContent=title;
  control.setAttribute('aria-label',description);
  label.append(span,control);parent.append(label);
  return label;
}
function setProbeControls(){
  const holder=el('probe-settings');holder.replaceChildren();
  for(let i=0;i<2;i++){
    const probe=probes[i], raw=current[i]?.raw;
    const row=document.createElement('div');row.className='control-unit probe-control';
    const head=document.createElement('header'),id=document.createElement('h3'),label=document.createElement('small');
    id.textContent=laneName(i);label.textContent=raw?raw.unit:'Open';head.append(id,label);row.append(head);
    const electrode=document.createElement('select');electrode.disabled=!raw;
    if(raw)raw.channels.forEach((c,index)=>electrode.add(new Option(c.name,String(index))));
    else electrode.add(new Option('No source',''));
    electrode.value=raw?String(probe.electrode):'';
    electrode.onchange=()=>{
      probe.electrode=Number(electrode.value);
      probe.electrodeName=raw.channels[probe.electrode].name;
      probe.baseline=shown()[i]?.raw.channels[probe.electrode]?.values[0]??null;
      if(Number(el('trigger-channel').value)===i)autoTriggerLevel();
      drawScope();
    };
    choice(row,'Electrode',electrode,laneName(i)+' electrode');
    const scale=document.createElement('select');scale.disabled=!raw;
    scale.add(new Option('Auto / div','auto'));
    const unit=raw?.unit||'a.u.',unitKey=unit.toLowerCase().replace(/[μµ]/g,'u');
    const factor=({uv:1,v:1e-6,mv:.001,nv:1000})[unitKey]??1;
    for(const v of [.5,1,2,5,10,20,50,100,250,500,1000]){
      const d=v*factor;scale.add(new Option(compact(d)+' '+unit+'/div',String(d)));
    }
    scale.value=raw?probe.scale:'auto';scale.onchange=()=>{probe.scale=scale.value;drawScope();};
    choice(row,'Scale',scale,laneName(i)+' vertical scale');
    const slider=document.createElement('input');slider.type='range';slider.min=-3.5;slider.max=3.5;slider.step=.05;
    slider.value=probe.shift;slider.disabled=!raw;
    const shift=choice(row,'Position',slider,laneName(i)+' vertical offset in divisions');
    const value=document.createElement('output');value.textContent=compact(probe.shift);shift.append(value);
    slider.oninput=()=>{probe.shift=Number(slider.value);value.textContent=compact(probe.shift);drawScope();};
    holder.append(row);
  }
}
function configure(){
  const active=current.some(Boolean);
  for(const id of ['timebase','scope-freeze','scope-reset','trigger-mode','channel'])el(id).disabled=!active;
  const channel=el('channel'),old=channel.value;
  channel.replaceChildren(new Option('Overlay','both'),new Option('CH 1','0'),new Option('CH 2','1'));
  channel.value=['both','0','1'].includes(old)?old:'both';
  const trigger=el('trigger-channel'),prior=trigger.value;
  trigger.replaceChildren();
  for(let i=0;i<2;i++)if(current[i])trigger.add(new Option(laneName(i),String(i)));
  if(!active){trigger.add(new Option('—',''));el('trigger-mode').value='free';el('trigger-level').value='';}
  else if(prior!==''&&current[Number(prior)])trigger.value=prior;
  updateTriggerControls();setProbeControls();
  el('sample-rate').textContent=current.map((v,i)=>v?laneName(i)+' '+v.raw.sampleRate.toLocaleString('en-US')+' Hz':null).filter(Boolean).join(' · ')||'— Hz';
  updateFreeze();
}
function updateTriggerControls(){
  const on=el('trigger-mode').value!=='free'&&current.some(Boolean);
  el('trigger-channel').disabled=el('trigger-level').disabled=!on;
  const target=shown()[Number(el('trigger-channel').value)];
  el('trigger-unit').textContent=on?(target?.raw.unit||''):'';
}
function updateFreeze(){
  const button=el('scope-freeze');button.setAttribute('aria-pressed',String(!!held));
  button.textContent=held?'Unfreeze':'Freeze trace';
}
// Preserve the measured sample window when live acquisition continues behind a held trace.
export function captureScopeView(view){
  if(!view||view.heldSnapshot)return view;
  const {raw,time}=view;
  const first=Math.max(0,Math.ceil((time-history-raw.startTime)*raw.sampleRate)-1);
  const stop=Math.max(first,Math.ceil((time-raw.startTime)*raw.sampleRate-1e-7));
  const frozenRaw={...raw,startTime:raw.startTime+first/raw.sampleRate,
    channels:raw.channels.map(c=>({...c,values:c.values.slice(first,stop)}))};
  return {...view,raw:frozenRaw,heldSnapshot:true};
}
function autoTriggerLevel(){
  const id=Number(el('trigger-channel').value),v=shown()[id];
  if(!v)return;
  const raw=v.raw,row=raw.channels[probes[id].electrode].values;
  const {i0,i1}=rawWindow(raw,v.time,8*Number(el('timebase').value));
  if(i0>i1)return;
  let lo=row[i0],hi=lo;
  for(let i=i0+1;i<=i1;i++){lo=Math.min(lo,row[i]);hi=Math.max(hi,row[i]);}
  el('trigger-level').value=Number(((lo+hi)/2).toPrecision(7));
}
function triggerLag(span){
  const mode=el('trigger-mode').value,level=el('trigger-level').valueAsNumber;
  const id=Number(el('trigger-channel').value),v=shown()[id];
  if(mode==='free'||!v||!Number.isFinite(level))return null;
  const {raw,time}=v,row=raw.channels[probes[id].electrode].values;
  const head=v.sweepTime??time;
  const admitted=Math.ceil((time-raw.startTime)*raw.sampleRate-1e-7)-1;
  const last=Math.min(row.length-1,admitted,Math.floor((head-span/2-raw.startTime)*raw.sampleRate));
  const first=Math.max(1,last-Math.ceil(span*raw.sampleRate));
  for(let i=last;i>=first;i--){
    const a=row[i-1],b=row[i];
    if(mode==='rising'?a<level&&b>=level:a>level&&b<=level){
      const t=raw.startTime+(i-1+(level-a)/(b-a))/raw.sampleRate;
      return head-(t+span/2);
    }
  }
  return null;
}
function horizontalGrid(w,yTop,yBottom){
  for(let g=0;g<=verticalDivisions;g++){
    const y=yTop+g*(yBottom-yTop)/verticalDivisions,center=g===verticalDivisions/2;
    ctx.strokeStyle=center?'#565656':'#323232';ctx.setLineDash(center?[4,4]:[1,4]);
    ctx.beginPath();ctx.moveTo(2,y);ctx.lineTo(w-3,y);ctx.stroke();
  }
  ctx.setLineDash([]);
}
function drawTrace(id,view,w,yTop,yBottom,labelY,span,lag){
  const h=yBottom-yTop,right=w-4;
  const probe=probes[id], raw=view.raw,ch=raw.channels[probe.electrode];
  const end=(view.sweepTime??view.time)-lag,start=end-span;
  const lastAdmitted=Math.min(ch.values.length-1,Math.ceil((view.time-raw.startTime)*raw.sampleRate-1e-7)-1);
  const t=Math.min(end,raw.startTime+lastAdmitted/raw.sampleRate);
  if(t<start||t<raw.startTime)return;
  const {i0,i1}=rawWindow(raw,t,t-start);
  if(i1<i0)return;
  const row=ch.values;
  let lo=row[i0],hi=lo;
  for(let i=i0+1;i<=i1;i++){lo=Math.min(lo,row[i]);hi=Math.max(hi,row[i]);}
  if(probe.baseline==null)probe.baseline=row[0];
  const auto=probe.scale==='auto',mid=auto?(lo+hi)/2:probe.baseline;
  const div=auto?Math.max(1e-12,Math.abs(mid)*1e-10,(hi-lo)*.30):Number(probe.scale);
  const y=v=>(yTop+yBottom)/2-(probe.shift+(v-mid)/div)*h/verticalDivisions;
  const x=t=>2+(t-start)/span*(right-2);
  const tip=id===0?'#eeeeee':'#adadad';
  ctx.font='bold 10px '+mono;ctx.textAlign='left';ctx.fillStyle=tip;
  const title=laneName(id)+' · '+ch.name;
  const value=compact(row[i1])+' '+raw.unit+' · '+t.toFixed(2)+' s';
  const titleWidth=Math.max(0,Math.min(ctx.measureText(title).width,w*.42));
  ctx.fillText(title,3,labelY,titleWidth||1);
  ctx.font='9px '+mono;ctx.fillStyle='#b4b4b4';
  const units=compact(div)+' '+raw.unit+'/div';
  if(titleWidth+ctx.measureText(units+'   '+value).width+14<w)ctx.fillText(units,titleWidth+10,labelY);
  ctx.textAlign='right';ctx.fillText(value,right,labelY,w*.51);
  ctx.save();ctx.beginPath();ctx.rect(2,yTop,right-2,h);ctx.clip();
  ctx.strokeStyle=tip;ctx.lineWidth=id===0?1.35:1.9;ctx.setLineDash(id===0?[]:[4,2]);ctx.beginPath();
  let pixel=NaN,firstV=0,lastV=0,min=0,max=0;
  // One min/max pair per display column preserves narrow spikes.
  function flush(){
    if(!Number.isFinite(pixel))return;
    ctx.lineTo(pixel,y(firstV));ctx.lineTo(pixel,y(min));ctx.lineTo(pixel,y(max));ctx.lineTo(pixel,y(lastV));
  }
  ctx.moveTo(x(raw.startTime+i0/raw.sampleRate),y(row[i0]));
  for(let i=i0;i<=i1;i++){
    const px=Math.round(x(raw.startTime+i/raw.sampleRate)),v=row[i];
    if(px!==pixel){flush();pixel=px;firstV=min=max=v;}else{min=Math.min(min,v);max=Math.max(max,v);}
    lastV=v;
  }
  flush();ctx.stroke();
  const tail=x(raw.startTime+i1/raw.sampleRate),level=y(row[i1]);
  ctx.fillStyle=tip;ctx.beginPath();
  if(id===0)ctx.arc(tail,level,2.3,0,Math.PI*2);
  else{ctx.moveTo(tail,level-3);ctx.lineTo(tail+3,level+2);ctx.lineTo(tail-3,level+2);ctx.closePath();}
  ctx.fill();ctx.restore();
  return {id,center:y(mid),ink:tip};
}
function drawScope(){
  const w=eeg.clientWidth,h=eeg.clientHeight;if(!w||!h)return;
  const dpr=Math.min(2,window.devicePixelRatio||1);
  if(eeg.width!==Math.round(w*dpr)||eeg.height!==Math.round(h*dpr)){eeg.width=Math.round(w*dpr);eeg.height=Math.round(h*dpr);}
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  const sources=shown(),traces=axisRows().filter(id=>sources[id]?.raw.channels[0].values.length);
  const active=traces.length>0;
  el('scope-empty').hidden=active;
  const span=8*Number(el('timebase').value),edge=triggerLag(span),lag=edge??0;
  const mode=el('trigger-mode').value,edgeText=mode==='free'?'':edge===null?'Waiting for edge · ':'Triggered · ';
  el('span-label').textContent=active?(held?'Frozen · ':'')+edgeText+compact(span)+' s / screen':'— s / screen';
  if(!active)return;
  const top=28,floor=h-14;
  if(floor<=top)return;
  ctx.lineWidth=.75;
  for(let col=0;col<=8;col++){
    const x=2+(w-6)*col/8;
    ctx.strokeStyle=col%2?'#292929':'#373737';ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,floor);ctx.stroke();
  }
  horizontalGrid(w,top,floor);
  const marks=traces.map((id,i)=>drawTrace(id,sources[id],w,top,floor,11+13*i,span,lag));
  // Opposite edges keep the two position references legible at zero offset.
  for(const mark of marks){
    if(!mark)continue;
    const {id,center,ink}=mark,x=id===0?3:w-16;
    ctx.fillStyle='#191919';ctx.fillRect(x,center-5,13,10);
    ctx.font='bold 9px '+mono;ctx.textAlign='center';ctx.fillStyle=ink;
    ctx.fillText(String(id+1),x+6,center+3);
  }
  ctx.fillStyle='#ababab';ctx.font='9px '+mono;ctx.textAlign='left';ctx.fillText('−'+compact(span+lag)+' s',2,h-2);
  ctx.textAlign='right';ctx.fillText(lag>.0001?'−'+compact(lag)+' s':'Now',w-4,h-2);
  if(edge!==null){
    ctx.strokeStyle='#cccccc';ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(w/2,top);ctx.lineTo(w/2,floor);ctx.stroke();ctx.setLineDash([]);
  }
}
export function updateScope(views){
  let changed=!initialized,advanced=false;
  for(let i=0;i<2;i++){
    const old=current[i],next=views[i];
    if(old?.id!==next?.id){
      const probe=probes[i];
      probe.baseline=null;changed=true;
      // Position is a physical control. Keep the scale for another recording
      // in the same unit and retain the chosen electrode whenever it exists.
      if(next){
        const {channels,unit}=next.raw;
        probe.electrode=Math.max(0,channels.findIndex(c=>c.name===probe.electrodeName));
        probe.electrodeName=channels[probe.electrode].name;
        if(unit!==probe.unit)probe.scale='auto';
        probe.unit=unit;
      }
      if(held)held[i]=null;
    }else if(next&&old&&next.time<old.time){
      probes[i].baseline=null;changed=true;
      if(held)held[i]=null;
    }
    if(old?.time!==next?.time||old?.sweepTime!==next?.sweepTime)advanced=true;
  }
  if(held&&!held.some(Boolean))held=null;
  current=views.slice();initialized=true;
  if(changed)configure();
  if(changed||(!held&&advanced))drawScope();
}
el('channel').addEventListener('change',drawScope);
el('timebase').addEventListener('change',drawScope);
el('scope-freeze').addEventListener('click',()=>{
  if(held)held=null;
  else held=current.map(captureScopeView);
  updateFreeze();drawScope();
});
el('trigger-mode').addEventListener('change',()=>{
  updateTriggerControls();if(el('trigger-mode').value!=='free'&&!Number.isFinite(el('trigger-level').valueAsNumber))autoTriggerLevel();drawScope();
});
el('trigger-channel').addEventListener('change',()=>{updateTriggerControls();autoTriggerLevel();drawScope();});
el('trigger-level').addEventListener('input',drawScope);
el('scope-reset').addEventListener('click',()=>{
  probes.forEach(p=>{p.scale='auto';p.shift=0;});el('timebase').value='.25';el('channel').value='both';
  el('trigger-mode').value='free';el('trigger-level').value='';held=null;configure();drawScope();
});
new ResizeObserver(drawScope).observe(eeg);
