(async () => {
 "use strict";
 const base=new URL("./",document.currentScript.src);
 if(window!==top)return;
 const caption=document.getElementById("caption"),meter=document.getElementById("gauge"),again=document.getElementById("again");
 const info=(value,retry=false)=>{
    document.body.classList.add("still");
    caption.textContent=value;meter.hidden=true;again.hidden=!retry;
    again.onclick=()=>location.reload();
 };
 const initialHash=location.hash, keyText=initialHash.slice(1).trim().replace(/^k=/,"").split(/[?&]/)[0];
 if(!/^[\w-]{43}$/.test(keyText)){
    info("这份礼物要用完整链接才能打开。\n请点开收到的原链接，记得保留 # 后面的那一段。");return
 }
 if(!globalThis.crypto?.subtle||!globalThis.TextDecoder){
    info("请复制完整链接，用 Safari 或 Chrome 打开。");return
 }
 const raw=Uint8Array.from(atob(keyText.replaceAll("-","+").replaceAll("_","/")+"="),s=>s.charCodeAt(0));
 let phase="解锁";

 const ascii=new TextEncoder(),utf8=new TextDecoder();
 const hex=buf=>Array.from(new Uint8Array(buf),x=>x.toString(16).padStart(2,"0")).join("");
 const digest=async data=>hex(await crypto.subtle.digest("SHA-256",data));
 const delay=ms=>new Promise(f=>setTimeout(f,ms));
 // Only content addresses travel to the server. The unexportable key stays in this tab and its local media worker.
 const media=async()=>{
    if(!("serviceWorker" in navigator))return null;
    const sw=navigator.serviceWorker;
    try{
      await sw.register(new URL("screen.js?v=2",base),{scope:base.pathname,updateViaCache:"none"});
      await sw.ready;
      if(!sw.controller)await new Promise(resolve=>sw.addEventListener("controllerchange",resolve,{once:true}));
      return sw
    }catch{return null}
 };
 const activate=media();
 try{
  const input=new Uint8Array([...ascii.encode("album-entry-v1|"),...raw]);
  const address=await digest(input);
  const key=await crypto.subtle.importKey("raw",raw,"AES-GCM",false,["decrypt"]);
  input.fill(0);raw.fill(0);meter.value=14;
  const storage=base.href.slice(0,-1);
  const proof=Uint8Array.from(atob("8ww1UVGNJoq/hkGv3pcLHCJoXaUhoK/iWX5ZcHBQM+S2Gb8ERw=="),s=>s.charCodeAt(0));
  try{
   const answer=await crypto.subtle.decrypt({name:"AES-GCM",iv:proof.slice(0,12),additionalData:ascii.encode("reader-canary-v2")},key,proof.slice(12));
   if(utf8.decode(answer)!=="viewer-v2")throw Error();
  }catch{throw Error("no-entry")}
  phase="读取目录";
  async function request(ref,entry=false,signal){
   for(let i=0;i<3;i++){
    let timer,signalAbort;
    const ac=new AbortController();
    try{
     if(signal?.aborted)throw new DOMException("Canceled","AbortError");
     signalAbort=()=>ac.abort();
     signal?.addEventListener("abort",signalAbort,{once:true});
     timer=setTimeout(()=>ac.abort(),24000);
     const res=await fetch(storage+"/p/"+ref,{credentials:"omit",mode:"same-origin",signal:ac.signal,cache:entry?"no-store":i?"reload":"default",redirect:"error",referrerPolicy:"no-referrer"});
     if(res.status===404&&entry)throw Error("network");
     if(!res.ok)throw Error("request");
     const data=await res.arrayBuffer();
     if(!entry&&await digest(data)!==ref)throw Error("broken");
     return await crypto.subtle.decrypt({
        name:"AES-GCM",iv:data.slice(0,12),additionalData:ascii.encode(entry?"entry-v1":"part-v1")
     },key,data.slice(12))
    }catch(e){
     if(signal?.aborted||e.message==="no-entry"||i===2)throw e;
     await delay([280,920][i])
    }finally{if(signalAbort)signal?.removeEventListener("abort",signalAbort);clearTimeout(timer)}
   }
  }
  const index=JSON.parse(utf8.decode(await request(address,true))),files=index.files;
  if(index.version!==1||!files||!files["start.html"])throw Error("no-entry");
  meter.value=26;phase="加载封面";
  const names=Object.keys(files),records=Object.values(files);
  const numbers=new Map(names.map((name,n)=>[name,n]));
  const session=hex(crypto.getRandomValues(new Uint8Array(16)));
  const prefix=new URL("watch/"+session+"/",base).href;
  const send=worker=>{
   if(!worker)return;
   worker.postMessage({op:"open",id:session,key,storage,parts:records.map(r=>/^(image|video|audio)\//.test(r[0])&&!r[4]?r:null)})
  };
  const streaming=async()=>{
   const sw=await activate;
   if(!sw)return false;
   const onMessage=e=>{if(e.data?.op==="reopen"&&e.data.id===session)send(e.source)};
   sw.addEventListener("message",onMessage);
   sw.addEventListener("controllerchange",()=>send(sw.controller));
   window.addEventListener("pagehide",e=>{if(!e.persisted)sw.controller?.postMessage({op:"close",id:session})});
   window.addEventListener("pageshow",e=>{if(e.persisted)send(sw.controller)});
   send(sw.controller);
   const check=await fetch(prefix+"ok",{cache:"no-store",referrerPolicy:"no-referrer"});
   return check.ok&&check.headers.get("x-virtual")==="ready";
  };
  const checking=streaming().catch(()=>false);
  let live=false;
  function record(n){if(!numbers.has(n))throw Error('Missing item');return files[n]}
  async function load(name,signal,progress){
   const [type,total,block,ids,packed]=record(name);
   let count=0,cursor=0;
   const parts=new Array(ids.length);
   const job=async()=>{
    for(;;){
     const i=cursor++;
     if(i>=ids.length)return;
     const data=await request(ids[i],false,signal);
     if(data.byteLength!==Math.min(total-i*block,block))throw Error('Length');
     parts[i]=data;count+=data.byteLength;
     if(progress)progress(count/total)
    }
   };
   await Promise.all(Array.from({length:Math.min(4,ids.length)},job));
   let b=new Blob(parts,{type});
   if(packed){
    try{b=await new Response(b.stream().pipeThrough(new DecompressionStream("gzip"))).blob()}
    catch{b=new Blob([window.gunzipForReader(new Uint8Array(await new Response(b).arrayBuffer()))],{type})}
   }
   return b
  }
  const vault={
   load,has:n=>numbers.has(n),size:n=>record(n)[1],get streaming(){return live},
   media:n=>{
    const type=record(n)[0];
    if(live&&/^(image|audio|video)\//.test(type))return prefix+numbers.get(n);
    return ""
   },
   async text(name,signal,progress){return (await load(name,signal,progress)).text()},
   async bytes(name,signal,progress){return new Uint8Array(await (await load(name,signal,progress)).arrayBuffer())}
  };
  const html=await vault.text("start.html",null,k=>{meter.value=Math.round(27+66*k)});phase="显示封面";
  live=await Promise.race([checking,delay(2500).then(()=>false)]);
  const card=new DOMParser().parseFromString(html,"text/html");
  const run=[...card.body.querySelectorAll('script:not([type]),script[type="text/javascript"]')];
  for(let el of run)el.remove();
  if(!run.length||!card.getElementById("mainpage"))throw Error("broken");
  window.glow=vault;
  document.title=card.title;
  document.head.querySelectorAll("style").forEach(el=>el.remove());
  for(let style of card.head.querySelectorAll("style"))document.head.append(style);
  document.body.replaceWith(card.body);
  for(let el of run){
    const s=document.createElement("script");s.textContent=el.textContent;document.body.append(s)
  }
  if(location.hash!==initialHash)location.reload();
  addEventListener("hashchange",()=>location.reload());
 }catch(e){
   info(e.message==="no-entry"?"这份礼物没有打开。请从消息里重新复制完整链接，保留 # 后面的那一段。":phase+"时遇到了问题。请切换网络再试，或用系统浏览器打开完整链接。",true)
 }
})();
