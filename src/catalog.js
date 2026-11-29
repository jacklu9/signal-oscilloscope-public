// Catalogue paths stay relative to the root, including when hosted in a subdirectory.
import {pairRecords,readJSONBlob} from './records.js';
const root=new URL('../',import.meta.url);
const valueKey=(person,trial)=>JSON.stringify([person,trial]);
const isSha256=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);

async function readFile(path){
  const url=new URL(path,root);
  if(url.origin!==root.origin||!url.pathname.startsWith(root.pathname))throw Error('Catalogue assets must be inside the project.');
  const response=await fetch(url);
  if(response.status===503)throw Error('This FACED recording is not cached yet. Check the connection to NEMAR and try again.');
  if(!response.ok)throw Error('Could not read catalogue asset '+path);
  return readJSONBlob(new File([await response.blob()],decodeURIComponent(url.pathname.split('/').pop())));
}
const testGenerators=new Map([['two-channel',testSignal],['pulse-train',pulseTrain]]);

export async function loadCatalog(){
  let manifest,local=false;
  const response=await fetch(new URL('api/catalog',root),{headers:{Accept:'application/json'}});
  if(response.ok&&response.headers.get('content-type')?.includes('application/json')){
    manifest=await response.json();local=true;
  }else if(response.status===404||response.status===405||response.ok){
    const fallback=await fetch(new URL('catalog.json',root));
    if(!fallback.ok)throw Error('Could not read the signal catalogue.');
    manifest=await fallback.json();
  }else throw Error('Could not load the local catalogue. Check both catalog.json files.');
  if(manifest.version!==1||!Array.isArray(manifest.participants))throw Error('Invalid signal catalogue.');
  const entries=new Map(),pairs=[];
  const participants=manifest.participants.map(person=>{
    if(typeof person.id!=='string'||!Array.isArray(person.trials))throw Error('A source group requires an id and a trials array.');
    const trials=person.trials.map(row=>{
      if(typeof row.id!=='string'||!(row.raw||row.generator))throw Error('A signal requires an id and either a waveform file or a generator.');
      const key=valueKey(person.id,row.id);
      if(entries.has(key))throw Error('Duplicate catalogue entry '+row.id);
      const entry={...row,key,participant:person.id,name:(person.label||person.id)+' · '+(row.label||row.id)};
      if(row.profile){
        if(!row.raw||!row.signal||!isSha256(row.rawHash)||!isSha256(row.profileHash)
          ||!Array.isArray(row.signalHashes)||!row.signalHashes.length||!row.signalHashes.every(isSha256))
          throw Error('Archived models require 64-character lowercase SHA-256 digests for the waveform, DE and model files.');
        pairs.push({key,rawHash:row.rawHash,signalHashes:row.signalHashes,participant:person.id,video:row.video,name:entry.name});
      }
      entries.set(key,entry);return entry;
    });
    return {...person,trials};
  });
  const profiles=new Map();
  async function profileFor(entry){
    if(!profiles.has(entry.key))profiles.set(entry.key,readFile(entry.profile).then(file=>{
      if(file.hash!==entry.profileHash)throw Error('The model file does not match its catalogue SHA-256 digest.');
      return file.value;
    }).catch(error=>{profiles.delete(entry.key);throw error;}));
    return profiles.get(entry.key);
  }
  async function paired(items){
    const result=pairRecords(items,pairs,{maxSeconds:Infinity});
    const entry=entries.get(result.packagedKey);
    if(entry)return {...result,key:entry.id,participant:entry.participant,name:entry.name,profile:await profileFor(entry)};
    return result;
  }
  const files=new Map();
  async function open(entry){
    if(!files.has(entry.key))files.set(entry.key,(async()=>{
      if(entry.generator){
        const generator=testGenerators.get(entry.generator);
        if(typeof generator!=='function')throw Error('Unknown test generator '+entry.generator);
        return {name:entry.name,key:entry.id,participant:entry.participant,raw:generator(),serverReplay:local};
      }
      const items=await Promise.all([entry.raw,...(entry.signal?[entry.signal]:[])].map(readFile));
      if(items.length===1)return {name:entry.name,key:entry.id,participant:entry.participant,raw:items[0].value,serverReplay:local};
      const result=await paired(items);
      if(entry.profile&&result.packagedKey!==entry.key)throw Error('The waveform and DE do not match the registered archive digests.');
      return {...result,name:entry.name,key:entry.id,participant:entry.participant,serverReplay:local};
    })().catch(error=>{files.delete(entry.key);throw error;}));
    return files.get(entry.key);
  }
  return {participants,local,open,paired};
}

// Two reproducible carriers cross slowly changing frequency bands; no human recording.
function testSignal(){
  const sampleRate=250,length=30*sampleRate,phases=[0,1.2];
  const channels=['A','B'].map((name,k)=>({name,values:Array.from({length},(_,i)=>{
    const t=i/sampleRate,frequency=10+5*Math.sin(t*.37+k*1.8)+k*6;
    phases[k]+=2*Math.PI*frequency/sampleRate;
    return (4+1.9*Math.cos(.63*t+k))*Math.sin(phases[k])+2.4*Math.sin(2*Math.PI*(3+k)*t+.3);
  })}));
  return {sampleRate,startTime:0,unit:'µV',channels};
}

function pulseTrain(){
  const sampleRate=125;
  const period=[24,11,36,16],width=[4,2,7,3],height=[140,230,90,180];
  const values=Array.from({length:24*sampleRate},(_,i)=>{
    const section=Math.floor(i/750),phase=(i%750)%period[section];
    return 400+Math.floor(height[section]*Math.max(0,width[section]-Math.abs(phase-width[section]))/width[section]);
  });
  return {sampleRate,startTime:0,unit:'counts',channels:[{name:'Pulse',values}]};
}
