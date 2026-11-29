// Explicit close on EOF/error prevents EventSource retrying a completed trace.
export function openReplay({id,participant,from=0,hold=false,onPacket,onReady,onFailure}){
  const url=new URL('/api/replay',location.href);
  url.searchParams.set('id',id);
  if(participant)url.searchParams.set('participant',participant);
  url.searchParams.set('from',String(from));url.searchParams.set('hold',hold?'1':'0');
  const source=new EventSource(url);
  let closed=false;
  function close(){closed=true;source.close();}
  function fail(error){if(!closed){close();onFailure(error);}}
  source.onmessage=event=>{
    if(closed)return;
    try{const p=JSON.parse(event.data);onPacket(p);if(p.type==='end')close();}
    catch(error){fail(error);}
  };
  source.addEventListener('ready',()=>{if(!closed){if(hold)close();onReady?.();}});
  source.addEventListener('fault',event=>fail(Error(event.data||'The recording stream failed.')));
  source.onerror=()=>fail(Error('The connection to the Mac replay service closed. Connect the recording again.'));
  return close;
}
