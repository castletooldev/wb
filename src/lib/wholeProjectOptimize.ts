import type { CardRec, DeckRec } from "@/lib/db";
import { Mp3Encoder } from "@breezystack/lamejs";
import * as api from "@/lib/api";
import { rehash } from "@/lib/drawing";

export type Preset = "fast" | "balanced" | "quality";
export type Scope = "card" | "deck";
export type BytePath = (string | number)[];
export type PngAsset = { path: BytePath; old: string; b64: string; prefix: string };
export interface Scan { cardBytes: number; pngBytes: number; pngCount: number; audioUrls: string[]; otherBytes: number; cards: number; };
export interface Change { path: BytePath; old: string; next: string };
export interface Optimized { changes: Change[]; saved: number; attempted: number; linked: number; }; 

export const PRESETS: Record<Preset, { name: string; description: string; palette: number; dither: number; minPsnr: number; audioKbps: number }> = {
  quality: { name: "Best quality", description: "Preserves the most picture detail. Higher-quality color reduction, slower analysis and encoding.", palette: 256, dither: 0.8, minPsnr: 35, audioKbps: 112 },
  balanced: { name: "Balanced", description: "A good compromise: optimized frames and sound with moderate color reduction.", palette: 160, dither: 0.45, minPsnr: 30, audioKbps: 80 },
  fast: { name: "Fast", description: "Fewer colors and less processing. Usually smaller files, with more visible color changes.", palette: 96, dither: 0, minPsnr: 26, audioKbps: 64 },
};

export const formatMB = (n: number) => `${(n/1048576).toFixed(2)} MB`;
const yieldUi = () => new Promise<void>(resolve => setTimeout(resolve, 0));
const PNG_SIGNATURE = "iVBORw0KGgo";
const DATA_URL = /^data:image\/png;base64,/i;
function getB64(raw: string): { b64: string; prefix: string } | null {
  const prefix = raw.match(DATA_URL)?.[0] || "";
  const b64 = prefix ? raw.slice(prefix.length) : raw;
  return b64.startsWith(PNG_SIGNATURE) && b64.length > 80 && /^[A-Za-z0-9+/=]+$/.test(b64) ? {b64, prefix} : null;
}
function traverse(root: any, fn: (value: string, path: BytePath) => void) {
  const seen = new Set<any>();
  const stack: { value: any; path: BytePath; depth: number }[] = [{ value: root, path: [], depth: 0 }];
  while (stack.length) {
    const item = stack.pop()!;
    const node = item.value;
    if (!node || typeof node !== "object" || seen.has(node) || item.depth > 42) continue;
    seen.add(node);
    for (const [key, value] of Object.entries(node)) {
      const path = [...item.path, Array.isArray(node) ? Number(key) : key];
      if (typeof value === "string") fn(value, path);
      else if (value && typeof value === "object") stack.push({ value, path, depth: item.depth + 1 });
    }
  }
}
export function pngAssets(scene: any): PngAsset[] {
  const list: PngAsset[] = [];
  traverse(scene, (old, path) => {
    const match = getB64(old);
    if (match) list.push({ path, old, ...match });
  });
  return list;
}
export function soundUrls(scene: any): string[] {
  const urls = new Set<string>();
  traverse(scene, (value, path) => {
    if (path[path.length-1] === "uploadUrl" && /^https:\/\//i.test(value)) urls.add(value);
  });
  return [...urls];
}
export function scanProject(deck: DeckRec, scope: Scope, cardId: string): Scan {
  const cards = scope === "card" ? [deck.cards[cardId]].filter(Boolean) : Object.values(deck.cards);
  let cardBytes = 0, pngBytes = 0, pngCount = 0;
  const sounds = new Set<string>();
  for (const card of cards) {
    const text = JSON.stringify(card.scene || {});
    cardBytes += new Blob([text]).size;
    const pngs = pngAssets(card.scene);
    for (const p of pngs) { pngCount++; pngBytes += p.b64.length; }
    soundUrls(card.scene).forEach(u => sounds.add(u));
  }
  return { cardBytes, pngCount, pngBytes, audioUrls: [...sounds], otherBytes: Math.max(0, cardBytes-pngBytes), cards: cards.length };
}
export function binaryOf(b64: string): Uint8Array {
  const text = atob(b64); const data = new Uint8Array(text.length);
  for (let i=0;i<text.length;i++) data[i] = text.charCodeAt(i);
  return data;
}
export function b64Of(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i=0;i<bytes.length;i+=0x4000) parts.push(String.fromCharCode(...bytes.subarray(i,i+0x4000)));
  return btoa(parts.join(""));
}
function bytesBlob(arr: Uint8Array, type: string): Blob { return new Blob([arr as BlobPart], { type }); }
function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n,p)=>n+p.byteLength,0));
  let i=0; for(const p of parts) { out.set(p,i); i+=p.length; } return out;
}
const sig = Uint8Array.of(137,80,78,71,13,10,26,10);
const crcTable = (()=>{ const t=new Uint32Array(256); for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;t[n]=c>>>0;}return t;})();
function chunk(type: string, body: Uint8Array): Uint8Array {
  const result=new Uint8Array(12+body.length), dv=new DataView(result.buffer);
  dv.setUint32(0,body.length,false);
  for(let i=0;i<4;i++)result[4+i]=type.charCodeAt(i);
  result.set(body,8); let crc=0xffffffff;
  for(let i=4;i<8+body.length;i++)crc=crcTable[(crc^result[i])&255]^(crc>>>8);
  dv.setUint32(8+body.length,(crc^0xffffffff)>>>0,false);
  return result;
}
export async function compress(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === "undefined") throw new Error("Browser lacks CompressionStream");
  const stream=bytesBlob(bytes,"application/octet-stream").stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export async function losslessPng(input: Uint8Array): Promise<Uint8Array | null> {
  if (input.length<33 || !sig.every((n,i)=>n===input[i]) || typeof DecompressionStream==="undefined") return null;
  const view = new DataView(input.buffer,input.byteOffset,input.byteLength);
  let p=8, open=true, found=false;
  const chunks: {name:string; raw:Uint8Array; data:Uint8Array}[] = [];
  while (p+12<=input.length) {
    const len=view.getUint32(p,false);
    if(len>input.length-p-12) return null;
    const name=String.fromCharCode(...input.subarray(p+4,p+8));
    const raw=input.subarray(p,p+len+12);
    chunks.push({name,raw,data:input.subarray(p+8,p+8+len)});
    p+=len+12;
    if(name==="IDAT") { if(!open)return null; found=true; }
    else if(found)open=false;
    if(name==="IEND")break;
  }
  if(!found || chunks[chunks.length-1]?.name!=="IEND")return null;
  try {
    const joined=concat(chunks.filter(c=>c.name==="IDAT").map(c=>c.data));
    const decoded=await new Response(bytesBlob(joined,"application/octet-stream").stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer();
    const compressed=await compress(new Uint8Array(decoded));
    if(compressed.length>=joined.length-12)return null;
    const out:Uint8Array[]=[sig]; let wrote=false;
    for(const c of chunks) {
      if(c.name==="IDAT") { if(!wrote){out.push(chunk("IDAT",compressed));wrote=true;} }
      else out.push(c.raw);
    }
    const candidate=concat(out);
    return candidate.length<input.length?candidate:null;
  } catch{return null;}
}

type Pixels = { width:number; height:number; data:Uint8ClampedArray };
export async function readPixels(png: Uint8Array): Promise<Pixels> {
  const bmp=await createImageBitmap(bytesBlob(png,"image/png"));
  try {
    if(!bmp.width || !bmp.height || bmp.width*bmp.height>2_000_000) throw new Error("Image exceeds comparison limit");
    const c=document.createElement("canvas"); c.width=bmp.width;c.height=bmp.height;
    const x=c.getContext("2d",{willReadFrequently:true});
    if(!x)throw new Error("Canvas unavailable");
    x.clearRect(0,0,c.width,c.height);x.drawImage(bmp,0,0);
    return {width:c.width,height:c.height,data:x.getImageData(0,0,c.width,c.height).data};
  } finally {bmp.close()}
}
const colorKey=(r:number,g:number,b:number,a:number)=> ((r>>3)<<17)|((g>>3)<<12)|((b>>3)<<7)|(a<12?0:a<245?1:2);
type Color={r:number;g:number;b:number;a:number;n:number};
type Box={ colors:Color[]; weight:number };
function paletteFor(pixels: Pixels, maxColors:number): Color[] {
  const source=pixels.data, direct=new Map<number,Color>();
  const step=Math.max(1,Math.floor((pixels.width*pixels.height)/200000));
  for(let i=0;i<source.length;i+=4*step){
    const alpha=source[i+3], r=alpha<10?0:source[i],g=alpha<10?0:source[i+1],b=alpha<10?0:source[i+2],a=alpha<10?0:alpha;
    const key=colorKey(r,g,b,a), item=direct.get(key);
    if(item){item.r+=r;item.g+=g;item.b+=b;item.a+=a;item.n++;}
    else direct.set(key,{r,g,b,a,n:1});
  }
  const vals=[...direct.values()].map(c=>({r:c.r/c.n,g:c.g/c.n,b:c.b/c.n,a:c.a/c.n,n:c.n}));
  if(vals.length<=maxColors)return vals;
  const boxes:Box[]=[{colors:vals,weight:vals.reduce((s,x)=>s+x.n,0)}];
  while(boxes.length<maxColors){
    let idx=-1,axis:"r"|"g"|"b"|"a"="r",score=0;
    for(let i=0;i<boxes.length;i++){
      const cs=boxes[i].colors;if(cs.length<2)continue;
      for(const k of ["r","g","b","a"] as const){
        let min=255,max=0;for(const c of cs){min=Math.min(min,c[k]);max=Math.max(max,c[k]);}
        const w=k==="a"?1.3:1, s=(max-min)*w*Math.sqrt(boxes[i].weight);
        if(s>score){score=s;idx=i;axis=k;}
      }
    }
    if(idx<0)break;
    const b=boxes.splice(idx,1)[0];
    b.colors.sort((u,v)=>u[axis]-v[axis]);
    let cum=0;const half=b.weight/2;let cut=1;
    for(;cut<b.colors.length-1;cut++){cum+=b.colors[cut-1].n;if(cum>=half)break;}
    const a=b.colors.slice(0,cut),c=b.colors.slice(cut);
    boxes.push({colors:a,weight:a.reduce((s,v)=>s+v.n,0)},{colors:c,weight:c.reduce((s,v)=>s+v.n,0)});
  }
  return boxes.map(b=>{
    const n=Math.max(1,b.weight);
    return {r:Math.round(b.colors.reduce((s,c)=>s+c.r*c.n,0)/n),g:Math.round(b.colors.reduce((s,c)=>s+c.g*c.n,0)/n),b:Math.round(b.colors.reduce((s,c)=>s+c.b*c.n,0)/n),a:Math.round(b.colors.reduce((s,c)=>s+c.a*c.n,0)/n),n};
  });
}
const bound=(n:number)=>Math.max(0,Math.min(255,Math.round(n)));
export async function indexedPng(pixels: Pixels, preset:Preset): Promise<Uint8Array> {
  const {palette:maxColors,dither} = PRESETS[preset], palette=paletteFor(pixels,maxColors);
  if(!palette.length)throw new Error("No palette");
  const {width:w,height:h,data}=pixels, raw=new Uint8Array(h*(w+1)), exactCache=new Map<number,number>();
  let errR=new Float32Array(w+2),errG=new Float32Array(w+2),errB=new Float32Array(w+2),errA=new Float32Array(w+2);
  let nextR=new Float32Array(w+2),nextG=new Float32Array(w+2),nextB=new Float32Array(w+2),nextA=new Float32Array(w+2);
  function nearest(r:number,g:number,b:number,a:number){
    const key=colorKey(r,g,b,a);
    if(!dither && exactCache.has(key))return exactCache.get(key)!;
    let best=0,dist=Number.POSITIVE_INFINITY;
    for(let j=0;j<palette.length;j++){
      const p=palette[j], dr=r-p.r,dg=g-p.g,db=b-p.b,da=a-p.a;
      const score=dr*dr*.30+dg*dg*.59+db*db*.11+da*da*1.2;
      if(score<dist){dist=score;best=j;}
    }
    if(!dither)exactCache.set(key,best);
    return best;
  }
  for(let y=0;y<h;y++){
    const at=y*(w+1);raw[at]=0;
    for(let x=0;x<w;x++){
      const i=4*(y*w+x), k=x+1, baseA=data[i+3];
      const r=bound((baseA<8?0:data[i])+errR[k]*dither),g=bound((baseA<8?0:data[i+1])+errG[k]*dither),b=bound((baseA<8?0:data[i+2])+errB[k]*dither),a=bound((baseA<8?0:baseA)+errA[k]*dither);
      const choice=nearest(r,g,b,a);raw[at+x+1]=choice;
      if(dither){const p=palette[choice];for(const [cur,nxt,delta] of [[errR,nextR,r-p.r],[errG,nextG,g-p.g],[errB,nextB,b-p.b],[errA,nextA,a-p.a]] as [Float32Array,Float32Array,number][]){
        cur[k+1]+=delta*7/16;nxt[k-1]+=delta*3/16;nxt[k]+=delta*5/16;nxt[k+1]+=delta*1/16;
      }}
    }
    let plain=0,sub=0,prev=0;
    for(let x=0;x<w;x++){const v=raw[at+1+x],d=(v-prev)&255;plain+=Math.min(v,256-v);sub+=Math.min(d,256-d);prev=v;}
    if(sub<plain){raw[at]=1;for(let x=w-1;x>=1;x--)raw[at+1+x]=(raw[at+1+x]-raw[at+x])&255;}
    [errR,nextR]=[nextR,errR];[errG,nextG]=[nextG,errG];[errB,nextB]=[nextB,errB];[errA,nextA]=[nextA,errA];
    nextR.fill(0);nextG.fill(0);nextB.fill(0);nextA.fill(0);
    if(y%24===23)await yieldUi();
  }
  const ihdr=new Uint8Array(13),view=new DataView(ihdr.buffer);
  view.setUint32(0,w,false);view.setUint32(4,h,false);ihdr[8]=8;ihdr[9]=3;
  const plte=new Uint8Array(palette.length*3),trans=new Uint8Array(palette.length);
  let endAlpha=0;
  for(let i=0;i<palette.length;i++){
    plte[i*3]=bound(palette[i].r);plte[i*3+1]=bound(palette[i].g);plte[i*3+2]=bound(palette[i].b);
    trans[i]=bound(palette[i].a);if(trans[i]!==255)endAlpha=i+1;
  }
  return concat([sig,chunk("IHDR",ihdr),chunk("PLTE",plte),...(endAlpha?[chunk("tRNS",trans.subarray(0,endAlpha))]:[]),chunk("IDAT",await compress(raw)),chunk("IEND",new Uint8Array())]);
}
function psnr(a:Pixels,b:Pixels){
  if(a.width!==b.width||a.height!==b.height)return -Infinity;
  let total=0,weight=0;
  for(let i=0;i<a.data.length;i+=4){
    const da=a.data[i+3]-b.data[i+3];total+=da*da*2;weight+=2;
    const opacity=(a.data[i+3]+b.data[i+3])/510;
    for(let c=0;c<3;c++){const d=a.data[i+c]-b.data[i+c];total+=d*d*opacity;weight+=opacity;}
  }
  return total===0?Infinity:10*Math.log10(65025/(total/Math.max(1,weight)));
}
export async function optimizePng(b64:string,preset:Preset):Promise<{b64:string;saved:number;score:number}|null>{
  const source=binaryOf(b64);
  let winner=source;let score=Infinity;
  const repack=await losslessPng(source);
  if(repack&&repack.length<winner.length)winner=repack;
  let src:Pixels;
  try {src=await readPixels(source)} catch {return winner.length<source.length?{b64:b64Of(winner),saved:source.length-winner.length,score}:null;}
  try {
    const indexed=await indexedPng(src,preset);
    if(indexed.length<winner.length){
      const read=await readPixels(indexed);
      const p=psnr(src,read);
      if(p>=PRESETS[preset].minPsnr){winner=indexed;score=p;}
    }
  } catch { }
  if(winner===repack){
    const read=await readPixels(winner);
    if(psnr(src,read)!==Infinity) return null;
  }
  if(winner.length>=source.length)return null;
  return {b64:b64Of(winner),saved:source.length-winner.length,score};
}
export function setPath(root:any,path:BytePath,next:string,expected:string):boolean {
  let node=root;
  for(let i=0;i<path.length-1;i++)node=node?.[path[i]];
  if(!node || node[path[path.length-1]]!==expected)return false;
  node[path[path.length-1]]=next;return true;
}
export function linkIdenticalFrames(scene:any):number {
  let links=0;
  const snapshot=scene?.snapshot;
  if(!snapshot?.library)return 0;
  for(const bp of Object.values(snapshot.library) as any[]){
    const drawing=bp?.actorBlueprint?.components?.Drawing2;
    if(!drawing)continue;
    let changed=false;
    for(const layer of drawing?.drawData?.layers || []){
      const frames=layer?.frames;
      if(!Array.isArray(frames))continue;
      for(let i=1;i<frames.length;i++){
        const a=frames[i-1],b=frames[i];
        if(!a||!b||b.isLinked||a.isLinked || !Array.isArray(b.pathDataList))continue;
        if(JSON.stringify({...a,isLinked:false})!==JSON.stringify({...b,isLinked:false}))continue;
        b.isLinked=true;b.pathDataList=[];delete b.fillPng;
        changed=true;links++;
      }
    }
    if(changed)rehash(drawing);
  }
  return links;
}

export async function reencodeHostedAudio(url:string,preset:Preset):Promise<{url:string;saved:number}|null>{
  const original=await api.downloadBlob(url);
  if(original.size>12_000_000)throw new Error("Audio file too large to process on this device");
  const Ctx=(window as any).AudioContext||(window as any).webkitAudioContext;
  if(!Ctx)throw new Error("Web Audio unavailable");
  const context:AudioContext=new Ctx();
  let buffer:AudioBuffer;
  try{buffer=await context.decodeAudioData(await original.arrayBuffer())}finally{await context.close()}
  if(!buffer.duration || buffer.duration>60)throw new Error("Audio duration unavailable or too long");
  const count=Math.ceil(buffer.duration*44100),offline=new OfflineAudioContext(2,count,44100);
  const src=offline.createBufferSource();src.buffer=buffer;src.connect(offline.destination);src.start();
  const rendered=await offline.startRendering(),left=rendered.getChannelData(0),right=rendered.getChannelData(1);
  const mp3=new Mp3Encoder(2,44100,PRESETS[preset].audioKbps),chunks:Uint8Array[]=[];
  for(let p=0;p<left.length;p+=1152){
    const end=Math.min(left.length,p+1152),l=new Int16Array(end-p),r=new Int16Array(end-p);
    for(let i=p;i<end;i++){
      l[i-p]=Math.round(Math.max(-1,Math.min(1,left[i]))*32767);
      r[i-p]=Math.round(Math.max(-1,Math.min(1,right[i]))*32767);
    }
    const part=mp3.encodeBuffer(l,r);
    if(part.length)chunks.push(new Uint8Array(part));
    if(p% (1152*20)===0)await yieldUi();
  }
  const tail=mp3.flush();if(tail.length)chunks.push(new Uint8Array(tail));
  const output=new Blob(chunks as BlobPart[],{type:"audio/mpeg"});
  if(output.size>=original.size*.94)return null;
  const verifier:AudioContext=new Ctx();
  try{
    const decoded=await verifier.decodeAudioData(await output.arrayBuffer());
    if(Math.abs(decoded.duration-buffer.duration)>Math.max(.2,buffer.duration*.012))throw new Error("Audio duration mismatch");
  } finally{await verifier.close()}
  const uploaded=await api.uploadAudio(output,"optimized-sound.mp3");
  return {url:uploaded.url,saved:original.size-output.size};
}
export function substituteAudioUrls(scene:any,changes:Map<string,string>):number {
  let n=0;
  const visited=new Set<any>();const stack=[scene];
  while(stack.length){const node=stack.pop();if(!node||typeof node!=="object"||visited.has(node))continue;visited.add(node);
    for(const [key,val] of Object.entries(node)) {
      if(key==="uploadUrl"&&typeof val==="string"&&changes.has(val)){node[key]=changes.get(val);n++;}
      else if(val&&typeof val==="object")stack.push(val);
    }
  }
  return n;
}
