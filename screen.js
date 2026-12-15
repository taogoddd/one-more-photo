"use strict";
// Only serve ephemeral, unguessable in-tab media URLs. Never persist keys or decrypted media.
const active=new Map(),pending=new Map(),recent=new Map(),running=new Map();
const reply=(status,headers)=>new Response(null,{status,headers:{"Cache-Control":"no-store",...headers}});
const tell=ms=>new Promise(r=>setTimeout(r,ms));
self.addEventListener("install",e=>e.waitUntil(self.skipWaiting()));
self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));
self.addEventListener("message",e=>{
 const d=e.data;
 if(!e.source?.url?.startsWith(self.registration.scope))return;
 if(!e.source?.id||!d||!/^[a-f0-9]{32}$/.test(d.id))return;
 if(d.op==="close"){
   const a=active.get(d.id);if(a&&a.tab===e.source.id){active.delete(d.id);recent.clear()}
 }else if(d.op==="open"&&d.parts&&d.key&&d.storage?.startsWith("https://")){
   active.set(d.id,{tab:e.source.id,key:d.key,parts:d.parts,storage:d.storage});
   pending.get(d.id)?.();
 }
});
async function obtain(id){
 let entry=active.get(id);
 if(!entry){
  let wake;
  const notified=new Promise(resolve=>{wake=resolve});
  if(!pending.has(id)){
   pending.set(id,wake);
   for(const c of await clients.matchAll({type:"window",includeUncontrolled:true}))c.postMessage({op:"reopen",id});
   await Promise.race([notified,tell(2600)]);
   pending.delete(id)
  }else for(let p=0;p<48&&!active.has(id);p++)await tell(55);
  entry=active.get(id)
 }
 if(!entry)return null;
 if(!await clients.get(entry.tab)){active.delete(id);recent.clear();return null}
 return entry
}
const expected=new TextEncoder().encode("part-v1");
function part(ref,key,storage){
 if(recent.has(ref))return recent.get(ref);
 if(running.has(ref))return running.get(ref);
 const getter=(async()=>{
  for(let attempt=0;attempt<3;attempt++){
   const ctl=new AbortController(),timeout=setTimeout(()=>ctl.abort(),40000);
   try{
    const res=await fetch(storage+"/p/"+ref,{credentials:"omit",mode:"cors",signal:ctl.signal,referrerPolicy:"no-referrer",redirect:"error",cache:attempt?"reload":"default"});
    if(!res.ok)throw Error("read");
    const data=await res.arrayBuffer();
    const sha=new Uint8Array(await crypto.subtle.digest("SHA-256",data));
    if(Array.from(sha,x=>x.toString(16).padStart(2,"0")).join("")!==ref)throw Error("bad");
    const view=new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv:data.slice(0,12),additionalData:expected},key,data.slice(12)));
    if(recent.size>=8)recent.delete(recent.keys().next().value);
    recent.set(ref,view);
    return view
   }catch(e){
    if(attempt===2)throw e;
    await tell(attempt===0?260:940)
   }finally{clearTimeout(timeout)}
  }
 })();
 running.set(ref,getter);getter.then(()=>running.delete(ref),()=>running.delete(ref));
 return getter
}
async function serve(ev,match){
 const entry=await obtain(match[1]);
 if(!entry)return reply(404);
 if(match[2]==="ok")return reply(204,{"x-virtual":"ready"});
 const rec=entry.parts[Number(match[2])];
 if(!rec)return reply(404);
 const [type,size,block,parts]=rec;
 const request=ev.request;
 let start=0,end=size-1,partial=false;
 const range=request.headers.get("range");
 const invalid=()=>reply(416,{"Content-Range":"bytes */"+size});
 if(range){
  const m=/^bytes=(\d*)-(\d*)$/i.exec(range.trim());
  if(!m||(!m[1]&&!m[2]))return invalid();
  if(!m[1])start=Math.max(0,size-Number(m[2]));
  else{start=Number(m[1]);if(m[2])end=Math.min(end,Number(m[2]))}
  if(start>end||start>=size)return invalid();
  partial=true
 }
 const headers={"Content-Type":type,"Accept-Ranges":"bytes","Content-Length":String(end-start+1),"Cache-Control":"no-store","Cross-Origin-Resource-Policy":"same-origin","X-Content-Type-Options":"nosniff"};
 if(partial)headers["Content-Range"]="bytes "+start+"-"+end+"/"+size;
 const status=partial?206:200;
 if(request.method==="HEAD")return new Response(null,{headers,status});
 let cursor=start,cancelled=false;
 const stream=new ReadableStream({
  async pull(ctrl){
   if(cancelled)return;
   if(cursor>end){ctrl.close();return}
   const idx=Math.floor(cursor/block),low=cursor-idx*block;
   try{
    const bytes=await part(parts[idx],entry.key,entry.storage);
    if(cancelled)return;
    const high=Math.min(bytes.length,end-idx*block+1);
    if(high<=low)throw Error("block");
    ctrl.enqueue(bytes.slice(low,high));
    cursor+=high-low;
    if(cursor>end)ctrl.close()
   }catch(e){if(!cancelled)ctrl.error(e)}
  },
  cancel(){cancelled=true}
 });
 return new Response(stream,{headers,status});
}
self.addEventListener("fetch",ev=>{
 const u=new URL(ev.request.url);
 if(u.origin!==location.origin||!["GET","HEAD"].includes(ev.request.method))return;
 const match=/^\/watch\/([a-f0-9]{32})\/(ok|\d{1,6})$/.exec(u.pathname.slice(new URL(self.registration.scope).pathname.length-1));
 if(match)ev.respondWith(serve(ev,match).catch(()=>reply(502)))
});
