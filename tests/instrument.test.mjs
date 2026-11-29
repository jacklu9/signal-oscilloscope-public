import assert from 'node:assert/strict';
import test from 'node:test';
import {createInstrument} from '../src/instrument.js';
import {createReceiver,helloPacket,samplesPacket,endPacket} from '../src/protocol.js';
import calibration from '../src/calibration.js';
const cfg={sampleRate:250,unit:'µV',channels:['A','B']};
function waves(frequency=10){
  return [0,1].map((_,c)=>Array.from({length:1000},(_,i)=>
    8*Math.sin(i/250*2*Math.PI*(frequency+c))+2*Math.cos(i/250*2*Math.PI*(19+c))));
}
function advance(engine,rows,start,stop,size){
  for(let pos=start;pos<stop;pos+=size)engine.push({channels:rows.map(r=>r.slice(pos,Math.min(pos+size,stop)))});
}
test('arrival order and chunk size preserve sample-time output; future samples are not required',()=>{
  const a=createInstrument(cfg),b=createInstrument(cfg),rows=waves();
  advance(a,rows,0,700,17);advance(b,rows,0,700,230);
  assert.deepEqual(a.output(),b.output());
  const saved=a.poseAt(2.5);advance(a,rows,700,1000,43);
  assert.deepEqual(a.poseAt(2.5),saved);
  assert.equal(b.output().time,2.8);
});
test('raw trace responds before first DE; complete windows change sound and shape',()=>{
  const a=createInstrument(cfg),b=createInstrument(cfg),lo=waves(5),hi=waves(31);
  advance(a,lo,0,249,29);
  assert.equal(a.output().frame.deSource,'waiting');
  assert(a.output().traces.oz.some(x=>x!==0));
  advance(a,lo,249,1000,39);advance(b,hi,0,1000,53);
  const x=a.output(),y=b.output();
  assert.equal(x.frame.windowIndex,3);assert.equal(x.frame.representationSource,'proxy');
  assert.equal(x.frame.axis,0);assert.equal(x.frame.deSource,'estimated');
  assert.notDeepEqual(x.layers[0].color,y.layers[0].color);
  assert.notDeepEqual(x.layers[0].position,y.layers[0].position);
  assert.notEqual(x.layers[0].density,y.layers[0].density);
  assert.notDeepEqual(x.voices,y.voices);
  assert(x.frame.groups.every(g=>Math.abs(g.reduce((s,v)=>s+v,0)-1)<1e-9));
});
test('custom units, insufficient sample rate and declined packet leave correct state',()=>{
  const e=createInstrument({sampleRate:5,unit:'counts',channels:['sensor']});
  e.push({channels:[[4,1,5,2,3]]});
  const x=e.output();assert.equal(x.frame.deSource,'unavailable');assert(x.frame.bandsAvailable.every(v=>!v));
  assert.throws(()=>e.push({channels:[[2,NaN]]}));assert.deepEqual(e.output(),x);
  const other=createInstrument({...cfg,unit:'counts'});advance(other,waves(),0,1000,3);
  assert.equal(other.output().frame.deSource,'relative');
});

test('a completed prefix keeps its motion and expressive colour when future samples arrive',()=>{
  const engine=createInstrument(cfg),input=waves(17);
  advance(engine,input,0,500,37);
  const {frame,layers,expression}=engine.output();
  assert.equal(frame.t,2);
  assert(Number.isFinite(frame.motionMean));
  const changed=input.map(row=>row.map((v,i)=>i<500?v:200*(i%2?1:-1)));
  advance(engine,changed,500,750,13);
  const history=engine.snapshot().readFrame(2);
  assert.equal(history.motionMean,frame.motionMean);
  assert.equal(history.rawTexture,frame.rawTexture);
  assert.deepEqual(engine.poseAt(2).layers,layers);
  assert(Math.abs(Object.values(expression.mixture).reduce((a,b)=>a+b,0)-1)<1e-9);
});
test('v1 checks ordering, disconnects, metadata and end; failure does not advance cursor',()=>{
  let e,ended=false;const events=[];
  const recv=createReceiver({hello(c){e=createInstrument(c);},samples(p){e.push(p);events.push(p);},end(){ended=true;}});
  const id='bench',p=samplesPacket(id,0,0,[[1,2],[2,3]]);
  assert.throws(()=>recv(p));recv(helloPacket(cfg,id));
  assert.throws(()=>recv({...p,streamId:'other'}));
  assert.throws(()=>recv({...p,firstSample:2}));
  assert.throws(()=>recv({...p,channels:[[0,1],[NaN,2]]}));
  assert.throws(()=>recv({...p,de:[0,1,2,3,4]}));
  recv(p);assert.throws(()=>recv(p));
  assert.throws(()=>recv(endPacket(id,1,9)));recv(endPacket(id,1,2));
  assert.equal(events.length,1);assert(ended);assert.throws(()=>recv(helloPacket(cfg,id)));
});

test('a registered coefficient row requires its own waveform and DE before release',()=>{
  // An all-zero, explicitly artificial archive lets a fresh clone test this
  // contract without shipping any participant samples or temporal responses.
  const names=['Oz','Cz'], rate=1000;
  const raw={sampleRate:rate,startTime:0,unit:'µV',channels:names.map(name=>({name,values:Array(30000).fill(0)}))};
  let hash=2166136261;
  for(let i=0;i<2*30000*8;i++)hash=Math.imul(hash,16777619)>>>0;
  const profile={...calibration,rawHash:hash,rawNames:names,story:{condition:.25,raw:1,label:'fixture'},
    referenceDE:Array.from({length:30},(_,i)=>[i,1,2,3,4]),
    referenceWeights:Array.from({length:30},(_,i)=>Array(32).fill((i+1)*.01))};
  const engine=createInstrument({sampleRate:rate,unit:'µV',channels:names,verifiedRaw:raw},profile);
  engine.push({channels:[Array(999).fill(0),Array(999).fill(0)]});
  assert.equal(engine.snapshot().frame.representationSource,'waiting');
  const last={channels:[[0],[0]],de:profile.referenceDE[0]};
  assert.throws(()=>engine.push({...last,channels:[[1],[0]]}));
  assert.throws(()=>engine.push({...last,de:profile.referenceDE[1]}));
  assert.throws(()=>engine.push({channels:last.channels}));
  assert.equal(engine.snapshot().time,.999);
  engine.push(last);
  assert.equal(engine.snapshot().frame.representationSource,'frozen');
  assert.deepEqual(engine.snapshot().frame.coefficients,profile.referenceWeights[0]);
});
