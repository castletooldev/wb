import { TopBar, BackButton } from "@/components/TopBar";
import { nav, back } from "@/lib/store";
import { useEffect, useMemo, useRef, useState } from "react";
import { DiskUsagePie } from "./DiskUsagePie";
import { PillButton } from "@/components/widgets";
import { editQuick, useApp } from "@/lib/store";
import { SCENE_UPLOAD_LIMIT } from "@/lib/api";
import type { DeckRec } from "@/lib/db";
import {
  PRESETS, type Preset, type Scope, formatMB, scanProject, pngAssets, optimizePng,
  soundUrls, linkIdenticalFrames, reencodeHostedAudio, substituteAudioUrls, setPath
} from "@/lib/wholeProjectOptimize";
import { PythonPngOptimizer } from "./PythonPngOptimizer";

type Totals = { before:number; after:number; images:number; frames:number; sounds:number; hostedBytes:number; failures:string[]; processed:number; };
const pause = () => new Promise<void>(r => setTimeout(r,0));
const noSpace = (n:number) => `${n.toLocaleString("en-US")}`;

function ModeButton({mode,selected,onClick}:{mode:Preset;selected:boolean;onClick:()=>void}){
  const v=PRESETS[mode];
  return <button type="button" disabled={false} onClick={onClick} aria-pressed={selected}
    className={`w-full rounded-xl border p-3 text-left transition-colors ${selected?"border-white bg-zinc-800":"border-zinc-700 bg-black hover:border-zinc-500"}`}>
    <div className="mb-1 text-sm font-semibold text-white">{v.name}</div>
    <div className="text-xs leading-relaxed text-zinc-400">{v.description}</div>
  </button>;
}

function Optimizer({deckId,cardId}:{deckId:string;cardId:string}){
  const app=useApp(), deck=app.local[deckId];
  const [scope,setScope]=useState<Scope>("deck"),[mode,setMode]=useState<Preset>("quality");
  const [sounds,setSounds]=useState(false),[linkFrames,setLinkFrames]=useState(true);
  const [busy,setBusy]=useState(false),[progress,setProgress]=useState(0),[status,setStatus]=useState("");
  const [report,setReport]=useState<Totals|null>(null),[customPythonOpen,setCustomPythonOpen]=useState(false);
  const cancelled=useRef(false),active=useRef(true);
  useEffect(()=>()=>{active.current=false;cancelled.current=true},[]);
  const scan=useMemo(()=>deck?scanProject(deck,scope,cardId):null,[deck,scope,cardId,app.rev]);
  const cards=scope==="card"?[cardId]:Object.keys(deck?.cards||{});

  const optimize=async()=>{
    if(!deck||busy)return;
    cancelled.current=false;setBusy(true);setReport(null);setProgress(0);
    const ids=scope==="card"?[cardId]:Object.keys(deck.cards);
    const originals=ids.map(id=>({id,scene:deck.cards[id]?.scene})).filter(x=>!!x.scene);
    const totalAssets=originals.reduce((n,c)=>n+pngAssets(c.scene).length,0);
    const audioList=sounds?[...new Set(originals.flatMap(c=>soundUrls(c.scene)))]:[];
    const progressMax=Math.max(1,totalAssets+audioList.length+originals.length);
    let progressDone=0;
    const next=(stage:string)=>{
      progressDone++; if(active.current){setProgress(Math.min(100,Math.round(progressDone/progressMax*100)));setStatus(stage);}
    };
    const totals:Totals={before:0,after:0,images:0,frames:0,sounds:0,hostedBytes:0,failures:[],processed:0};
    const audioChanges=new Map<string,string>();
    const cache=new Map<string,Awaited<ReturnType<typeof optimizePng>>>();
    try{
      for(let i=0;i<audioList.length;i++){
        if(cancelled.current)break;
        const url=audioList[i];setStatus(`Sound ${i+1}/${audioList.length}: downloading, processing and uploading`);
        try {
          const changed=await reencodeHostedAudio(url,mode);
          if(changed){audioChanges.set(url,changed.url);totals.sounds++;totals.hostedBytes+=changed.saved;}
        } catch(e:any){totals.failures.push(`Sound ${i+1}: ${String(e?.message||e)} (original kept)`)}
        next(`Checked sound ${i+1}/${audioList.length}`);
      }
      for(let cardIndex=0;cardIndex<originals.length;cardIndex++){
        if(cancelled.current)break;
        const {id,scene}=originals[cardIndex];
        const base=JSON.stringify(scene),copy=structuredClone(scene);
        totals.before+=new Blob([base]).size;
        const pngs=pngAssets(scene);
        for(let i=0;i<pngs.length;i++){
          if(cancelled.current)break;
          const entry=pngs[i];
          if(active.current)setStatus(`Card ${cardIndex+1}/${originals.length}, image ${i+1}/${pngs.length}`);
          try {
            let optimized=cache.get(entry.b64);
            if(optimized===undefined){ optimized=await optimizePng(entry.b64,mode);cache.set(entry.b64,optimized); }
            if(optimized){
              const replacement=entry.prefix+optimized.b64;
              if(setPath(copy,entry.path,replacement,entry.old))totals.images++;
            }
          }catch(e:any){totals.failures.push(`Image ${i+1} in card ${cardIndex+1}: ${String(e?.message||e)}`)}
          next(`Processed image ${i+1}/${pngs.length}`);
          await pause();
        }
        if(!cancelled.current&&linkFrames)totals.frames+=linkIdenticalFrames(copy);
        if(!cancelled.current&&audioChanges.size)substituteAudioUrls(copy,audioChanges);
        const compact=JSON.stringify(copy);
        const sizeBefore=new Blob([base]).size,sizeAfter=new Blob([compact]).size;
        const hasSoundChanges=audioChanges.size&&soundUrls(copy).some(u=>[...audioChanges.values()].includes(u));
        if(!cancelled.current&&(sizeAfter<sizeBefore||hasSoundChanges)&&compact!==base){
          setStatus(`Saving optimized card ${cardIndex+1}/${originals.length} locally`);
          const ok=await editQuick(deckId,id,rc=>{rc.scene=copy});
          if(!ok){totals.failures.push(`Card ${cardIndex+1}: could not save the optimized copy`);totals.after+=sizeBefore;}
          else{totals.after+=sizeAfter;totals.processed++;}
        }else totals.after+=sizeBefore;
        next(`Completed card ${cardIndex+1}/${originals.length}`);
      }
      if(cancelled.current)totals.failures.push("Stopped by user. Cards completed before cancellation remain optimized locally.");
      if(active.current){setReport(totals);setProgress(100);setStatus("");}
    }catch(e:any){totals.failures.push(String(e?.message||e));if(active.current)setReport(totals)}
    finally{if(active.current)setBusy(false)}
  };

  if(!deck||!scan)return <p className="text-sm text-zinc-400">Open a locally available deck to optimize it.</p>;
  const ratio=scan.cardBytes/Math.max(1,SCENE_UPLOAD_LIMIT*scan.cards);
  return <div className="flex w-full max-w-[580px] flex-col gap-5 pb-12 text-sm">
    <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold">Project optimizer</h2><span className="text-zinc-300">{formatMB(scan.cardBytes)}</span></div>
    <DiskUsagePie pngBytes={scan.pngBytes} otherBytes={scan.otherBytes}/>
    <div className="flex overflow-hidden rounded-full bg-zinc-800"><div className="h-2 bg-white" style={{width:`${Math.min(100,ratio*100)}%`}}/></div>
    <div className="flex gap-2">
      <button type="button" disabled={busy} onClick={()=>setScope("card")} aria-pressed={scope==="card"} className={`flex-1 rounded-full border px-3 py-2 ${scope==="card"?"bg-white text-black":"border-zinc-600 text-white"}`}>Current card</button>
      <button type="button" disabled={busy} onClick={()=>setScope("deck")} aria-pressed={scope==="deck"} className={`flex-1 rounded-full border px-3 py-2 ${scope==="deck"?"bg-white text-black":"border-zinc-600 text-white"}`}>Entire deck</button>
    </div>
    <div className="grid grid-cols-2 gap-2 text-xs text-zinc-300">
      <div className="rounded-xl border border-zinc-800 p-3"><div className="text-zinc-500">Cards</div><div className="mt-1 text-base text-white">{noSpace(scan.cards)}</div></div>
      <div className="rounded-xl border border-zinc-800 p-3"><div className="text-zinc-500">Embedded PNG images</div><div className="mt-1 text-base text-white">{noSpace(scan.pngCount)} · {formatMB(scan.pngBytes)}</div></div>
      <div className="rounded-xl border border-zinc-800 p-3"><div className="text-zinc-500">Other scene data</div><div className="mt-1 text-base text-white">{formatMB(scan.otherBytes)}</div></div>
      <div className="rounded-xl border border-zinc-800 p-3"><div className="text-zinc-500">Hosted sounds</div><div className="mt-1 text-base text-white">{noSpace(scan.audioUrls.length)} references</div></div>
    </div>
    <div className="flex flex-col gap-2"><h3 className="font-semibold">Optimization mode</h3>
      {(["quality","balanced","fast"] as const).map(key=><ModeButton key={key} mode={key} selected={mode===key} onClick={()=>!busy&&setMode(key)}/>)}</div>
    <div className="space-y-3">
      <label className="flex items-start gap-3 rounded-xl border border-zinc-800 p-3"><input type="checkbox" disabled={busy} checked={linkFrames} onChange={e=>setLinkFrames(e.target.checked)} className="mt-0.5"/>
        <span><b>Link identical animation frames</b><span className="mt-1 block text-xs text-zinc-400">Lossless. Removes repeated frame image/path data using Castle's existing linked-frame format. Frame count and playback speed stay the same.</span></span></label>
      <label className="flex items-start gap-3 rounded-xl border border-zinc-800 p-3"><input type="checkbox" disabled={busy} checked={sounds} onChange={e=>setSounds(e.target.checked)} className="mt-0.5"/>
        <span><b>Optimize hosted sounds (optional)</b><span className="mt-1 block text-xs text-zinc-400">Re-encodes accessible sound files as smaller Castle-compatible MP3s, uploads them, then updates blueprint URLs. Requires Castle sign-in and internet. Sound quality may change. These files aren't part of the 50 MB card scene limit.</span></span></label>
    </div>
    <p className="text-xs leading-relaxed text-zinc-400">Works across embedded PNGs anywhere in the chosen cards, not just Drawing2. Keeps video timing, image dimensions, Lua scripts, actor positions and Castle JSON fields. Higher compression modes may subtly change image colors. All changes are local and undoable until you manually save to Castle.</p>
    {busy&&<div className="space-y-2" role="status" aria-live="polite"><p className="text-xs text-zinc-300">{status}</p><div className="h-2 overflow-hidden rounded-full bg-zinc-800"><div className="h-full bg-white transition-[width]" style={{width:`${progress}%`}}/></div>
      <button className="rounded-full border border-zinc-600 px-5 py-2 text-white" onClick={()=>{cancelled.current=true;setStatus("Stopping after current file...")}}>Cancel optimization</button></div>}
    {report&&<div className="space-y-2 rounded-xl border border-zinc-600 p-4" role="status">
      <div className="font-semibold">{report.processed?"Optimization complete":"No safe reduction found"}</div>
      <div>Scene size saved: <b>{formatMB(Math.max(0,report.before-report.after))}</b></div>
      <div className="text-xs text-zinc-300">{report.images} embedded images optimized, {report.frames} repeated frames linked, {report.processed} cards updated.</div>
      {sounds&&<div className="text-xs text-zinc-300">{report.sounds} hosted sound files replaced, {formatMB(report.hostedBytes)} saved in hosted audio.</div>}
      {!!report.failures.length&&<details className="text-xs text-amber-200"><summary>{report.failures.length} skipped or failed items</summary><ul className="mt-2 space-y-1">{report.failures.slice(0,20).map((x,i)=><li key={i}>{x}</li>)}</ul></details>}
      <p className="text-xs text-zinc-400">Saved in your local deck. Use Castletool's normal Save when ready to upload.</p>
    </div>}
    <PillButton label={busy?"Optimizing...":`Optimize ${scope==="deck"?"entire deck":"current card"}`} filled disabled={busy||!cards.length} onClick={()=>void optimize()}/>
    <details open={customPythonOpen} onToggle={e=>setCustomPythonOpen((e.currentTarget as HTMLDetailsElement).open)} className="rounded-xl border border-zinc-800 p-3"><summary className="cursor-pointer font-medium text-zinc-300">Custom Python/WASM compressor</summary>
      <p className="my-3 text-xs text-zinc-400">Write and run your own Python/WASM PNG optimization code. This is an advanced option alongside whole-project optimization. Only verified smaller images are used.</p>
      {customPythonOpen&&<PythonPngOptimizer deckId={deckId} cardId={cardId}/>}</details>
  </div>;
}

export function openSizeOptimizer(deckId:string,cardId:string){
  nav({deckId,cardId,optimizer:true});
}
export function SizeOptimizerPage({deckId,cardId}:{deckId:string;cardId:string}){
  return <div className="flex h-full min-h-0 flex-col overflow-hidden bg-black text-white">
    <TopBar title="Project size & compression" left={<BackButton />} />
    <main className="mx-auto min-h-0 w-full max-w-[600px] flex-1 overflow-y-auto p-5"><Optimizer deckId={deckId} cardId={cardId}/></main>
  </div>;
}
