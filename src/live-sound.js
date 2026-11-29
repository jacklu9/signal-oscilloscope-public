// The acquisition clock selects the notes, envelopes and signal controls.
// Web Audio is responsible only for creating and presenting the samples.
import {deriveExpression,expressions} from './expression.js';

const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const midiHz=note=>440*2**((note-69)/12);
const step=.02,period=2,overlap=.08,lead=.065;
const tickAt=t=>Math.floor(t/step+1e-8);
const positiveMod=(x,n)=>((x%n)+n)%n;
const parts=[...Object.values(expressions),{
  id:'ground',stem:3,instrument:'sine',step:1.28,notes:[38,45,38,38],
  gain:.11,attack:.065,decay:.32,gate:.93
}];
const baseCutoffs={harp:1450,a:1500,bell:1550,b:1150,reed:750,sine:420};
const cutoffRange={harp:2700,a:1550,bell:3900,b:1500,reed:2200,sine:360};
const pans=[-.30,.20,.31,-.04,-.25];

function soundingParts(frame,audible=true) {
  const e=deriveExpression(frame),[voice,tones,space]=frame.groups;
  const t=Math.max(0,frame.t),texture=frame.rawTexture;
  return parts.map(part=>{
    const {id,stem,instrument}=part,k=stem%3;
    const idx=Math.floor(t/part.step+1e-9), age=Math.max(0,t-idx*part.step);
    const note=part.notes[idx%part.notes.length];
    const weight=id==='ground'?.92:e.mixture[id];
    const attack=part.attack*(1.22-.42*e.intensity);
    const length=part.step*part.gate;
    const release=Math.min(.19,length*.27);
    const phase=clamp(age/attack);
    const onset=phase*phase*(3-2*phase);
    const cutoffEnvelope=clamp((length-age)/release);
    const struck=['harp','bell','reed'].includes(instrument);
    const sustain=struck?Math.exp(-age/(part.decay*(1.15-.22*texture))):.65+.35*Math.exp(-age/part.decay);
    const accent=idx%4===0?1:idx%2===0?.88:.76;
    const velocity=part.gain*(.44+.56*e.intensity)*(.73+.38*voice[k]);
    const envelope=onset*cutoffEnvelope*sustain*accent;
    const gain=audible && note!==null && !e.silent ? weight**.78*velocity*envelope:0;
    // Reference F0 for each vowel was measured before transposition. A slight
    // expressive inflection stays inside one semitone and follows signal tone.
    const cents=(tones[k]-.333)*9+(id==='disgust'?-21*clamp(age/length):0);
    const pitch=midiHz(note??part.notes.find(n=>n!==null))*2**(cents/1200);
    const cutoff=baseCutoffs[instrument]+cutoffRange[instrument]*(.50*tones[k]+.30*e.brightness+.20*texture);
    const roughness=id==='anger'||id==='fear'?e.roughness*(.26+.46*e.intensity):
      id==='disgust'?.27*e.roughness:0;
    const send=clamp(.12+.37*space[k]+.15*e.withdrawal+(instrument==='a'||instrument==='b'?.12:0));
    const pan=clamp(pans[stem]+.55*(space[(k+1)%3]-space[(k+2)%3]),-.80,.80);
    return {id,stem,instrument,gain,pitch,cutoff,send,pan,roughness,weight};
  });
}

// Five physical mixer strips can each carry several score parts at once.
export function liveControls(frame,audible=true) {
  const notes=soundingParts(frame,audible);
  return Array.from({length:5},(_,stem)=>{
    const parts=notes.filter(n=>n.stem===stem);
    const gain=parts.reduce((s,n)=>s+n.gain,0);
    const lead=parts.reduce((a,b)=>a.gain>=b.gain?a:b);
    const mean=key=>gain?parts.reduce((s,n)=>s+n.gain*n[key],0)/gain:lead[key];
    return {gain,level:gain,cutoff:mean('cutoff'),send:mean('send'),pan:mean('pan'),pitch:lead.pitch,
      notes:parts.map(({id,pitch,gain,roughness})=>({id,pitch,gain,roughness}))};
  });
}

function loopBuffer(ctx,sample) {
  const pcm=sample.pcm,rate=sample.rate,n=Math.min(Math.floor(rate*.68),Math.floor(pcm.length*.66));
  const start=Math.min(pcm.length-n,Math.max(0,Math.floor(pcm.length*.26))),fade=Math.max(2,Math.floor(n*.12));
  const buffer=ctx.createBuffer(1,n-fade,rate),out=buffer.getChannelData(0);
  for(let i=0;i<out.length;i++){
    const w=clamp((i-(out.length-fade))/fade);
    out[i]=(1-w)*pcm[start+fade+i]+w*pcm[start+Math.max(0,i-(out.length-fade))];
  }
  return buffer;
}
function cycleBuffer(ctx,kind) {
  const buffer=ctx.createBuffer(1,512,ctx.sampleRate),out=buffer.getChannelData(0);
  const spectra={harp:[.72,.19,.075,.025],bell:[.77,.06,.13,0,.04],
    reed:[.62,.045,.21,.025,.075,0,.025],sine:[1]};
  for(let i=0;i<out.length;i++) {
    const phase=2*Math.PI*i/out.length;
    out[i]=spectra[kind].reduce((sum,a,h)=>sum+a*Math.sin((h+1)*phase),0);
  }
  return buffer;
}

export function createLiveSound(ctx,bank,{slot=0}={}) {
  const tapes={a:loopBuffer(ctx,bank.a),b:loopBuffer(ctx,bank.b)};
  for(const kind of ['harp','bell','reed','sine'])tapes[kind]=cycleBuffer(ctx,kind);
  const buffers=parts.map(p=>tapes[p.instrument]);
  const rates=parts.map((p,i)=>p.instrument==='a'?1/172.6:p.instrument==='b'?1/328:buffers[i].duration);
  let graph=null,originTime=0,originAudio=0,lastTime=-1,lastTick=-1,closed=false,count=1,separation=0;
  const retiring=new Set();
  const gainForCount=()=>count===2?.50:1;
  const outputPan=()=>(slot===1?1:-1)*separation;

  function open(time,when) {
    const master=ctx.createGain(),wet=ctx.createGain(),send=ctx.createGain();
    const output=ctx.createGain(),placement=ctx.createStereoPanner(),nodes=[master,wet,send,output,placement];
    // Collect every dry voice and delay return before placing this probe. An
    // explicit mono input gives both ears the same mix at centre and prevents
    // a stereo return from leaking to the other ear at the ends of the dial.
    placement.channelCount=1;placement.channelCountMode='explicit';
    placement.channelInterpretation='speakers';
    output.gain.value=gainForCount();placement.pan.value=outputPan();
    master.gain.value=2.35;wet.gain.value=.36;
    master.connect(placement);placement.connect(output);output.connect(ctx.destination);wet.connect(master);
    for(const [seconds,angle] of [[.139,-.65],[.211,.65],[.347,.12]]){
      const delay=ctx.createDelay(1),pan=ctx.createStereoPanner(),feedback=ctx.createGain(),damp=ctx.createBiquadFilter();
      delay.delayTime.value=seconds;pan.pan.value=angle;feedback.gain.value=.29;damp.frequency.value=1900;
      send.connect(delay);delay.connect(damp);damp.connect(feedback);feedback.connect(delay);damp.connect(pan);pan.connect(wet);
      nodes.push(delay,pan,feedback,damp);
    }
    const modulators=[];
    const lanes=parts.map((part,i)=>{
      const filter=ctx.createBiquadFilter(),volume=ctx.createGain(),pan=ctx.createStereoPanner(),amount=ctx.createGain();
      filter.type='lowpass';filter.Q.value=.51;volume.gain.value=0;amount.gain.value=0;
      filter.connect(volume);volume.connect(pan);pan.connect(master);volume.connect(amount);amount.connect(send);
      nodes.push(filter,volume,pan,amount);
      let entrance=filter,modGain=null;
      if(['anger','fear','disgust'].includes(part.id)){
        const tremolo=ctx.createBufferSource();modGain=ctx.createGain();entrance=ctx.createGain();
        const hz=part.id==='anger'?31:part.id==='fear'?38:17;
        tremolo.buffer=tapes.sine;tremolo.loop=true;tremolo.playbackRate.value=hz*tapes.sine.duration;
        modGain.gain.value=0;tremolo.connect(modGain);modGain.connect(entrance.gain);entrance.connect(filter);
        tremolo.start(when,positiveMod(time*hz,1)*tapes.sine.duration);modulators.push(tremolo);nodes.push(tremolo,modGain,entrance);
      }
      return {entrance,modGain,filter,volume,pan,amount};
    });
    return {output,placement,master,lanes,modulators,nodes,grains:new Map()};
  }
  function setMix(activeCount,spread=separation) {
    const next=activeCount>=2?2:1;
    if(!Number.isFinite(spread))throw Error('Stereo separation must be a finite number.');
    const normalized=clamp(spread);
    if(next!==count){
      count=next;
      if(graph)graph.output.gain.setTargetAtTime(gainForCount(),ctx.currentTime,.055);
    }
    if(normalized!==separation){
      separation=normalized;
      if(!graph)return;
      const pan=graph.placement.pan,now=ctx.currentTime;
      if(pan.cancelAndHoldAtTime)pan.cancelAndHoldAtTime(now);
      else{
        const start=pan.value;
        pan.cancelScheduledValues(now);pan.setValueAtTime(start,now);
      }
      pan.linearRampToValueAtTime(outputPan(),now+.035);
    }
  }
  function retire(old,delay) {
    const now=ctx.currentTime+delay;
    if(old.fadeAt!==undefined&&old.fadeAt<=now)return;
    old.fadeAt=now;retiring.add(old);clearTimeout(old.disconnectTimer);
    old.master.gain.cancelScheduledValues(now);old.master.gain.setValueAtTime(old.master.gain.value,now);
    old.master.gain.linearRampToValueAtTime(0,now+.012);
    for(const group of old.grains.values())for(const source of group.sources)source.stop(now+.015);
    for(const source of old.modulators)source.stop(now+.016);
    old.disconnectTimer=setTimeout(()=>{
      old.nodes.forEach(node=>node.disconnect());retiring.delete(old);
    },40+delay*1000);
  }
  function release(delay=0) {
    if(delay===0)for(const old of retiring)retire(old,0);
    if(graph){retire(graph,delay);graph=null;}
  }
  // Calculate the tape phase from the same recent controls when seeking or
  // replacing the audio device. Each grain is anchored every two signal seconds.
  function grain(g,id,t,when,read,controls) {
    if(g.grains.has(id))return;
    const start=id*period,age=t-start,integral=new Float64Array(parts.length);
    for(let k=tickAt(start);k<=tickAt(t);k++){
      const span=Math.min(t,(k+1)*step)-Math.max(start,k*step);
      if(span<=1e-9)continue;
      const row=read(k);
      for(let i=0;i<parts.length;i++)integral[i]+=span*row[i].pitch*rates[i];
    }
    const sources=buffers.map((buffer,i)=>{
      const node=ctx.createBufferSource(),env=ctx.createGain();
      node.buffer=buffer;node.loop=true;node.playbackRate.setValueAtTime(rates[i]*controls[i].pitch,when);
      const fadeIn=id===0?1:clamp(age/overlap),fadeOut=clamp((period+overlap-age)/overlap);
      env.gain.setValueAtTime(Math.min(fadeIn,fadeOut),when);
      if(fadeIn<1)env.gain.linearRampToValueAtTime(1,when+overlap-age);
      if(age<period)env.gain.setValueAtTime(1,when+period-age);
      env.gain.linearRampToValueAtTime(0,when+period+overlap-age);
      node.connect(env);env.connect(g.lanes[i].entrance);
      node.start(when,positiveMod(start+integral[i],buffer.duration));node.stop(when+period+overlap-age+.003);
      node.onended=()=>{node.disconnect();env.disconnect();};
      return node;
    });
    g.grains.set(id,{sources});
  }
  function apply(t,when,read,initial) {
    const c=read(tickAt(t)),id=Math.floor((t+1e-9)/period),age=t-id*period;
    if(id>0&&age<overlap-1e-9)grain(graph,id-1,t,when,read,c);
    grain(graph,id,t,when,read,c);
    for(const key of graph.grains.keys())if(t>=(key+1)*period+overlap-1e-9)graph.grains.delete(key);
    for(let i=0;i<parts.length;i++){
      const p=c[i],lane=graph.lanes[i];
      const set=(param,v,timeConstant)=>initial?param.setValueAtTime(v,when):param.setTargetAtTime(v,when,timeConstant);
      set(lane.volume.gain,p.gain,.012);set(lane.filter.frequency,p.cutoff,.042);
      set(lane.pan.pan,p.pan,.06);set(lane.amount.gain,p.send,.06);
      if(lane.modGain){set(lane.modGain.gain,.5*p.roughness,.032);set(lane.entrance.gain,1-.5*p.roughness,.032);}
      for(const g of graph.grains.values())g.sources[i].playbackRate.setValueAtTime(rates[i]*p.pitch,when);
    }
  }
  function sync(t,readFrame,audible=true,presentationTime=ctx.currentTime) {
    if(!Number.isFinite(t)||t<0||typeof readFrame!=='function')throw Error('A valid sample time and frame reader are required.');
    if(closed||!audible){release();return liveControls(readFrame(t),false);}
    const cache=new Map(),read=k=>{
      if(!cache.has(k))cache.set(k,soundingParts(readFrame(k*step)));
      return cache.get(k);
    };
    const now=presentationTime,tick=tickAt(t);
    const alignment=originAudio+t-originTime-now;
    if(!graph||t<lastTime-1e-8||t-lastTime>.35||alignment<-.10||alignment>.25){
      release(graph?lead:0);originTime=t;originAudio=now+lead;graph=open(originTime,originAudio);
      graph.master.gain.setValueAtTime(0,originAudio);graph.master.gain.linearRampToValueAtTime(2.35,originAudio+.012);
      apply(t,originAudio,read,true);lastTick=tick;
    }else{
      for(let k=lastTick+1;k<=tick;k++)apply(k*step,Math.max(now,originAudio+k*step-originTime),read,false);
      lastTick=tick;
    }
    lastTime=t;return liveControls(readFrame(t));
  }
  return {sync,setMix,update(f,audible=true){return sync(Math.max(0,f.t||0),()=>f,audible);},
    close(delay=0){if(!closed){closed=true;release(Math.max(0,delay));}}};
}
