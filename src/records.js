// Pairing and sample-window arithmetic, adapted from the original SignalCore.
const BANDS = ['delta','theta','alpha','beta','gamma'];
const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value);
const idNames = {
  recordId:['recordId','record_id'], participantId:['participantId','participant_id','subjectId','subject_id','subject'],
  trialId:['trialId','trial_id','trial'], segmentId:['segmentId','segment_id'], videoIndex:['videoIndex','video_index']
};
const identityKeys = Object.keys(idNames);

function identifiers(object) {
  const ids = {};
  for (const key of identityKeys) {
    for (const source of [object,object.meta,object.metadata].filter(Boolean)) {
      for (const field of idNames[key]) {
        const value=source[field];if (value == null) continue;
        if (!['string','number'].includes(typeof value) || !String(value).trim()) throw Error('Record identifiers must be nonempty text or numbers.');
        const clean=String(value).trim();
        if(ids[key]!==undefined && ids[key]!==clean)throw Error('Conflicting values for '+key+' in one file.');
        ids[key]=clean;
      }
    }
  }
  return ids;
}
function checkIdentities(raw,signal,wrapper) {
  const a = identifiers(raw), b = identifiers(signal), c = identifiers(wrapper || {});
  for (const key of identityKeys) {
    const values = [a[key], b[key], c[key]].filter(x => x !== undefined);
    if (new Set(values).size > 1) throw Error('The two files have different '+key+' identifiers.');
  }
  return {hasCommonId:!!((a.recordId && b.recordId) || (a.participantId && b.participantId && a.trialId && b.trialId)),ids:{...c,...a,...b}};
}
function validateData(signal,raw,maxSeconds) {
  const names = Array.isArray(signal.featureNames) ? signal.featureNames.map(x => String(x).trim().toLowerCase()) : null;
  if (!Array.isArray(names) || names.length !== 5 || !BANDS.every(x => names.includes(x))) throw Error('DE requires five named bands: delta, theta, alpha, beta and gamma.');
  if (!Array.isArray(signal.frames) || !signal.frames.length) throw Error('At least one complete one-second DE window is required.');
  if (signal.frames.length > maxSeconds) throw Error('Local playback accepts 1 to '+maxSeconds+' one-second DE windows.');
  const origin = signal.frames[0]?.t;
  if (!isFiniteNumber(origin) || origin < 0) throw Error('Check the start time of the first DE window.');
  const order = BANDS.map(name => names.indexOf(name));
  const frames = signal.frames.map((frame,i) => {
    if (!isFiniteNumber(frame?.t) || Math.abs(frame.t-origin-i) > 1e-6 || !Array.isArray(frame.values) || frame.values.length !== 5 || !frame.values.every(isFiniteNumber)) throw Error('DE rows must be spaced one second apart and contain five finite values.');
    return {t:i,values: order.map(j => frame.values[j])};
  });
  if (!Number.isInteger(raw.sampleRate) || raw.sampleRate < 1 || raw.sampleRate > 50000 || !isFiniteNumber(raw.startTime) || !Array.isArray(raw.channels) || !raw.channels.length || raw.channels.length > 64) throw Error('Check the sample rate, start time and channels of the raw waveform.');
  if ([raw.duration,signal.duration].some(d=>d!=null && (!isFiniteNumber(d)||Math.abs(d-frames.length)>1e-6))) throw Error('The declared duration differs from the number of DE windows.');
  const expected = frames.length*raw.sampleRate;
  if (Math.abs(raw.startTime-origin)*raw.sampleRate > 0.001 || raw.channels.some(c => !Array.isArray(c?.values) || c.values.length !== expected)) throw Error('The raw signal and DE must start together and cover the same complete windows.');
  const channels = raw.channels.map(c => {
    if (!c.values.every(isFiniteNumber) || typeof c.name !== 'string' || !c.name.trim()) throw Error('Each raw channel must have a name and finite samples.');
    return {name:c.name.slice(0,48),values:c.values};
  });
  return {signal:{...signal,featureNames:BANDS,frames,duration:frames.length},raw:{...raw,startTime:0,channels,unit:typeof raw.unit==='string'?raw.unit.slice(0,24):''},origin,duration:frames.length};
}
function parseCSV(text) {
  const lines=text.trim().split(/\r?\n/).filter(row=>row.trim());
  const split=row=>row.split(',').map(cell=>cell.trim().replace(/^"(.*)"$/,'$1'));
  const header=split(lines.shift() || '');
  if(!/^(t|time|timestamp|seconds|time_s|t_sec|时间|秒)$/i.test(header[0]))throw Error('CSV columns must begin with the window start time followed by the five named DE bands.');
  return {featureNames:header.slice(1),frames:lines.map(line=>{const cols=split(line).map(s=>s===''?NaN:Number(s));return {t:cols.shift(),values:cols};})};
}
export async function readJSONBlob(blob) {
  if (blob.size > 25*1024*1024) throw Error('Each imported file must be 25 MiB or smaller.');
  const bytes = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256',bytes);
  const hash = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2,'0')).join('');
  let value;
  const text=new TextDecoder().decode(bytes).replace(/^\uFEFF/,'');
  if (/\.csv$/i.test(blob.name || '')) value=parseCSV(text);
  else {try {value=JSON.parse(text);} catch {throw Error('Invalid JSON. Select a complete recording file.');}}
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Use a JSON object containing a waveform or DE windows.');
  return {value,hash,name:blob.name};
}
export function pairRecords(items,additionalPairs=[],{maxSeconds=Infinity}={}) {
  let raw,signal,wrapper;
  if (items.length === 1) {
    wrapper = items[0].value;
    raw = wrapper.raw;
    signal = wrapper.signal || wrapper;
  } else if (items.length === 2) {
    raw = items.find(item => Array.isArray(item.value?.channels))?.value;
    signal = items.find(item => Array.isArray(item.value?.frames))?.value;
    if (raw === signal) throw Error('Choose separate waveform and one-second DE files.');
  }
  if (!raw || !signal?.frames) throw Error('Select a waveform and its DE, or select one bundled recording.');
  const {hasCommonId,ids} = checkIdentities(raw,signal,wrapper);
  const catalog=additionalPairs;
  const rawHash=items.find(x=>x.value===raw)?.hash,signalHash=items.find(x=>x.value===signal)?.hash;
  const rawSource=catalog.find(x=>x.rawHash===rawHash),signalSource=catalog.find(x=>x.signalHashes.includes(signalHash));
  if(rawSource&&signalSource&&rawSource.key!==signalSource.key)throw Error('The waveform and DE belong to different FACED trials.');
  const source=rawSource||signalSource;
  if(source&&((ids.participantId&&ids.participantId!==source.participant)||
      (ids.trialId&&Number(ids.trialId)!==source.video)||(ids.videoIndex&&Number(ids.videoIndex)!==source.video)))
    throw Error('The record identifiers differ from the verified FACED trial.');
  const verified=rawSource&&signalSource?rawSource:null;
  const data=validateData(signal,raw,maxSeconds);
  const name=verified?.name||String(ids.recordId||[ids.participantId,ids.trialId].filter(Boolean).join(' / ')||'Imported recording').slice(0,100);
  return {...data,name,known:verified?.key==='inspiration',packagedKey:verified?.key||null,
    needsDeclaration:!wrapper&&!verified&&!hasCommonId,provenance:verified?'Waveform and DE fingerprints verified':hasCommonId?'Matching record identifiers':wrapper?'Bundled recording':'Pair confirmed by importer'};
}
export function rawWindow(raw,t,span) {
  return {i0:Math.max(0,Math.ceil((t-span-raw.startTime)*raw.sampleRate-1e-7)),i1:Math.min(raw.channels[0].values.length-1,Math.floor((t-raw.startTime)*raw.sampleRate+1e-7))};
}
