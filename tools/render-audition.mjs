// Audition a time window through the instrument's normal Web Audio graph.
// Start the local preview server first. Example:
// node tools/render-audition.mjs --participant test-signals --record two-channel --out /tmp/test.wav
import {parseArgs} from 'node:util';
import {writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';

const {values:args}=parseArgs({options:{
  participant:{type:'string'},record:{type:'string'},out:{type:'string'},
  from:{type:'string',default:'0'},seconds:{type:'string',default:'10'},
  url:{type:'string',default:'http://127.0.0.1:8790/'}
}});
const start=Number(args.from),duration=Number(args.seconds),url=new URL(args.url);
if(!args.participant||!args.record||!args.out||!Number.isFinite(start)||start<0||
   !Number.isFinite(duration)||duration<=0||duration>90||!['127.0.0.1','localhost','[::1]'].includes(url.hostname))
  throw Error('Use --participant ID --record ID --out FILE, with an optional --from and --seconds (up to 90).');
const browser=await chromium.launch({channel:process.env.SCOPE_BROWSER_CHANNEL||undefined});
try{
  const page=await browser.newPage();
  // Use a bare same-origin document; no UI player runs alongside the export.
  const harness=new URL('/_audition_',url);
  await page.route(harness.href,route=>route.fulfill({contentType:'text/html',body:'<html lang="en"></html>'}));
  await page.goto(harness.href);
  const bytes=await page.evaluate(async({participant,record,start,duration})=>{
    const {loadCatalog}=await import('/src/catalog.js');
    const {createInstrument}=await import('/src/instrument.js');
    const {createReceiver,helloPacket,samplesPacket}=await import('/src/protocol.js');
    const {createLiveSound}=await import('/src/live-sound.js');
    const {loadSamples}=await import('/src/voice-bank.js');
    const catalog=await loadCatalog(),row=catalog.participants.find(p=>p.id===participant)?.trials.find(t=>t.id===record);
    if(!row)throw Error('The requested participant and recording are absent from the local catalogue.');
    const source=await catalog.open(row),raw=source.raw,fs=raw.sampleRate;
    const frames=raw.channels[0].values.length;
    const first=Math.round(start*fs),end=Math.min(frames,Math.round((start+duration)*fs));
    if(end<=first)throw Error('The excerpt begins beyond the end of the recording.');
    const actual=(end-first)/fs,rate=24000,ctx=new OfflineAudioContext(2,Math.ceil(rate*actual),rate);
    const sound=createLiveSound(ctx,await loadSamples());
    const receiver=createReceiver({
      hello(config){input=createInstrument(source.profile?{...config,verifiedRaw:raw}:config,source.profile);},
      samples(packet){input.push(packet);}
    });
    let input,seq=0,pos=0;
    const config={sampleRate:fs,channels:raw.channels.map(c=>c.name),unit:raw.unit||'a.u.'};
    receiver(helloPacket(config,'audition'));
    const block=Math.max(1,Math.round(fs*.04));
    while(pos<end){
      const window=Math.floor(pos/fs+1e-10),boundary=Math.ceil((window+1)*fs-1e-9);
      const stop=Math.min(end,pos+block,boundary,pos<first?first:end);
      const de=stop===boundary?source.signal?.frames[window]?.values:undefined;
      receiver(samplesPacket('audition',seq++,pos,raw.channels.map(c=>c.values.slice(pos,stop)),de));
      pos=stop;
      if(pos>=first){const snap=input.snapshot();sound.sync(snap.time,snap.readFrame,true,(pos-first)/fs);}
    }
    sound.close(Math.max(0,actual-.014));
    const output=await ctx.startRendering(),n=output.length;
    const buf=new ArrayBuffer(44+n*4),view=new DataView(buf);
    const tag=(pos,s)=>[...s].forEach((c,i)=>view.setUint8(pos+i,c.charCodeAt(0)));
    tag(0,'RIFF');view.setUint32(4,36+n*4,true);tag(8,'WAVE');tag(12,'fmt ');
    view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,2,true);
    view.setUint32(24,rate,true);view.setUint32(28,rate*4,true);view.setUint16(32,4,true);
    view.setUint16(34,16,true);tag(36,'data');view.setUint32(40,n*4,true);
    for(let c=0;c<2;c++){
      const pcm=output.getChannelData(c);
      for(let i=0;i<n;i++)view.setInt16(44+4*i+2*c,Math.max(-32768,Math.min(32767,Math.round(pcm[i]*32768))),true);
    }
    const u8=new Uint8Array(buf);let binary='';
    for(let i=0;i<u8.length;i+=8192)binary+=String.fromCharCode(...u8.subarray(i,i+8192));
    return btoa(binary);
  },{participant:args.participant,record:args.record,start,duration});
  await writeFile(args.out,Buffer.from(bytes,'base64'));
  console.log('Wrote '+args.out);
}finally{await browser.close();}
