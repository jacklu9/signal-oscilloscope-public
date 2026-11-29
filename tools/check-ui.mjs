// Exercise the acquisition and output paths used by the actual instrument.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const root=fileURLToPath(new URL('../',import.meta.url));
const server=spawn('python3',['-B','-u','tools/serve.py','--port','0'],{cwd:root,stdio:['ignore','pipe','inherit']});
const lines=createInterface({input:server.stdout});
let browser;
try{
  const {value:url,done}=await lines[Symbol.asyncIterator]().next();
  assert(!done,'The preview server closed before reporting its address.');
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/$/);
  browser=await chromium.launch({channel:process.env.SCOPE_BROWSER_CHANNEL||undefined});
  // Exercise the real shaders without depending on a runner having a physical GPU.
  const page=await browser.newPage({viewport:{width:1200,height:900},deviceScaleFactor:.3});
  const errors=[],streamIds=new Set(),requests=[];
  await page.addInitScript(()=>{
    // Tap each complete output, including effects returns, immediately before the speakers.
    const outputs=[],connect=AudioNode.prototype.connect;
    let speakerContext;
    window.interruptSound=()=>speakerContext.suspend();
    AudioNode.prototype.connect=function(destination,...args){
      const result=connect.call(this,destination,...args);
      if(destination instanceof AudioDestinationNode){
        speakerContext=this.context;
        const split=this.context.createChannelSplitter(2);
        connect.call(this,split);
        outputs.push([0,1].map(ch=>{
          const meter=this.context.createAnalyser();
          meter.fftSize=1024;
          connect.call(split,meter,ch);
          return meter;
        }));
      }
      return result;
    };
    window.outputLevels=()=>outputs.map(pair=>{
      const audio=pair.map(m=>{const data=new Float32Array(m.fftSize);m.getFloatTimeDomainData(data);return data;});
      const peak=data=>data.reduce((p,v)=>Math.max(p,Math.abs(v)),0);
      const l=peak(audio[0]),r=peak(audio[1]);
      const delta=peak(audio[0].map((v,i)=>v-audio[1][i]));
      return {l,r,delta};
    }).filter(({l,r})=>Math.max(l,r)>.0005);
  });
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>{
    const url=new URL(req.url());
    if(url.pathname==='/api/replay')requests.push(Object.fromEntries(url.searchParams));
  });
  const session=await page.context().newCDPSession(page);
  await session.send('Network.enable');
  session.on('Network.eventSourceMessageReceived',e=>{
    if(e.eventName==='message'){
      const p=JSON.parse(e.data);
      if(p.type==='samples'&&p.channels[0].length)streamIds.add(p.streamId);
    }
  });
  await page.goto(url);
  const ports=page.locator('.input-route');
  await ports.nth(1).waitFor();
  const status=(slot,part)=>page.waitForFunction(([slot,part])=>
    document.querySelectorAll('.route-state')[slot]?.textContent.startsWith(part),[slot,part]);
  const stage=slot=>page.locator('.stage-panel').nth(slot);
  const changeRange=(locator,value)=>locator.evaluate((el,v)=>{
    if(el.disabled)throw Error('Range is disabled: '+el.outerHTML);
    el.value=String(v);el.dispatchEvent(new Event('input',{bubbles:true}));
  },value);
  const seek=(slot,t)=>changeRange(ports.nth(slot).locator('.route-seek'),t);
  const cursor=(slot,t)=>page.waitForFunction(([slot,t])=>{
    const actual=document.querySelectorAll('.route-seek')[slot].valueAsNumber;
    return Math.abs(actual-t)<.055 && document.querySelectorAll('.route-state')[slot].textContent.startsWith('Paused');
  },[slot,t]);
  const selectSource=async(slot,id)=>{
    await ports.nth(slot).locator('.source-group').selectOption('test-signals');
    await ports.nth(slot).locator('.source-record').selectOption(id);
  };
  const advancing=async()=>{
    const label=await page.locator('#time').textContent();
    await page.waitForFunction(previous=>document.querySelector('#time').textContent!==previous,label);
  };
  const routePlay=slot=>ports.nth(slot).locator('.route-pause').dispatchEvent('click');
  const power=page.locator('#power-toggle');
  assert.equal(await power.getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('#scope-empty').isVisible(),true);
  await advancing();
  await ports.nth(0).locator('h2').click(); // A real gesture unlocks Web Audio.
  await selectSource(0,'two-channel');
  await status(0,'Running');
  assert.equal(await stage(1).isVisible(),false);
  // Start the second wire when the first clock is already well beyond sample 0.
  await page.waitForFunction(()=>document.querySelector('.route-seek').valueAsNumber>=1);
  await selectSource(1,'pulse-train');
  await status(1,'Running');
  await page.waitForFunction(()=>[...document.querySelectorAll('.stage-panel canvas')]
    .every(x=>x.checkVisibility({visibilityProperty:true})&&x.style.visibility==='visible'));
  const firstCanvas=await stage(0).locator('canvas').boundingBox();
  assert.deepEqual(await stage(1).locator('canvas').boundingBox(),firstCanvas);
  assert.equal(await stage(1).locator('canvas').evaluate(c=>getComputedStyle(c).mixBlendMode),'screen');
  assert.deepEqual(requests.slice(0,2).map(q=>[q.id,q.from,q.hold]),[
    ['two-channel','0','0'],['pulse-train','0','0']]);
  assert(streamIds.has('test-signals/two-channel')&&streamIds.has('test-signals/pulse-train'));
  assert.match(await page.locator('#sample-rate').textContent(),/250 Hz.*125 Hz/);
  const separation=page.locator('#stereo-separation');
  assert.equal(await separation.inputValue(),'0');
  await page.waitForFunction(()=>window.outputLevels().filter(o=>o.delta<.001*Math.max(o.l,o.r)).length>=2);
  // Recover interrupted sound at the current cursor, without a new replay connection.
  const connectionsBefore=requests.length;
  await page.evaluate(()=>window.interruptSound());
  await page.locator('#enable-sound').waitFor({state:'visible'});
  await page.locator('#enable-sound').click();
  await page.locator('#enable-sound').waitFor({state:'hidden'});
  await page.waitForFunction(()=>window.outputLevels().length>=2);
  assert.equal(requests.length,connectionsBefore);
  await changeRange(separation,50);
  await page.waitForFunction(()=>{
    const rows=window.outputLevels();
    return rows.some(o=>o.r/o.l>.2&&o.r/o.l<.8)&&rows.some(o=>o.l/o.r>.2&&o.l/o.r<.8);
  });
  await changeRange(separation,100);
  await page.waitForFunction(()=>{
    const rows=window.outputLevels();
    return rows.some(o=>o.r<.002*o.l)&&rows.some(o=>o.l<.002*o.r);
  });
  await page.locator('#play').dispatchEvent('click');
  await Promise.all([status(0,'Paused'),status(1,'Paused')]);
  await seek(0,4);await cursor(0,4);
  await seek(1,2);await cursor(1,2);await cursor(0,4);
  await advancing();
  // Measure the actual monochrome paths in canvas space; this catches accidental split panes.
  const paths=async(channel,offset)=>page.evaluate(([channel,offset])=>{
    const ctx=document.querySelector('#eeg').getContext('2d'),traces=[];
    const original=Object.fromEntries(['beginPath','lineTo','stroke'].map(name=>[name,ctx[name]]));
    let lo,hi;
    ctx.beginPath=function(...args){lo=Infinity;hi=-Infinity;return original.beginPath.apply(this,args);};
    ctx.lineTo=function(x,y){lo=Math.min(lo,y);hi=Math.max(hi,y);return original.lineTo.call(this,x,y);};
    ctx.stroke=function(...args){
      if(['#eeeeee','#adadad'].includes(this.strokeStyle) && lo<hi)traces.push((lo+hi)/2);
      return original.stroke.apply(this,args);
    };
    try{
      const control=document.querySelector('[aria-label="CH '+channel+' vertical offset in divisions"]');
      control.value=String(offset);control.dispatchEvent(new Event('input'));
      return traces;
    }finally{Object.assign(ctx,original);}
  },[channel,offset]);
  const centered=await paths(1,0),raised=await paths(2,1);
  assert.equal(centered.length,2);assert.equal(raised.length,2);
  assert(Math.abs(centered[0]-centered[1])<1,'Both automatic-scale traces should share a centerline.');
  assert(Math.abs(centered[0]-raised[0])<1 && raised[1]<centered[1]-5,'Only CH 2 should move upward.');
  await page.locator('#backstage summary').first().dispatchEvent('click');
  for(const choice of ['0','1']){
    await page.locator('#inspect-source').selectOption(choice);
    assert.doesNotMatch(await page.locator('body').innerText(),/\p{Script=Han}/u);
  }
  // Resume the later input alone, then let CH 1 cross its own EOF with the sweep frozen.
  await seek(0,29.4);await cursor(0,29.4);
  await routePlay(1);await status(1,'Running');await status(0,'Paused');
  await page.locator('#scope-freeze').dispatchEvent('click');
  await routePlay(0);await status(0,'Ended');await status(1,'Running');
  assert.equal(await stage(0).isVisible(),false);
  assert.equal(await stage(1).isVisible(),true);
  assert.match(await page.locator('#sample-rate').textContent(),/^CH 2 125 Hz$/);
  await page.waitForFunction(()=>{
    const levels=window.outputLevels();
    return levels.length>0&&levels.every(o=>o.l<.002*o.r);
  });
  await seek(1,23.6);await status(1,'Ended');
  assert.equal(await stage(1).isVisible(),false);
  assert.equal(await page.locator('#scope-empty').isVisible(),true);
  assert.equal(await page.locator('#scope-freeze').getAttribute('aria-pressed'),'false');
  await page.waitForFunction(()=>window.outputLevels().length===0);
  await advancing();
  // EOF leaves a replayable recording attached. Power off must clear even an active wire.
  await routePlay(1);await status(1,'Running');await status(0,'Ended');
  await power.dispatchEvent('click');
  assert.equal(await power.getAttribute('aria-pressed'),'false');
  await Promise.all([status(0,'Empty'),status(1,'Empty')]);
  for(let i=0;i<2;i++){
    assert.equal(await ports.nth(i).locator('.source-record').isDisabled(),true);
    assert.equal(await stage(i).isVisible(),false);
  }
  assert.equal(await page.locator('#time').textContent(),'00:00.0');
  assert.equal(await page.locator('#scope-empty').isVisible(),false);
  assert.equal(await page.locator('#eeg').isVisible(),false);
  // Toggle while connected and verify that a new acquisition is possible after startup.
  await power.dispatchEvent('click');
  assert.equal(await power.getAttribute('aria-pressed'),'true');
  await advancing();
  await selectSource(1,'pulse-train');await status(1,'Running');
  await ports.nth(1).locator('.route-unplug').dispatchEvent('click');await status(1,'Empty');
  await advancing();assert.deepEqual(errors,[]);
  console.log('Independent clocks and EOF, idle power, shared sweep, vertical position and measured stereo separation passed.');
}finally{
  await browser?.close();
  lines.close();
  if(server.exitCode===null&&server.signalCode===null){const stop=once(server,'exit');server.kill();await stop;}
}
