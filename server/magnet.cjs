"use strict";
const fs=require("node:fs"), path=require("node:path"), crypto=require("node:crypto");
const {pipeline}=require("node:stream/promises");
const {Transform}=require("node:stream");
const {createGzip}=require("node:zlib");
const MAX=1024**4;
// Keep only the identity. Never forward a feed's web seeds, peers or tracker URLs.
function btih(link){
  if(!/^magnet:\?/i.test(link))return;
  const xt=new URLSearchParams(link.slice(8)).getAll("xt").find(x=>/^urn:btih:([a-f0-9]{40}|[a-z2-7]{32})$/i.test(x));
  if(!xt)return;
  const value=xt.slice(9).toUpperCase();
  if(value.length===40)return value.toLowerCase();
  let acc=0,bits=0,out=[];
  for(const char of value){
    acc=(acc<<5)|"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(char);
    bits+=5;
    if(bits>=8){bits-=8;out.push((acc>>>bits)&255);}
  }
  return Buffer.from(out).toString("hex");
}
function checkFiles(files,total){
  if(!Array.isArray(files)||!files.length||files.length>10000||!Number.isSafeInteger(total)||total<=0||total>MAX)throw Error("Invalid torrent size");
  let sum=0;
  const names=new Set();
  for(const {name,size} of files){
    if(typeof name!=="string"||name.length>1024||name.split("/").some(part=>!part||/[. ]$/.test(part)||/[\\:\x00-\x1f<>|?*"]/.test(part)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part))||
      names.has(name.toLowerCase())||!Number.isSafeInteger(size)||size<0)throw Error("Invalid torrent file");
    names.add(name.toLowerCase());sum+=size;
  }
  if(sum!==total)throw Error("Torrent size mismatch");
}
// POSIX pax records preserve long UTF-8 paths and sizes beyond the ustar limit.
function header(name,size,type){
  const h=Buffer.alloc(512);
  const oct=(n,w)=>n.toString(8).padStart(w-1,"0")+"\0";
  h.write(name);h.write(oct(420,8)+oct(0,8)+oct(0,8)+oct(size,12)+oct(0,12)+"        "+type,100);
  h.write("ustar\x0000",257);
  h.write(oct(h.reduce((a,b)=>a+b,0),7)+" ",148);
  return h;
}
function pax(key,value){
  const body=" "+key+"="+value+"\n";
  let n=Buffer.byteLength(body)+1;
  while(n!==Buffer.byteLength(n+body))n=Buffer.byteLength(n+body);
  return n+body;
}
const pad=n=>Buffer.alloc((512-n%512)%512);
async function pack(dir,files,temp,source,signal){
  // Normalize both sides with the same native resolver (Windows 8.3 aliases).
  const canonicalDir=await fs.promises.realpath(dir);
  const hash=crypto.createHash("sha256");
  let bytes=0;
  async function* contents(){
    for(const [i,{name,size}] of files.entries()){
      signal.throwIfAborted();
      const file=path.join(canonicalDir,name);
      if(path.relative(file,await fs.promises.realpath(file))!=="")throw Error("Unsafe path");
      const st=await fs.promises.lstat(file);
      if(!st.isFile()||st.nlink!==1||st.size!==size)throw Error("Unexpected file");
      const meta=Buffer.from(pax("path",name)+pax("size",size));
      yield header("PaxHeader/"+i,meta.length,"x");yield meta;yield pad(meta.length);
      yield header("file-"+i,size<8*1024**3?size:0,"0");
      let read=0;
      const digest=source.sha256&&crypto.createHash("sha256");
      for await(const chunk of fs.createReadStream(file,{flags:fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0),signal})){
        read+=chunk.length;if(read>size)throw Error("File size changed");
        digest?.update(chunk);yield chunk;
      }
      if(read!==size||digest&&digest.digest("hex")!==source.sha256)throw Error("File integrity mismatch");
      yield pad(size);
    }
    yield Buffer.alloc(1024);
  }
  await pipeline(contents(),createGzip({level:1}),new Transform({transform(chunk,_,cb){
    bytes+=chunk.length;
    if(bytes>MAX)return cb(Error("Package size exceeded"));
    hash.update(chunk);cb(null,chunk);
  }}),fs.createWriteStream(temp,{flags:"wx",mode:0o640}),{signal});
  return hash.digest("hex");
}
module.exports={btih,checkFiles,pack};
