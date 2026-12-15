// Package already encrypted objects. The reader key never enters this process.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
const local=process.argv.includes('--local');
const spec=JSON.parse(Buffer.from(process.env.TRANSFER_MANIFEST,'base64').toString());
const {origin,entry,checksum,blocks}=spec;
const ok=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
if(!/^https:\/\/[a-z0-9.-]+$/.test(origin)||!ok(entry)||!ok(checksum)||!blocks.every(ok))throw Error('Invalid transfer');
const dest=local?process.env.DEST:'out';
fs.mkdirSync(path.join(dest,'p'),{recursive:true});
for(const file of ['index.html','favicon.svg','reader.js','screen.js','unpack.js'])fs.copyFileSync('viewer/'+file,path.join(dest,file));
const html=fs.readFileSync('viewer/index.html','utf8');
fs.mkdirSync(path.join(dest,'open'),{recursive:true});
fs.writeFileSync(path.join(dest,'open/index.html'),html.replaceAll('="./','="../'));
const tasks=[entry,...blocks];
let count=0;
async function copy(){
 for(;;){
  const key=tasks.shift();if(!key)return;
  for(let attempt=0;;attempt++){
   try{
    let payload;
    if(local)payload=fs.readFileSync(path.join(process.env.SEALED,...(key===entry?['index.bin']:['objects',key])));
    else{
     const response=await fetch(origin+'/p/'+key,{redirect:'error',signal:AbortSignal.timeout(24000)});
     if(!response.ok)throw Error('Transfer failed');
     payload=Buffer.from(await response.arrayBuffer())
    }
    if(createHash('sha256').update(payload).digest('hex')!==(key===entry?checksum:key))throw Error('Digest mismatch');
    fs.writeFileSync(path.join(dest,'p',key),payload);
    if(++count%60===0)console.log('Checked',count);
    break
   }catch{
    if(attempt===4||local)throw Error('Unable to verify a sealed object');
    await new Promise(r=>setTimeout(r,600*2**attempt))
   }
  }
 }
}
await Promise.all(Array.from({length:8},copy));
console.log('Verified all',count,'objects');
