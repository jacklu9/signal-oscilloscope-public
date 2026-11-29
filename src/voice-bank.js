export const voiceNames=['Felt strings & reed','Public vowel A','Glass','Ground bass','Public vowel B'];
export async function loadSamples(){
  const samples=await Promise.all(['voice-a','voice-b'].map(async name=>{
    const url=new URL('../assets/voices/'+name+'.wav',import.meta.url);
    const response=await fetch(url);
    if(!response.ok)throw Error('Unable to load the public voice sample: '+name);
    const view=new DataView(await response.arrayBuffer());
    if(view.byteLength<44||view.getUint32(0)!==0x52494646||view.getUint32(8)!==0x57415645||
       view.getUint16(20,true)!==1||view.getUint16(22,true)!==1||view.getUint32(24,true)!==24000||
       view.getUint16(34,true)!==16||view.getUint32(36)!==0x64617461)throw Error('Unsupported voice sample format.');
    const size=view.getUint32(40,true);
    if(size%2||size+44!==view.byteLength)throw Error('The voice sample is incomplete.');
    const pcm=new Float32Array(size/2);
    for(let i=0;i<pcm.length;i++)pcm[i]=view.getInt16(44+i*2,true)/32768;
    return {pcm,rate:24000};
  }));
  return {a:samples[0],b:samples[1]};
}
