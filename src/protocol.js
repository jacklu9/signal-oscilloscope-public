// sensor.v1. The cursor advances only after the receiver accepts the whole packet.
const count=x=>Number.isSafeInteger(x)&&x>=0;
export const helloPacket=(config,streamId)=>({v:1,type:'hello',streamId,
  sampleRate:config.sampleRate,unit:config.unit,channels:[...config.channels]});
export const samplesPacket=(streamId,seq,firstSample,channels,de)=>({
  v:1,type:'samples',streamId,seq,firstSample,channels,...(de==null?{}:{de})});
export const endPacket=(streamId,seq,nextSample)=>({v:1,type:'end',streamId,seq,nextSample});

export function createReceiver({hello,samples,end}){
  let id=null,channels=0,rate=0,seq=0,next=0,ended=false;
  return function receive(packet){
    if(!packet||packet.v!==1||typeof packet.streamId!=='string'||!packet.streamId.trim()||packet.streamId.length>128)
      throw Error('Expected a sensor.v1 packet with a stream ID.');
    if(ended)throw Error('This stream has ended. Start a new connection.');
    if(packet.type==='hello'){
      if(id!==null)throw Error('A connection accepts one handshake.');
      const {sampleRate,unit,channels:names}=packet;
      if(!Number.isFinite(sampleRate)||sampleRate<1||sampleRate>50000||typeof unit!=='string'||!unit.trim()||
        !Array.isArray(names)||!names.length||names.length>64||!names.every(n=>typeof n==='string'&&n.trim())||
        new Set(names.map(n=>n.trim().toLowerCase())).size!==names.length)throw Error('Specify the sample rate, unit and unique channel names in the handshake.');
      hello({sampleRate,unit,channels:names.slice()},packet);
      id=packet.streamId;channels=names.length;rate=sampleRate;
      return;
    }
    if(id===null||packet.streamId!==id)throw Error('Packet belongs to a different stream.');
    if(!count(packet.seq)||packet.seq!==seq)throw Error('Unexpected packet sequence. Expected seq='+seq+', received '+packet.seq+'。');
    if(packet.type==='end'){
      if(!count(packet.nextSample)||packet.nextSample!==next)throw Error('The end position differs from the received sample count.');
      end?.(packet);ended=true;return;
    }
    if(packet.type!=='samples'||!count(packet.firstSample)||packet.firstSample!==next)
      throw Error('Discontinuous samples. Expected firstSample='+next+'。');
    const rows=packet.channels,n=rows?.[0]?.length;
    if(!Array.isArray(rows)||rows.length!==channels||!count(n)||n===0||
       !rows.every(row=>(Array.isArray(row)||ArrayBuffer.isView(row))&&row.length===n&&row.every(Number.isFinite)))
      throw Error('Each channel must contain the same number of finite samples.');
    if(packet.de!=null&&(!Array.isArray(packet.de)||packet.de.length!==5||!packet.de.every(Number.isFinite)))throw Error('DE must contain five finite values.');
    if(!Number.isSafeInteger(next+n))throw Error('The sample index exceeds the supported range.');
    if(packet.de!=null){
      const window=Math.floor((next+n-1)/rate+1e-10);
      if(next+n!==Math.ceil((window+1)*rate-1e-9))throw Error('Send DE with the packet that completes its one-second window.');
    }
    samples({channels:rows,...(packet.de==null?{}:{de:packet.de})},packet);
    seq++;next+=n;
  };
}
