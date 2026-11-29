import {lookup,decodeGroups} from './dictionary.js';
import calibration from './calibration.js';

const KEEP=20, HOP=50, TAU=2*Math.PI;
const edges=[1,4,8,14,30,47];
const clamp=(x,lo=0,hi=1)=>Math.max(lo,Math.min(hi,x));
const median=a=>{const s=a.slice().sort((x,y)=>x-y),i=Math.floor(s.length/2);return s.length%2?s[i]:(s[i-1]+s[i])/2;};
const baselineDE=edges.slice(1).map((_,i)=>median(calibration.referenceDE.map(row=>row[i])));
const refVariance=median(calibration.referenceDE.map(row=>row.reduce((s,de)=>s+Math.exp(2*de)/(TAU*Math.E),0)));
const dist=(a,b)=>Math.hypot(...a.flatMap((row,g)=>row.map((x,i)=>x-b[g][i])));
// Fixed travel scale inherited from the original installation.
const referenceTravel=16.903265414269686;
const archiveTravelScale=16;
const mix=(a,b,p)=>a+(b-a)*p;
const arrayLike=a=>Array.isArray(a)||(ArrayBuffer.isView(a)&&!(a instanceof DataView));
const emptyTraces=()=>({oz:Array(32).fill(0),cz:Array(32).fill(0)});

// The caller has paired both original files by SHA-256. Bind the stream to
// those actual samples as well, so passing another record with similar DE fails.
function bindRecording(profile,source,fs,unitFactor,names){
  const rawNames=profile.rawNames,n=profile.referenceDE?.length;
  if(n!==30||profile.referenceWeights?.length!==n||!Number.isInteger(profile.rawHash)||
    fs!==1000||unitFactor!==1||source?.sampleRate!==fs||source.startTime!==0||
    !['µv','μv','uv'].includes(String(source.unit).trim().toLowerCase())||
    !Array.isArray(rawNames)||rawNames.length!==2||names.length!==2||source.channels?.length!==2||
    !names.every((v,i)=>v===rawNames[i]&&v===source.channels[i]?.name&&
      arrayLike(source.channels[i]?.values)&&source.channels[i].values.length===n*fs))
    throw Error('The archived representation requires the verified waveform, sample rate, time origin and units for both electrodes.');
  const story=profile.story;
  if(!Number.isFinite(story?.condition)||Math.abs(story.condition)>1||
    !Number.isFinite(story.raw)||typeof story.label!=='string')throw Error('The archive is missing its verified story condition.');
  const samples=source.channels.map(c=>Float64Array.from(c.values));
  const view=new DataView(new ArrayBuffer(8));
  let hash=2166136261;
  for(const row of samples)for(const x of row){
    if(!Number.isFinite(x))throw Error('The archived waveform contains a non-finite sample.');
    view.setFloat64(0,x,true);
    for(let i=0;i<8;i++)hash=Math.imul(hash^view.getUint8(i),16777619)>>>0;
  }
  if(hash!==profile.rawHash)throw Error('The waveform fingerprint differs from the archived trial.');
  return {samples,axisInfo:{kind:'story-condition',label:story.label+' story projection · artistic condition',
    value:story.condition,storyProjection:story.raw}};
}

// Mirrored storage supplies one contiguous read-only view at any wrap point.
function ring(capacity) {
  const data=new Float64Array(2*capacity);
  return {
    write(i,x){const j=i%capacity;data[j]=data[j+capacity]=x;},
    get(i){return data[i%capacity];},
    view(start,end){const j=start%capacity;return data.subarray(j,j+end-start);}
  };
}

// One-sided Hann periodogram integrated by bin width. Zero padding changes bin
// spacing, not the duration or the underlying one-second frequency resolution.
function bandPowers(row,fs,knownUnit,mask) {
  const n=row.length;
  let size=1;while(size<n)size*=2;
  const re=new Float64Array(size),im=new Float64Array(size);
  let scale=0;for(const x of row)scale=Math.max(scale,Math.abs(x));
  scale=scale||1;
  let mean=0;for(const x of row)mean+=x/scale/n;
  let taperPower=0;
  for(let i=0;i<n;i++) {
    const hann=.5-.5*Math.cos(TAU*i/n);
    re[i]=(row[i]/scale-mean)*hann;taperPower+=hann*hann;
  }
  // In-place radix-2 Cooley–Tukey FFT; only the positive spectrum is used.
  for(let i=1,j=0;i<size;i++){
    let bit=size>>1;while(j&bit){j^=bit;bit>>=1;}j^=bit;
    if(i<j){const x=re[i];re[i]=re[j];re[j]=x;}
  }
  for(let span=2;span<=size;span*=2){
    const half=span/2,baseCos=Math.cos(TAU/span),baseSin=-Math.sin(TAU/span);
    for(let begin=0;begin<size;begin+=span){
      let c=1,s=0;
      for(let j=begin;j<begin+half;j++){
        const k=j+half, r=c*re[k]-s*im[k],v=s*re[k]+c*im[k];
        re[k]=re[j]-r;im[k]=im[j]-v;re[j]+=r;im[j]+=v;
        const next=c*baseCos-s*baseSin;s=s*baseCos+c*baseSin;c=next;
      }
    }
  }
  const power=Array(5).fill(0);
  for(let k=1;k<=size/2;k++){
    const hz=k*fs/size;if(hz>47)break;
    const b=edges.findIndex((lo,i)=>i<5&&hz>=lo&&(hz<edges[i+1]||(i===4&&hz<=47)));
    if(b>=0&&mask[b])power[b]+=(re[k]**2+im[k]**2)*(k===size/2?1:2)/(size*taperPower);
  }
  const total=power.reduce((s,v)=>s+v,0);
  return power.map(v=>{
    const logVar=knownUnit ? Math.log(v)+2*(Math.log(scale)+Math.log(knownUnit)) : Math.log(total?v/total*refVariance:0);
    return .5*(Math.log(TAU*Math.E)+Math.max(Math.log(1e-12),logVar));
  });
}

export function createStream({sampleRate:fs,unit='',channels:names,verifiedRaw}={},profile=null) {
  if(!Number.isFinite(fs)||fs<1||fs>50000)throw Error('The sample rate must be between 1 and 50,000 Hz.');
  if(!Array.isArray(names)||!names.length||names.length>64||!names.every(n=>typeof n==='string'&&n.trim()))throw Error('Provide 1 to 64 nonempty channel names.');
  if(typeof unit!=='string')throw Error('Specify the unit as text, such as µV or a.u.');
  names=names.map(n=>n.trim());const keys=names.map(s=>s.toLowerCase());
  if(new Set(keys).size!==keys.length)throw Error('Channel names must be unique.');
  const factors=new Map([['uv',1],['mv',1000],['v',1e6],['nv',1e-3]]);
  const uv=factors.get(unit.trim().toLowerCase().replace(/[μµ]/g,'u'))||0;
  const archive=profile==null?null:bindRecording(profile,verifiedRaw,fs,uv,names);
  const axisInfo=archive?.axisInfo||{kind:'unassigned',label:'No story projection · neutral setting',value:0,storyProjection:null};
  const cap=Math.ceil(fs*KEEP), raw=names.map(()=>ring(cap));
  let oz=keys.indexOf('oz'),cz=keys.indexOf('cz');
  if(oz<0)oz=keys.findIndex((_,i)=>i!==cz);
  if(cz<0)cz=keys.findIndex((_,i)=>i!==oz);
  // A lone channel, including a lone Cz, follows prepareTraces' name resolution.
  const traceIds=[oz,cz],base=names.map(()=>0),prefix=traceIds.map(()=>ring(Math.ceil(19*fs)+3));
  const cumulative=[0,0];prefix.forEach(r=>r.write(0,0));
  const traceScale=uv?[12/uv,2.4/uv]:[1,1], historyMagnitude=[[],[]];
  const scaleHistory=[{end:0,scale:traceScale.slice()}];
  function landmarks(k,end){
    if(traceIds[k]<0||!end)return Array(32).fill(0);
    const s=prefix[k],out=[];
    for(let j=0;j<32;j++){
      const a=Math.floor(end-(32-j)*.03*fs),b=Math.floor(end-(31-j)*.03*fs);
      const lo=Math.max(0,a),hi=Math.max(0,b);
      out.push(a===b?(lo>0?s.get(lo)-s.get(lo-1):0):(s.get(hi)-s.get(lo))/(b-a));
    }
    const mean=out.reduce((v,x)=>v+x/32,0);
    return out.map(x=>x-mean);
  }
  let scaleTick=0;
  function updateRelativeScale(end){
    if(uv||end/fs+1e-9<scaleTick/6)return;
    const change=scaleTick%6===0||scaleTick<=6;
    for(let k=0;k<2;k++){
      const hist=historyMagnitude[k];hist.push(landmarks(k,end).map(Math.abs));if(hist.length>120)hist.shift();
      if(change){const all=hist.flat().sort((a,b)=>a-b);traceScale[k]=all[Math.floor(.9*all.length)]||1;}
    }
    if(change)scaleHistory.push({end,scale:traceScale.slice()});
    while(scaleHistory.length>1&&scaleHistory[1].end<end-19*fs)scaleHistory.shift();
    scaleTick=Math.floor(end/fs*6)+1;
  }
  const signedTrace=end=>{
    if(!end)return emptyTraces();
    let i=scaleHistory.length-1;while(i>0&&scaleHistory[i].end>end)i--;
    const scale=scaleHistory[i].scale;
    const [oz,cz]=traceIds.map((_,k)=>landmarks(k,end).map(v=>Math.tanh(v/scale[k])));
    return {oz,cz};
  };
  const wsize=Math.max(1,Math.round(.1*fs)),lag=Math.max(1,Math.round(.001*fs)),ntex=Math.min(2,names.length);
  const energy=new Float64Array(wsize), moments=Array.from({length:ntex},()=>({sum:0,sum2:0,buf:new Float64Array(wsize)}));
  const tex=ring(KEEP*HOP+HOP+2);let sumPower=0,smoothed=0,nextTick=0;
  function textureSample(i) {
    const j=i%wsize,limit=1e100;let pow=0,varsum=0;
    for(let k=0;k<ntex;k++){
      const value=raw[k].get(i), prev=i>=lag?raw[k].get(i-lag):value;
      const dx=clamp(value-prev,-limit,limit);pow+=dx*dx/ntex;
      if(!uv){const m=moments[k],v=clamp(value-base[k],-limit,limit),old=m.buf[j];m.buf[j]=v;m.sum+=v-old;m.sum2+=v*v-old*old;
        const n=Math.min(wsize,i+1);varsum+=Math.max(0,m.sum2/n-(m.sum/n)**2)/ntex;}
    }
    sumPower+=pow-energy[j];energy[j]=pow;
    const rms=Math.sqrt(Math.max(0,sumPower)/Math.max(1,Math.min(wsize,i-lag+1)));
    let target;
    if(uv){const physical=rms*uv*fs/(lag*1000);target=clamp((physical-calibration.rawScale[0])/(calibration.rawScale[1]-calibration.rawScale[0]));}
    else target=varsum>0?clamp(rms/Math.sqrt(2*varsum)):0;
    // Every tick in [sample i, sample i+1) can use the current sample and its past.
    while(nextTick/HOP<(i+1)/fs-1e-12){smoothed+=.33*(target-smoothed);tex.write(nextTick++,smoothed);}
  }

  const zero={stamp:0,windowIndex:null,de:archive?Array(5).fill(0):baselineDE.slice(),deSource:'waiting',bandsAvailable:Array(5).fill(false),
    coefficients:Array(32).fill(0),groups:Array.from({length:3},()=>[1/3,1/3,1/3]),distance:0,progress:0};
  const completed=[zero];let totalDistance=0, windows=0,count=0,windowStart=0,pending=null,cached=null;
  const bandsAvailable=edges.slice(1).map(upper=>fs/2>=upper);
  function finishWindow(response){
    let values,kind,mask;
    if(pending){values=pending;kind=archive?'computed':'provided';mask=Array(5).fill(true);}
    else if(!bandsAvailable.includes(true)){values=baselineDE.slice();kind='unavailable';mask=bandsAvailable;}
    else{
      const perChannel=raw.map(r=>bandPowers(r.view(windowStart,count),fs,uv,bandsAvailable));
      values=baselineDE.map((v,b)=>bandsAvailable[b]?median(perChannel.map(row=>row[b])):v);
      kind=uv?'estimated':'relative';mask=bandsAvailable;
    }
    const w=archive?response:kind==='unavailable'?zero.coefficients:lookup(values,calibration);
    const g=kind==='unavailable'?zero.groups:decodeGroups(w,archive?profile:calibration);
    if(windows)totalDistance+=dist(g,completed.at(-1).groups);
    const progress=totalDistance/(totalDistance+(archive?archiveTravelScale:referenceTravel));
    completed.push({stamp:count/fs,windowIndex:windows,de:values,deSource:kind,bandsAvailable:mask.slice(),coefficients:w,groups:g,distance:totalDistance,progress});
    if(completed.length>KEEP+4)completed.shift();
    windows++;windowStart=count;pending=null;
  }
  function push({channels:block,de}={}){
    if(!Array.isArray(block)||block.length!==names.length||!block.every(arrayLike))throw Error('The sample block has a different channel count from the handshake.');
    const n=block[0].length;
    if(block.some(ch=>ch.length!==n))throw Error('All channels in a block must contain the same number of samples.');
    // Validate before changing the cursor, even if an invalid value is in the last channel.
    for(const ch of block)for(const v of ch)if(!Number.isFinite(v))throw Error('Sample values must be finite.');
    if(de!=null&&(!n||!arrayLike(de)||de.length!==5||!Array.from(de).every(Number.isFinite)))throw Error('A DE packet requires five finite band values and at least one raw sample.');
    if(!n)return;
    const providedWindow=Math.floor((count+n-1)/fs+1e-10),provided=de==null?null:Array.from(de);
    let responses;
    if(archive){
      if(count+n>archive.samples[0].length)throw Error('Incoming samples extend beyond the archived recording.');
      for(let k=0;k<block.length;k++)for(let j=0;j<n;j++)
        if(block[k][j]!==archive.samples[k][count+j])throw Error('Incoming samples differ from the waveform at this position in the archive.');
      if(provided&&!provided.every((v,b)=>v===profile.referenceDE[providedWindow]?.[b]))
        throw Error('The supplied DE differs from the archived window at this position.');
      // Admit only the windows actually closed by this block. A completed row
      // must have its own supplied DE. A later DE cannot authenticate an earlier window.
      const stop=Math.floor((count+n)/fs);
      for(let i=windows;i<stop;i++)if(!(i===windows&&pending)&&!(i===providedWindow&&provided))
        throw Error('Send the archived five-band DE with the samples that complete each second.');
      responses=new Map();
      for(let i=windows;i<stop;i++){
        const w=profile.referenceWeights[i];
        if(!arrayLike(w)||w.length!==32||!Array.from(w).every(Number.isFinite))throw Error('The archived coefficients for this window are invalid.');
        responses.set(i,Array.from(w));
      }
    }
    for(let j=0;j<n;j++){
      for(let k=0;k<raw.length;k++){const value=block[k][j];if(count===0)base[k]=value;raw[k].write(count,value);}
      for(let k=0;k<2;k++){const id=traceIds[k];if(id>=0){cumulative[k]+=clamp(block[id][j]-base[id],-1e100,1e100);prefix[k].write(count+1,cumulative[k]);}}
      textureSample(count);count++;updateRelativeScale(count);
      if(provided&&windows===providedWindow)pending=provided;
      if(count>=Math.ceil((windows+1)*fs-1e-9))finishWindow(responses?.get(windows));
    }
    cached=null;
  }
  function snapshot(){
    if(cached)return cached;
    const time=count/fs,first=Math.max(0,count-cap),earliest=first/fs;
    const state=completed.slice(), lastTick=nextTick-1;
    // Numeric display/control values stay stable after further pushes. Raw views below are live.
    const firstTick=Math.max(0,lastTick-KEEP*HOP-1),texture=lastTick>=0?tex.view(firstTick,lastTick+1).slice():[];
    const readFrame=t=>{
      if(!Number.isFinite(t))throw Error('Specify a finite read time in seconds.');
      t=clamp(t,earliest,time);let k=state.length-1;while(k>0&&state[k].stamp>t+1e-9)k--;
      const row=state[k],prev=state[Math.max(0,k-1)],x=clamp((t-row.stamp)/.35),p=x*x*(3-2*x);
      const groups=row.groups.map((g,h)=>g.map((v,j)=>mix(prev.groups[h][j],v,p)));
      // t is the exclusive end of the received prefix. A tick stamped t
      // belongs to the next sample block, even when history is read later.
      const tick=Math.min(lastTick,Math.ceil(t*HOP-1e-9)-1);
      const start=Math.max(firstTick,tick-HOP+1);
      let motionSum=0;
      for(let i=start;i<=tick;i++)motionSum+=texture[i-firstTick];
      const motionMean=tick<start?0:motionSum/(tick-start+1);
      const progress=mix(prev.progress,row.progress,p),axis=axisInfo.value;
      const representationSource=row.windowIndex===null?'waiting':archive?'frozen':row.deSource==='unavailable'?'unavailable':'proxy';
      return {t,de:row.de.slice(),deSource:row.deSource,representationSource,windowIndex:row.windowIndex,
        bandsAvailable:row.bandsAvailable.slice(),groups,weights:groups[0],windowGroups:row.groups.map(g=>g.slice()),
        coefficients:archive?row.coefficients.slice():row.coefficients.map((v,j)=>mix(prev.coefficients[j],v,p)),progress,
        distance:mix(prev.distance,row.distance,p),axis,openness:.5+axis*(.64*progress-.32),motionMean,rawTexture:texture[tick-firstTick]||0};
    };
    const rawView={startTime:earliest,sampleRate:fs,unit,channels:raw.map((r,k)=>({name:names[k],values:r.view(first,count)}))};
    const sampleStop=count;
    const tracesAt=t=>{
      if(!Number.isFinite(t))throw Error('Specify a finite contour time in seconds.');
      if(sampleStop!==count)throw Error('New samples have arrived. Read the historical contour from the current snapshot.');
      const q=clamp(t,Math.max(0,time-17),time);
      return signedTrace(Math.min(count,Math.max(0,Math.ceil(q*fs-1e-8))));
    };
    const traces=signedTrace(count),frame=readFrame(time);
    frame.traces=traces;
    cached={time,raw:rawView,frame,traces,tracesAt,readFrame,deSource:frame.deSource,bandsAvailable:frame.bandsAvailable,
      axisInfo:{...axisInfo}};
    return cached;
  }
  return {push,snapshot};
}
