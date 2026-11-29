import {readJSONBlob} from './records.js';
import {loadCatalog} from './catalog.js';
import {createInstrument} from './instrument.js';
import {createReceiver,helloPacket,samplesPacket,endPacket} from './protocol.js';
import {openReplay} from './macos-replay.js';
import {loadSamples} from './voice-bank.js';
import {createLiveSound,liveControls} from './live-sound.js';
import * as field from './field.js';
import {prepareStage,drawStage} from './stage.js';
import {renderInstrumentMonitors,drawCables} from './monitors.js';
import {captureScopeView,updateScope} from './probe-display.js';

const $=id=>document.getElementById(id);
const slots=[null,null],ports=[],panels=[...document.querySelectorAll('.stage-panel')];
const stages=panels.map(p=>p.querySelector('canvas')),stageTasks=[],stageReady=[false,false];
const names=['CH 1','CH 2'],catalog=loadCatalog();
const play=$('play'),powerButton=$('power-toggle'),separation=$('stereo-separation');
const rack=$('backstage'),inspect=$('inspect-source');
const liveDialog=$('live-dialog'),importDialog=$('import-dialog'),picker=$('import-file');
let directory,audioContext,bankTask,inspected=0,wireSerial=0,revision=0,paintedRevision=-1;
let dialogSlot=0,importToken=0,pendingPair=null;
let powered=true,poweredAt=performance.now(),animation=null,lastDraw=-Infinity;

const current=s=>slots[s.slot]===s;
const sessionTime=s=>s?.input?s.count/s.config.sampleRate:0;
const running=s=>!!s?.input&&!s.paused&&!s.ended&&!s.warming&&!s.stale;
const clock=t=>String(Math.floor(t/60)).padStart(2,'0')+':'+(Math.floor(t*10+1e-7)%600/10).toFixed(1).padStart(4,'0');
function setText(node,text){if(node.textContent!==text)node.textContent=text;}
function message(node,text){setText(node,text);node.hidden=!text;}
function setError(slot,text){message(ports[slot].error,text);}
function invalidate(){revision++;}
function prepareVisual(slot){
  if(!stageTasks[slot])stageTasks[slot]=prepareStage(stages[slot],field,true).then(()=>{
    stageReady[slot]=true;invalidate();
  }).catch(e=>{stageTasks[slot]=null;throw e;});
  return stageTasks[slot];
}
function sampleBank(){return bankTask??=loadSamples().catch(e=>{bankTask=null;throw e;});}
const soundButton=$('enable-sound');
function updateSoundButton(){
  const needsSound=slots.some(s=>s&&!s.ended&&!s.paused&&(!s.bank||s.audioFailed||audioContext?.state!=='running'));
  const hide=!powered||!needsSound;
  if(soundButton.hidden!==hide)soundButton.hidden=hide;
}
soundButton.onclick=async()=>{
  const sources=slots.filter(s=>s&&!s.ended);
  // Call resume synchronously inside the trusted click; leave all input clocks running.
  const bank=await enableAudio();
  for(const s of sources){
    if(!current(s)||s.ended)continue;
    if(bank){
      s.bank=bank;s.audioFailed=false;
      if(ports[s.slot].error.textContent.startsWith('Audio '))setError(s.slot,'');
    }else setError(s.slot,'Audio could not start. Check browser sound permissions, then click Enable sound.');
  }
  updateSoundButton();invalidate();
};
function enableAudio(){
  try{
    const AC=window.AudioContext||window.webkitAudioContext;
    if(!powered||!AC)return Promise.resolve(null);
    if(!audioContext||audioContext.state==='closed'){
      const ctx=new AC({latencyHint:'interactive'});
      audioContext=ctx;
      ctx.onstatechange=()=>{
        if(ctx!==audioContext)return;
        if(ctx.state!=='running')for(const s of slots)if(s)closeSound(s);
        updateSoundButton();invalidate();
      };
    }
    return audioContext.resume().then(sampleBank).catch(()=>null);
  }catch{return Promise.resolve(null);}
}
function closeSound(s){s.sound?.close();s.sound=null;s.soundTime=-1;}
function stopTransport(s){
  s.attempt++;clearInterval(s.timer);s.timer=null;s.cancelTransport?.();s.cancelTransport=null;
}
function status(s){
  if(!s)return 'Empty';
  if(s.ended)return s.endReason==='eof'?'Ended':'Disconnected';
  if(!s.source||!s.input)return s.source?.external?'Waiting for handshake':'Connecting';
  if(s.warming)return 'Seeking';
  if(s.paused)return 'Paused';
  if(s.stale)return 'Waiting for samples';
  return s.count?'Running':'Waiting for samples';
}
function updateURL(){
  const url=new URL(location.href);
  for(let slot=0;slot<2;slot++){
    const suffix=slot?'2':'',s=slots[slot];
    for(const [param,value] of [['record',s?.key],['participant',s?.participant]]){
      if(value)url.searchParams.set(param+suffix,value);else url.searchParams.delete(param+suffix);
    }
  }
  history.replaceState(null,'',url);
}
function updateRoute(slot){
  const p=ports[slot],s=slots[slot];
  p.group.disabled=p.record.disabled=!powered||!directory;
  p.live.disabled=p.file.disabled=!powered;
  p.shell.dataset.connected=String(!!s&&!s.ended);
  setText(p.name,s?[s.detail||s.name,s.config?s.config.channels.length+' sensor '+(s.config.channels.length===1?'channel':'channels')+' · '+s.config.sampleRate+' Hz':''].filter(Boolean).join(' / '):'');
  p.pause.disabled=!s?.input||s.warming||(s.ended&&!s.source?.raw);
  setText(p.pause,s?.ended?'Replay':s?.paused?'Resume':'Pause');
  p.unplug.disabled=!s;
  p.pause.setAttribute('aria-label',p.pause.textContent+' '+names[slot]);
  p.seek.disabled=!powered||!s?.source?.raw;
  p.seek.max=String(s?.duration||0);
  setText(p.length,s?.duration?clock(s.duration):'—');
}
function updateControls(){
  updateSoundButton();
  for(let i=0;i<2;i++)updateRoute(i);
  const connected=slots.filter(s=>s&&!s.ended),anyRunning=slots.some(running);
  const inTransport=slots.some(s=>s?.input&&!s.paused&&!s.ended);
  setText($('power'),!powered?'Off':connected.length?connected.length+' of 2 connected':'No input');
  $('lamp').dataset.mode=!powered?'off':anyRunning?'playing':'paused';play.dataset.mode=anyRunning?'playing':'paused';
  play.disabled=!slots.some(s=>s?.input&&(!s.ended||s.source?.raw));
  setText(play.querySelector('span'),inTransport?'Pause all':'Play all');
  separation.disabled=inspect.disabled=!powered;
  powerButton.setAttribute('aria-pressed',String(powered));
  document.querySelector('.console').dataset.powered=String(powered);
  invalidate();
}
function remove(slot){
  const old=slots[slot];
  slots[slot]=null;
  if(old){stopTransport(old);closeSound(old);}
  setError(slot,'');stages[slot].style.visibility='hidden';
}
function disconnect(slot){
  remove(slot);populateSignals(slot);updateControls();updateURL();
}
function end(s,reason='eof',text=''){
  if(!current(s)||s.ended)return;
  s.ended=true;s.endReason=reason;s.warming=false;
  s.view=null;stages[s.slot].style.visibility='hidden';
  stopTransport(s);closeSound(s);if(text)setError(s.slot,text);
  updateControls();
}
function fault(s,error){
  if(!current(s))return;
  disconnect(s.slot);setError(s.slot,error.message||String(error));
}
function configFromRaw(raw){
  const n=raw?.channels?.[0]?.values?.length;
  if(!n||raw.channels.some(c=>!Array.isArray(c.values)||c.values.length!==n||!c.values.every(Number.isFinite)))
    throw Error('Raw channels must contain equally sized arrays of finite samples.');
  return {sampleRate:raw.sampleRate,unit:raw.unit||'a.u.',channels:raw.channels.map(c=>c.name)};
}
function attachReceiver(s){
  s.input=null;s.count=0;s.sequence=0;s.drawn=-1;s.soundTime=-1;s.wireId='probe-'+(++wireSerial);
  s.receive=createReceiver({
    hello(config){
      const raw=s.source.raw;
      if(raw&&(config.sampleRate!==s.config.sampleRate||config.unit!==s.config.unit||
        JSON.stringify(config.channels)!==JSON.stringify(s.config.channels)))throw Error('Handshake metadata differs from the waveform file.');
      s.config=config;s.input=createInstrument(s.profile?{...config,verifiedRaw:raw}:config,s.profile);
      updateControls();
    },
    samples(packet){
      s.input.push(packet);s.count+=packet.channels[0].length;
      const wasStale=s.stale;s.stale=false;s.lastPacket=performance.now();
      s.staleTimeout=Math.max(900,2500*packet.channels[0].length/s.config.sampleRate);
      if(wasStale)updateControls();
    },
    end(){end(s);}
  });
}
function localHello(s){s.receive(helloPacket(s.config,s.wireId));}
function localSamples(s,channels,de){
  s.receive(samplesPacket(s.wireId,s.sequence,s.count,channels,de));s.sequence++;
}
function pushThrough(s,end){
  const {raw,signal}=s.source,rate=s.config.sampleRate;
  while(s.count<end){
    const windowIndex=Math.floor(s.count/rate+1e-10),boundary=Math.ceil((windowIndex+1)*rate-1e-9);
    const stop=Math.min(end,boundary);
    localSamples(s,raw.channels.map(c=>c.values.slice(s.count,stop)),signal&&stop===boundary?signal.frames[windowIndex].values:undefined);
  }
}
function localTick(s){
  if(!current(s)||!running(s))return;
  const stop=Math.min(s.total,s.anchorCount+Math.floor((performance.now()-s.anchorMs)*s.config.sampleRate/1000));
  pushThrough(s,stop);
  if(s.count===s.total)s.receive(endPacket(s.wireId,s.sequence,s.count));
}
function startFile(s,from=0,hold=false){
  stopTransport(s);closeSound(s);s.ended=false;s.paused=hold;s.stale=false;s.warming=true;
  attachReceiver(s);
  const attempt=s.attempt,valid=()=>current(s)&&attempt===s.attempt;
  const ready=()=>{
    if(!valid())return;
    s.warming=false;
    if(s.count!==from)throw Error('The replay position differs from the received sample count.');
    if(s.count===s.total){end(s);return;}
    updateControls();
  };
  if(s.source.serverReplay){
    s.cancelTransport=openReplay({id:s.source.key,participant:s.source.participant,from,hold,
      onPacket(packet){if(valid())s.receive(packet);},
      onReady(){if(valid())ready();},onFailure(e){if(valid())fault(s,e);}});
  }else{
    localHello(s);pushThrough(s,from);ready();
    if(!hold&&!s.ended){
      s.anchorCount=from;s.anchorMs=performance.now();
      s.timer=setInterval(()=>{try{localTick(s);}catch(e){fault(s,e);}},20);
    }
  }
  updateControls();
}
function ingest(s,packet){
  if(!current(s)||s.ended)return;
  try{
    if(Array.isArray(packet?.channels)&&!packet.type&&!packet.kind&&!packet.v&&!packet.version){
      if(!s.input)localHello(s);
      localSamples(s,packet.channels,packet.de);
    }else s.receive(packet);
    if(s.packetError){setError(s.slot,'');s.packetError=false;}
  }catch(e){s.packetError=true;setError(s.slot,'Packet rejected. '+e.message);}
}
function startExternal(s){
  attachReceiver(s);
  if(!s.source.url)return;
  function incoming(event){
    if(!current(s)||s.ended)return;
    try{ingest(s,JSON.parse(event.data));}catch{setError(s.slot,'The sender must transmit JSON text packets.');}
  }
  if(s.source.external==='sse'){
    const stream=new EventSource(s.source.url);stream.onmessage=incoming;
    function last(event){
      let info={};try{info=event.data?JSON.parse(event.data):{};}catch{info={reason:event.data};}
      const problem=info.error||((info.reason&&!['eof','complete','end'].includes(info.reason))?(info.message||info.reason):'');
      end(s,problem?'error':'eof',problem?String(problem):'');
    }
    stream.addEventListener('end',last);stream.onerror=()=>end(s,'error','The SSE connection closed before the stream ended.');
    s.cancelTransport=()=>{stream.onmessage=stream.onerror=null;stream.removeEventListener('end',last);stream.close();};
  }else{
    const ws=new WebSocket(s.source.url);ws.onmessage=incoming;
    ws.onerror=()=>end(s,'error','WebSocket connection failed.');ws.onclose=()=>end(s,'closed','WebSocket closed before the stream ended.');
    s.cancelTransport=()=>{ws.onmessage=ws.onerror=ws.onclose=null;ws.close();};
  }
}
function goTo(s,time,hold){
  startFile(s,Math.min(s.total,Math.max(0,Math.round(time*s.config.sampleRate))),hold);
}
async function connect(slot,sourcePromise,{key=null,participant=null,name='Local input',detail='',audio=enableAudio()}={}){
  if(!powered)return;
  remove(slot);
  const s={slot,key,participant,name,detail,count:0,drawn:-1,soundTime:-1,attempt:0,paused:false,warming:false,stale:false,ended:false};
  slots[slot]=s;inspected=slot;inspect.value=String(slot);populateSignals(slot);updateControls();updateURL();
  try{
    const source=await sourcePromise;if(!current(s))return;
    s.source=source;s.name=source.name||name;s.key=source.key||key;s.participant=source.participant||participant;s.profile=source.profile;
    s.config=source.raw?configFromRaw(source.raw):source.config;
    if(source.raw){
      s.total=source.raw.channels[0].values.length;s.duration=s.total/s.config.sampleRate;
      startFile(s);
    }else startExternal(s);
    populateSignals(slot);updateControls();updateURL();
    prepareVisual(slot).catch(e=>{if(current(s)){s.visualError=e.message||String(e);invalidate();}});
    const bank=await audio;
    if(current(s)){
      if(bank)s.bank=bank;else setError(slot,'Audio is unavailable. Click Enable sound to retry.');
      updateSoundButton();
      invalidate();
    }
  }catch(e){fault(s,e);}
}
function populateSignals(slot){
  const p=ports[slot];if(!directory||!p)return;
  const person=directory.participants.find(g=>g.id===p.group.value);
  p.record.replaceChildren(new Option('Empty',''));
  if(person)for(const entry of person.trials)p.record.add(new Option(entry.label||entry.id,entry.id));
  const s=slots[slot];
  if(s){
    if(s.key&&person?.id===s.participant&&person.trials.some(t=>t.id===s.key))p.record.value=s.key;
    else{p.record.add(new Option(s.name,'__connected__'));p.record.value='__connected__';}
  }
}
function buildPort(slot){
  const shell=$('route-template').content.firstElementChild.cloneNode(true),find=sel=>shell.querySelector(sel);
  shell.dataset.slot=String(slot+1);shell.setAttribute('aria-label',names[slot]+' input');
  const p={shell,group:find('.source-group'),record:find('.source-record'),pause:find('.route-pause'),
    unplug:find('.route-unplug'),name:find('.route-name'),state:find('.route-state'),error:find('.route-error'),
    live:find('.route-live'),file:find('.route-import'),seek:find('.route-seek'),length:find('.route-length')};
  find('h2').textContent=names[slot];
  p.group.setAttribute('aria-label',names[slot]+' source group');
  p.record.setAttribute('aria-label',names[slot]+' signal');
  p.unplug.setAttribute('aria-label','Unplug '+names[slot]);
  p.seek.setAttribute('aria-label','Seek '+names[slot]+' recording in seconds');
  const unlock=()=>{if(powered&&audioContext?.state!=='running')void enableAudio();};
  shell.addEventListener('pointerdown',unlock);shell.addEventListener('click',unlock);shell.addEventListener('keydown',unlock);
  p.group.onchange=()=>populateSignals(slot);
  p.record.onchange=()=>{
    const key=p.record.value;
    if(!key){disconnect(slot);return;}
    const person=directory.participants.find(g=>g.id===p.group.value);
    const item=person?.trials.find(t=>t.id===key);
    if(item)void connect(slot,directory.open(item),{key,participant:person.id,name:item.name,detail:item.detail});
  };
  p.file.onclick=()=>{dialogSlot=slot;resetImport();setText($('import-title'),'Import signal · '+names[slot]);importDialog.showModal();};
  p.live.onclick=()=>{dialogSlot=slot;message($('live-status'),'');setText($('live-title'),'Live input · '+names[slot]);liveDialog.showModal();};
  p.unplug.onclick=()=>disconnect(slot);p.pause.onclick=()=>transportOne(slot);
  p.seek.oninput=()=>{
    const s=slots[slot];
    if(powered&&s?.source?.raw)goTo(s,Number(p.seek.value),s.paused||s.ended);
  };
  $('input-routes').append(shell);return p;
}
function pauseInput(s){
  if(s.source?.raw){
    if(!s.source.serverReplay)localTick(s);
    if(s.ended)return;
    // Stop at the sample time that was actually presented on this input.
    const head=s.view?.time??sessionTime(s);
    goTo(s,head,true);
  }else{
    if(s.view){
      s.view=captureScopeView(s.view);s.view.voices=liveControls(s.view.frame,false);
    }
    s.paused=true;closeSound(s);
  }
}
function resumeInput(s){
  s.audioFailed=false;
  const audio=enableAudio();
  audio.then(bank=>{if(current(s)&&bank){s.bank=bank;setError(s.slot,'');invalidate();}});
  if(s.source?.raw)goTo(s,s.ended?0:sessionTime(s),false);
  else s.paused=false;
}
function transportOne(slot){
  const s=slots[slot];if(!s?.input||s.warming)return;
  if(s.ended||s.paused)resumeInput(s);else pauseInput(s);
  updateControls();
}
play.onclick=()=>{
  const available=slots.filter(s=>s?.input&&!s.warming);
  if(available.some(s=>!s.paused&&!s.ended)){
    for(const s of available)if(!s.paused&&!s.ended)pauseInput(s);
  }else{
    const unfinished=available.filter(s=>!s.ended);
    if(unfinished.length){for(const s of unfinished)resumeInput(s);}
    else{for(const s of available)if(s.source.raw)resumeInput(s);}
  }
  updateControls();
};
function updateSeparation(){
  const percent=Number(separation.value);
  const label=percent===0?'Centered mix':percent===100?'CH 1 left · CH 2 right':percent+'% split';
  setText($('stereo-value'),label);separation.setAttribute('aria-valuetext',label);
  const sounding=slots.filter(s=>s?.sound);
  for(const s of sounding)s.sound.setMix(sounding.length,percent/100);
}
separation.oninput=updateSeparation;
inspect.onchange=()=>{inspected=Number(inspect.value);invalidate();};
rack.addEventListener('toggle',()=>{if(rack.open)drawCables();invalidate();});
$('scope-freeze').addEventListener('click',invalidate);

window.addEventListener('eeg-frame',event=>{
  const input=event.detail;
  if(input?.slot===1||input?.slot===2){
    const s=slots[input.slot-1];if(s?.source?.external==='event')ingest(s,input.packet);return;
  }
  const listeners=slots.filter(s=>s?.source?.external==='event'&&!s.ended);
  if(listeners.length===1)ingest(listeners[0],input);
  else for(const s of listeners)setError(s.slot,'Address this event with {slot: 1 or 2, packet: …}.');
});
$('live-connect').onclick=()=>{
  try{
    const config={sampleRate:Number($('live-rate').value),unit:$('live-unit').value.trim(),channels:$('live-names').value.split(',').map(n=>n.trim())};
    const address=$('live-url').value.trim(),url=address?new URL(address):null;
    if(url&&(!['http:','https:','ws:','wss:'].includes(url.protocol)||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)))
      throw Error('Use a loopback SSE or WebSocket URL.');
    const external=!url?'event':url.protocol.startsWith('http')?'sse':'socket';
    void connect(dialogSlot,{name:url?'Local sensor · '+url.host:'Local event input',external,config,url:url?.href});
    liveDialog.close();
  }catch(e){message($('live-status'),e.message);}
};
function resetImport(){
  importToken++;pendingPair=null;picker.value='';$('manual-pair').hidden=true;$('pair-check').checked=false;
  message($('import-status'),'');$('confirm-pair').disabled=true;
}
importDialog.addEventListener('close',resetImport);
function useImport(slot,data,audio){importDialog.close();void connect(slot,data,{name:data.name,audio});}
picker.onchange=async()=>{
  const token=++importToken,slot=dialogSlot,selected=[...picker.files];pendingPair=null;
  $('manual-pair').hidden=true;if(!selected.length)return;
  const audio=enableAudio();
  try{
    if(selected.length>2)throw Error('Select one waveform or one waveform and its DE.');
    const items=await Promise.all(selected.map(readJSONBlob));if(token!==importToken)return;
    if(items.length===1&&!items[0].value.signal&&!items[0].value.frames){
      const raw=items[0].value.raw||items[0].value;configFromRaw(raw);
      useImport(slot,{raw,name:selected[0].name},audio);return;
    }
    const data=await (await catalog).paired(items);if(token!==importToken)return;
    if(data.needsDeclaration){
      pendingPair=data;$('manual-pair').hidden=false;$('pair-check').checked=false;$('confirm-pair').disabled=true;
      message($('import-status'),'The time ranges match. Confirm the recording identity.');
    }else useImport(slot,data,audio);
  }catch(e){if(token===importToken)message($('import-status'),e.message);}
};
$('pair-check').onchange=()=>{$('confirm-pair').disabled=!$('pair-check').checked;};
$('confirm-pair').onclick=()=>{if(pendingPair&&$('pair-check').checked)useImport(dialogSlot,pendingPair,enableAudio());};

function present(now){
  setText($('time'),clock(powered?Math.max(0,now-poweredAt)/1000:0));
  for(const s of slots){
    if(s?.input&&!s.source.raw&&s.count&&!s.paused&&!s.ended&&!s.stale&&now-s.lastPacket>s.staleTimeout){
      s.stale=true;s.view=null;stages[s.slot].style.visibility='hidden';closeSound(s);updateControls();
    }
  }
  const playing=slots.filter(running);
  const audible=playing.filter(s=>audioContext?.state==='running'&&s.bank&&!s.audioFailed&&s.count>0);
  const split=Number(separation.value)/100;
  const forced=paintedRevision!==revision;
  let changed=forced;
  const views=slots.map((s,slot)=>{
    if(!s||s.ended||s.stale)return null;
    if(!s.input||s.warming)return s.view??null;
    if(!s.count)return null;
    if(s.paused&&!s.source.raw&&s.view){
      if(forced&&stageReady[slot]&&s.view.time>0)drawStage(stages[slot],field,s.view.pose);
      return s.view;
    }
    const t=sessionTime(s);
    const sweepTime=t+(s.paused?0:Math.max(0,now-s.lastPacket)/1000);
    s.sound?.setMix(audible.length,split);
    if(!forced&&s.view&&s.drawn===t){
      if(!s.paused)s.view={...s.view,sweepTime};
      return s.view;
    }
    const engine=s.input,snap=engine.snapshot(),frame=t===snap.time?snap.frame:snap.readFrame(t);
    if(t!==snap.time)frame.traces=snap.tracesAt(t);
    const pose=s.input.poseAt(t);
    let isAudible=audible.includes(s);
    if(isAudible){
      try{
        if(!s.sound){
          s.sound=createLiveSound(audioContext,s.bank,{slot});
          s.sound.setMix(audible.length,split);
        }
        if(s.soundTime!==t){s.sound.sync(t,snap.readFrame,true);s.soundTime=t;}
      }catch(e){
        closeSound(s);s.audioFailed=true;isAudible=false;
        setError(slot,'Audio could not start. '+(e.message||String(e)));
      }
    }
    s.drawn=t;changed=true;
    const elapsed=clock(t);
    s.view={id:s,config:s.config,name:s.name,time:t,sweepTime,raw:snap.raw,frame,pose,voices:liveControls(frame,isAudible),
      axisInfo:snap.axisInfo,profile:s.profile,signal:s.source.signal,
      kind:s.profile?'trial':s.source.raw?'import':'external',elapsed};
    if(t>0&&stageReady[slot]){
      drawStage(stages[slot],field,pose);stages[slot].style.visibility='visible';
    }
    return s.view;
  });
  updateSoundButton();
  if(!changed){
    // The common sweep continues between packets while the 3D/audio model
    // stays at the most recently measured sample.
    if(playing.length)updateScope(views);
    return;
  }
  paintedRevision=revision;
  const n=views.filter(Boolean).length;
  $('projection').dataset.count=String(n);
  for(let i=0;i<2;i++){
    const s=slots[i],panel=panels[i],view=views[i];
    panel.hidden=!view;
    const head=s?.ended?sessionTime(s):view?.time??0;
    const stamp=s?.source?.raw||view?clock(head):'';
    const slider=ports[i].seek;
    if(!s?.warming){
      slider.value=String(head);
      slider.style.setProperty('--pct',s?.duration?100*head/s.duration+'%':'0%');
      slider.setAttribute('aria-valuetext',clock(head));
    }
    setText(ports[i].state,status(s)+(stamp?' · '+stamp:''));
    if(s)setText(panel.querySelector('.stage-caption'),names[i]+' · '+s.name+(s.visualError?' · '+s.visualError:''));
  }
  message($('stage-message'),!powered?'Powered off':n?'':slots.some(s=>s&&!s.ended)?'Waiting for samples':'Waiting for a signal');
  renderInstrumentMonitors(views,inspected);
}
for(const p of panels)new ResizeObserver(()=>{
  const canvas=p.querySelector('canvas'),dpr=Math.min(devicePixelRatio||1,1.25);
  if(!p.clientWidth)return;
  canvas.width=Math.max(2,Math.min(1200,Math.round(p.clientWidth*dpr)));
  canvas.height=Math.max(2,Math.round(p.clientHeight*dpr));invalidate();
}).observe(p);
function loop(now){
  if(!powered)return;
  animation=requestAnimationFrame(loop);
  if(now-lastDraw<1000/32)return;
  lastDraw=now;present(now);
}
powerButton.onclick=()=>{
  powered=!powered;
  if(powered){
    poweredAt=performance.now();lastDraw=-Infinity;
    animation=requestAnimationFrame(loop);
  }else{
    cancelAnimationFrame(animation);animation=null;
    resetImport();
    if(importDialog.open)importDialog.close();
    if(liveDialog.open)liveDialog.close();
    for(let i=0;i<slots.length;i++){remove(i);populateSignals(i);}
    if(audioContext){void audioContext.close().catch(()=>{});audioContext=null;}
    updateURL();
  }
  updateControls();present(performance.now());
};
for(let i=0;i<2;i++)ports.push(buildPort(i));
updateControls();updateSeparation();
catalog.then(c=>{
  directory=c;const q=new URL(location.href).searchParams;
  for(let i=0;i<2;i++){
    const p=ports[i],suffix=i?'2':'';
    p.group.replaceChildren(...c.participants.map(g=>new Option(g.label||g.id,g.id)));
    const initial=c.participants.find(g=>g.id===q.get('participant'+suffix));
    if(initial)p.group.value=initial.id;
    populateSignals(i);
    // Browser audio requires a gesture. A deep link offers the record in its menu.
    const target=q.get('record'+suffix);
    const linked=target&&initial?.trials.find(r=>r.id===target||r.previousId===target);
    if(linked){
      p.record.title='Choose '+(linked.label||linked.id)+' to connect.';
    }
  }
  updateControls();
}).catch(e=>message($('fault'),e.message));
void sampleBank().catch(()=>{});
animation=requestAnimationFrame(loop);
