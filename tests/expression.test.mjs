import assert from 'node:assert/strict';
import test from 'node:test';
import {deriveExpression,expressions} from '../src/expression.js';
import {liveControls} from '../src/live-sound.js';

const balanced={t:3.23,groups:Array.from({length:3},()=>[1/3,1/3,1/3]),
  windowIndex:2,representationSource:'proxy',motionMean:.5,rawTexture:.5,
  de:[1,1,1,1,1],bandsAvailable:[true,true,true,true,true]};

test('the expressive score never reads a stimulus title, story condition or end rating',()=>{
  const renamed={...balanced,label:'fear',source:'anger',trialId:'new',ratings:[7,7,0],axis:-1,openness:.18};
  assert.deepEqual(deriveExpression(renamed),deriveExpression(balanced));
  assert.deepEqual(liveControls(renamed),liveControls(balanced));
  assert.deepEqual(deriveExpression({...balanced,t:399}),deriveExpression(balanced));
  assert.equal(Object.keys(expressions).length,9);
});

test('coverage limits chromatic detail and silence has zero acoustic output',()=>{
  const missing={...balanced,windowIndex:null,bandsAvailable:Array(5).fill(false)};
  assert.equal(deriveExpression(missing).mixture.neutral,1);
  const partial=deriveExpression({...balanced,bandsAvailable:[true,true,false,false,false]});
  assert.equal(partial.resolution,.4);assert(partial.mixture.neutral>=.6);
  assert(liveControls({...balanced,de:Array(5).fill(-12.4),motionMean:0,rawTexture:0}).every(v=>v.gain===0));
  assert(liveControls(balanced,false).every(v=>v.gain===0));
});

test('nine musical colours can each lead for different measurements without metadata',()=>{
  const rows=[[.96,.02,.02],[.02,.96,.02],[.02,.02,.96],[.34,.33,.33]];
  const lead=new Set(['neutral']);
  for (const a of rows) for(const b of rows) for(const c of rows) {
    for(const m of [.03,.23,.40,.5,.66,.80,.98]){
      const frame={...balanced,groups:[a,b,c],motionMean:m,rawTexture:m};
      const expr=deriveExpression(frame), entries=Object.entries(expr.mixture);
      assert(Math.abs(entries.reduce((v,[,w])=>v+w,0)-1)<1e-12);
      lead.add(entries.reduce((x,y)=>x[1]>y[1]?x:y)[0]);
      assert(expr.pigment.every(v=>Number.isFinite(v)&&v>=0&&v<=1));
    }
  }
  assert.deepEqual([...lead].sort(),Object.keys(expressions).sort());
  const warm=deriveExpression(balanced);
  const rush=deriveExpression({...balanced,groups:rows.slice(0,3).map(()=>rows[0]),motionMean:1,rawTexture:1,de:[1,1,1,1,2]});
  assert(warm.warmth>rush.warmth && rush.roughness>warm.roughness && rush.intensity>warm.intensity);
});

test('actual sounding stems carry authored pitch sets, accents and roughness',()=>{
  const warm=liveControls(balanced);
  const parts=warm.flatMap(stem=>stem.notes);
  assert.equal(parts.length,10);
  assert.equal(new Set(parts.map(p=>p.id)).size,10);
  assert(parts.every(p=>p.gain>=0&&p.pitch>0&&p.roughness>=0));
  const pressure={...balanced,groups:[[.94,.03,.03],[.92,.04,.04],[.87,.08,.05]],
    rawTexture:1,motionMean:1,de:[1,1,1,1,2]};
  const reed=liveControls(pressure).flatMap(v=>v.notes).find(p=>p.id==='anger');
  const bright=parts.find(p=>p.id==='joy');
  assert(reed.gain>0 && reed.roughness>.3 && reed.pitch<bright.pitch);
  assert.notDeepEqual(liveControls({...balanced,t:3.55}),warm);
});
