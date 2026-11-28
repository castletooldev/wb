import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { cardBytes, cardOf, editQuick, useApp } from "@/lib/store";
import { SCENE_UPLOAD_LIMIT } from "@/lib/api";
import { PillButton } from "@/components/widgets";
import { EditableCodeBlock } from "@/components/ui/editable-code-block";

type Path = (string | number)[];
type Entry = { path:Path; png:string };
const format=(n:number)=>(n/1048576).toFixed(2)+" MB";
function entriesOf(root:any):Entry[]{
  const out:Entry[]=[], stack:[any,Path][]=[[root,[]]];
  while(stack.length&&out.length<1000){
    const [node,path]=stack.pop()!;
    if(!node||typeof node!=="object")continue;
    for(const [key,value] of Object.entries(node)){
      if(key==="fillPng"&&typeof value==="string"&&value.length>64)out.push({path:[...path,key],png:value});
      else if(value&&typeof value==="object")stack.push([value,[...path,Array.isArray(node)?Number(key):key]]);
    }
  }
  return out;
}
function decode(s:string):Uint8Array { const data=atob(s),out=new Uint8Array(data.length);for(let i=0;i<data.length;i++)out[i]=data.charCodeAt(i);return out; }
function canvasOf(bytes:Uint8Array){return new Blob([bytes as BlobPart],{type:"image/png"})}
async function decodedPixels(raw:Uint8Array){
  const bmp=await createImageBitmap(canvasOf(raw));
  try {
    const w=bmp.width,h=bmp.height;
    if(w*h>2_000_000||!w||!h)throw new Error("PNG exceeds safe comparison size");
    const cv=document.createElement("canvas");cv.width=w;cv.height=h;
    const ctx=cv.getContext("2d",{willReadFrequently:true})!;
    ctx.drawImage(bmp,0,0);
    return {w,h,data:ctx.getImageData(0,0,w,h).data,cv};
  } finally{bmp.close()}
}
async function checkedCandidate(orig:string, output:Uint8Array):Promise<string | null>{
  if(output.byteLength<32)return null;
  const original=decode(orig);
  if(output.length>=original.length)return null;
  const [a,b]=await Promise.all([decodedPixels(original),decodedPixels(output)]);
  if(a.w!==b.w||a.h!==b.h||a.data.length!==b.data.length)return null;
  for(let i=0;i<a.data.length;i++)if(a.data[i]!==b.data[i])return null;
  let string="";
  for(let i=0;i<output.length;i+=0x8000)string+=String.fromCharCode(...output.subarray(i,i+0x8000));
  return btoa(string);
}
async function repackPng(raw:Uint8Array):Promise<Uint8Array|null>{
  if(typeof CompressionStream==="undefined"||typeof DecompressionStream==="undefined")return null;
  if(raw.length<33||[137,80,78,71,13,10,26,10].some((v,i)=>raw[i]!==v))return null;
  const view=new DataView(raw.buffer,raw.byteOffset,raw.byteLength);
  type Chunk={tag:string;bytes:Uint8Array;data:Uint8Array};
  const chunks:Chunk[]=[];
  let pos=8,started=false,finished=false,total=0;
  while(pos+12<=raw.length){
    const len=view.getUint32(pos,false);
    if(len>raw.length-pos-12)return null;
    const tag=String.fromCharCode(...raw.subarray(pos+4,pos+8));
    const bytes=raw.subarray(pos,pos+12+len);
    const data=raw.subarray(pos+8,pos+8+len);
    if(tag==="IDAT"){if(finished)return null;started=true;total+=len;}
    else if(started)finished=true;
    chunks.push({tag,bytes,data});
    pos+=12+len;
    if(tag==="IEND")break;
  }
  if(!total||!chunks.some(c=>c.tag==="IEND"))return null;
  const packed=new Uint8Array(total);
  let offset=0;
  for(const c of chunks)if(c.tag==="IDAT"){packed.set(c.data,offset);offset+=c.data.length;}
  try{
    const inflate=await new Response(new Blob([packed as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer();
    const deflate=await new Response(new Blob([inflate]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer();
    const compressed=new Uint8Array(deflate);
    if(compressed.length>=packed.length)return null;
    const crcTable=new Uint32Array(256);
    for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;crcTable[n]=c>>>0;}
    const tag=Uint8Array.from([73,68,65,84]);
    let crc=0xffffffff;
    for(const byte of tag)crc=crcTable[(crc^byte)&255]^(crc>>>8);
    for(const byte of compressed)crc=crcTable[(crc^byte)&255]^(crc>>>8);
    const idat=new Uint8Array(compressed.length+12);
    const dv=new DataView(idat.buffer);
    dv.setUint32(0,compressed.length,false);
    idat.set(tag,4);idat.set(compressed,8);
    dv.setUint32(idat.length-4,(crc^0xffffffff)>>>0,false);
    const out:Uint8Array[]=[raw.subarray(0,8)];
    let wrote=false;
    for(const c of chunks){
      if(c.tag==="IDAT"){if(!wrote){out.push(idat);wrote=true;}}
      else out.push(c.bytes);
    }
    const result=new Uint8Array(out.reduce((n,c)=>n+c.length,0));
    let i=0;for(const c of out){result.set(c,i);i+=c.length;}
    return result.length<raw.length?result:null;
  }catch{return null}
}
async function browserCandidate(raw:Uint8Array):Promise<Uint8Array>{
  const a=await decodedPixels(raw);
  const blob=await new Promise<Blob>((resolve,reject)=>a.cv.toBlob(v=>v?resolve(v):reject(new Error("PNG encoding failed")),"image/png"));
  const canvas=new Uint8Array(await blob.arrayBuffer());
  const repacked=await repackPng(raw);
  if(repacked&&repacked.length<canvas.length)return repacked;
  return canvas;
}
const DEFAULT_PY=`# Python/WASM: opt-in, lossless PNG IDAT recompression.
# Change optimize(png) if you know PNG's binary format.
import zlib, struct

def optimize(png: bytes) -> bytes:
    if not png.startswith(b"\\x89PNG\\r\\n\\x1a\\n"):
        return png
    chunks=[]; pos=8
    while pos+12 <= len(png):
        length=struct.unpack_from(">I",png,pos)[0]
        end=pos+12+length
        if end>len(png): return png
        chunks.append((png[pos+4:pos+8],png[pos+8:pos+8+length],png[pos:end]))
        pos=end
        if chunks[-1][0]==b"IEND": break
    packed=b"".join(data for tag,data,_ in chunks if tag==b"IDAT")
    if not packed: return png
    try: replacement=zlib.compress(zlib.decompress(packed),9)
    except Exception: return png
    if len(replacement)>=len(packed): return png
    out=bytearray(png[:8]); written=False
    for tag,data,original in chunks:
        if tag==b"IDAT":
            if written: continue
            out+=struct.pack(">I",len(replacement))+tag+replacement
            out+=struct.pack(">I",zlib.crc32(tag+replacement)&0xffffffff)
            written=True
        else: out+=original
    return bytes(out)
`;

export function PythonPngOptimizer({deckId,cardId}:{deckId:string;cardId:string}){
  const [rev,setRev]=useState(0),[busy,setBusy]=useState(false),[stage,setStage]=useState(""),[done,setDone]=useState(0);
  const [result,setResult]=useState(""),[python,setPython]=useState(false),[script,setScript]=useState(DEFAULT_PY);
  const worker=useRef<Worker|null>(null),stopped=useRef(false),pythonReady=useRef(false);
  useEffect(()=>()=>{stopped.current=true;worker.current?.terminate()},[]);
  useApp();  
  const raw=cardOf(deckId,cardId), size=cardBytes(deckId,cardId);
  const items=useMemo(()=>entriesOf(raw?.scene),[raw?.scene,rev]);
  const originals=items.reduce((n,v)=>n+Math.floor(v.png.length*.75),0);
  const runPython=(png:string):Promise<Uint8Array>=>new Promise((resolve,reject)=>{
    let w=worker.current;
    if(!w){
      try {
        w=new Worker(new URL("./pythonPng.worker.ts",import.meta.url),{type:"module"});
        worker.current=w;
        pythonReady.current=false;
      } catch(e:any) {
        const err=new Error("Python worker couldn't start: "+String(e?.message||e));
        (err as any).recoverable=true;
        reject(err);
        return;
      }
    }
    const current=w;
    const id=Math.floor(Math.random()*0x7fffffff);
    let finished=false;
    const finish=()=>{
      if(finished)return false;
      finished=true;
      window.clearTimeout(timeout);
      current.removeEventListener("message",message);
      current.removeEventListener("error",error);
      current.removeEventListener("messageerror",messageError);
      return true;
    };
    const fail=(reason:string,recoverable:boolean)=>{
      if(!finish())return;
      current.terminate();
      if(worker.current===current)worker.current=null;
      pythonReady.current=false;
      const err=new Error(reason);
      (err as any).recoverable=recoverable;
      reject(err);
    };
    const message=(ev:MessageEvent)=>{
      if(ev.data?.id!==id)return;
      if(ev.data?.progress){
        setStage(String(ev.data.progress));
        return;
      }
      if(ev.data?.error){
        fail(String(ev.data.error),ev.data.phase==="load");
        return;
      }
      if(!finish())return;
      pythonReady.current=true;
      try{resolve(decode(ev.data.output))}
      catch(e:any){
        const err=new Error("Python returned invalid base64: "+String(e?.message||e));
        (err as any).recoverable=false;
        reject(err);
      }
    };
    const error=(ev:ErrorEvent)=>{
      ev.preventDefault();
      fail("Python/WASM worker couldn't load (check network/CDN): "+(ev.message&&ev.message!=="Error"?ev.message:"browser blocked or failed to load its module"),true);
    };
    const messageError=()=>fail("Python/WASM worker couldn't exchange data with the browser.",true);
    const timeout=window.setTimeout(()=>{
      fail("Python/WASM did not respond. The browser may have run out of memory.",true);
    },pythonReady.current?60000:180000);
    current.addEventListener("message",message);
    current.addEventListener("error",error);
    current.addEventListener("messageerror",messageError);
    try {current.postMessage({id,png,script})}
    catch(e:any){fail("Failed to send PNG to Python: "+String(e?.message||e),true)}
  });
  const optimize=async()=>{
    if(busy)return;
    setBusy(true);setResult("");setDone(0);
    let saved=0,changed=0,skipped=0;
    let pythonFallback="";
    const replacements:{path:Path;old:string;next:string}[]=[];
    try{
      for(let i=0;i<items.length;i++){
        if(stopped.current)break;
        const it=items[i];
        setStage(`${python?"Python/WASM":"Browser"}: checking PNG ${i+1}/${items.length}`);
        if(it.png.length>5_200_000){skipped++;setDone(i+1);continue}
        try{
          let candidate: Uint8Array;
          if(python&&!pythonFallback){
            try{candidate=await runPython(it.png)}
            catch(e:any){
              if(!e?.recoverable)throw e;
              pythonFallback=String(e?.message||e);
              setStage("Python unavailable. Using built-in lossless PNG encoder...");
              candidate=await browserCandidate(decode(it.png));
            }
          }else candidate=await browserCandidate(decode(it.png));
          const next=await checkedCandidate(it.png,candidate);
          if(next){saved+=Math.floor((it.png.length-next.length)*.75);changed++;replacements.push({path:it.path,old:it.png,next})}
          else skipped++;
        }catch(e:any){
          skipped++;
          if(python&&!pythonFallback)throw e;
        }
        setDone(i+1);
        await new Promise(r=>setTimeout(r,0));
      }
      if(replacements.length){
        setStage("Applying verified smaller PNGs…");
        const ok=await editQuick(deckId,cardId,rc=>{
          for(const {path,old,next} of replacements){
            let value:any=rc.scene;
            for(const segment of path.slice(0,-1))value=value?.[segment];
            const last=path[path.length-1];
            if(value&&value[last]===old)value[last]=next;
          }
        });
        if(!ok)throw new Error("Could not save the optimized PNGs locally.");
      }
      const summary=changed?`Saved approximately ${format(saved)} across ${changed} pixel-verified PNGs. ${skipped} unchanged or skipped.`:
        `No smaller pixel-identical PNGs found (${skipped} checked/skipped). Nothing was changed.`;
      setResult(pythonFallback?`Python/WASM couldn't start: ${pythonFallback}. Used built-in PNG optimization instead. ${summary}`:summary);
      setRev(n=>n+1);
    }catch(e:any){setResult(`Optimization stopped: ${String(e?.message||e)}. No invalid PNGs were applied.`)}
    finally{worker.current?.terminate();worker.current=null;pythonReady.current=false;setBusy(false);setStage("")}
  };
  return <div className="flex w-full max-w-[500px] flex-col gap-4 pb-6 text-sm">
    <div className="flex justify-between gap-3 text-zinc-300"><span>Card size</span><b className="text-white">{format(size)}</b></div>
    <div className="h-2 overflow-hidden rounded-full bg-zinc-800"><div className="h-full rounded-full bg-white" style={{width:`${Math.min(100,size/SCENE_UPLOAD_LIMIT*100)}%`}}/></div>
    <p className="text-xs text-zinc-400">{(size/SCENE_UPLOAD_LIMIT*100).toFixed(1)}% of Castle's 50 MB card upload limit.</p>
    <div className="flex justify-between gap-3 text-zinc-300"><span>Drawing PNGs</span><span>{items.length} · approximately {format(originals)}</span></div>
    <p className="text-xs text-zinc-400">Only Drawing2 image bytes can be recompressed here. Animation timing, dimensions, raw pixels, sounds and Castle's JSON format stay unchanged. Saving to Castle is still manual.</p>
    <label className="flex items-center gap-2 rounded-xl border border-zinc-700 px-3 py-2.5"><input type="checkbox" checked={python} disabled={busy} onChange={e=>setPython(e.target.checked)}/><span>Advanced: Python/WASM PNG compressor</span></label>
    {python&&<>
      <p className="text-xs text-zinc-400">Runs in a separate worker using Pyodide. It downloads Python WASM on first use. Only PNG bytes go to the worker. The output is accepted only if smaller and pixel-identical.</p>
      <EditableCodeBlock value={script} onChange={setScript} disabled={busy} onReset={()=>setScript(DEFAULT_PY)} title="compressor.py"/>
    </>}
    {busy&&<div role="status" aria-live="polite" className="space-y-2"><span className="text-xs text-zinc-300">{stage}</span><div className="h-1.5 overflow-hidden rounded-full bg-zinc-800"><div className="h-full bg-white transition-[width] duration-100" style={{width:`${items.length?100*done/items.length:0}%`}}/></div></div>}
    {result&&<p className="rounded-xl border border-zinc-700 p-2.5 text-xs text-zinc-300">{result}</p>}
    <PillButton label={busy?"Optimizing…":"Optimize losslessly"} filled disabled={busy||!items.length} onClick={()=>void optimize()}/>
  </div>;
}
export function openSizeOptimizer(deckId:string,cardId:string){
  if(document.getElementById("ctw-size-page"))return;
  const mount=document.createElement("div");mount.id="ctw-size-page";document.body.appendChild(mount);
  const root=createRoot(mount);
  const close=()=>queueMicrotask(()=>{root.unmount();mount.remove()});
  root.render(<div className="fixed inset-0 z-[600] overflow-y-auto bg-black text-white" style={{paddingTop:"env(safe-area-inset-top)",paddingBottom:"env(safe-area-inset-bottom)"}}>
    <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-zinc-800 bg-black px-4 py-3">
      <button type="button" onClick={close} aria-label="Back to card" className="rounded-full p-2 text-xl hover:bg-zinc-900">←</button>
      <h1 className="text-xl font-semibold">Project size & compression</h1>
    </header>
    <main className="mx-auto flex w-full max-w-[600px] flex-col gap-4 p-5">
      <Optimizer deckId={deckId} cardId={cardId}/>
    </main>
  </div>);
}
