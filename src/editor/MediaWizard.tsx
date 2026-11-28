import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CI } from "@/components/widgets";
import { pickFiles } from "@/lib/pick";
import { IMAGE_PICK, loadImgSrcs, type ImgSrc } from "@/editor/sources";
import { classifyFile, type Cat } from "@/lib/imaging";
import { Cancelled, Task } from "@/lib/tasks";
import { decodeVideoWasm, probeVideoDurationWasm, type VideoWasmResult } from "@/editor/ffmpegWasm";

export type MediaSelection = { sources: ImgSrc[]; audio?: File; svgFile?: File; svgMode?: "editable" };
interface Props { onComplete(result: MediaSelection | null): void }

const MOVI_OFFICIAL_SCRIPT = "https://moviplayer.com/dist/element.js";
let moviLoad: Promise<void> | null = null;
function loadOfficialMoviPlayer(): Promise<void> {
  if (customElements.get("movi-player")) return Promise.resolve();
  if (!moviLoad) {
    moviLoad = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.type = "module";
      script.src = MOVI_OFFICIAL_SCRIPT;
      script.dataset.castletoolMovi = "official";
      const error = () => {
        script.remove();
        reject(new Error("Could not load the official MoviPlayer web player. Check your internet connection and try again."));
      };
      script.addEventListener("error", error, { once: true });
      script.addEventListener("load", () => {
        Promise.race([
          customElements.whenDefined("movi-player"),
          new Promise<never>((_, fail) => setTimeout(() => fail(new Error("MoviPlayer did not initialize.")), 20000)),
        ]).then(() => resolve(), reject);
      }, { once: true });
      document.head.appendChild(script);
    }).catch((e) => { moviLoad = null; throw e; });
  }
  return moviLoad;
}

type MoviElement = HTMLElement & {
  src: File | string;
  pause?: () => void | Promise<void>;
};

export function VideoPreview({ file }: { file: File }) {
  const holder = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");
  useEffect(() => {
    let cancelled = false;
    let player: MoviElement | null = null;
    setState("loading");
    setMessage("");
    void loadOfficialMoviPlayer().then(() => {
      if (cancelled || !holder.current) return;
      player = document.createElement("movi-player") as MoviElement;
      player.setAttribute("controls", "");
      player.setAttribute("aria-label", "MoviPlayer video preview");
      player.style.cssText = "display:block;width:100%;min-height:180px;aspect-ratio:16 / 9;background:black";
      holder.current.appendChild(player);
      player.src = file;
      setState("ready");
    }).catch((error) => {
      if (!cancelled) {
        setState("error");
        setMessage(String(error?.message || error));
      }
    });
    return () => {
      cancelled = true;
      if (player) {
        try { void player.pause?.(); } catch {   }
        player.remove();
      }
    };
  }, [file]);
  return <div className="overflow-hidden rounded-xl border border-zinc-700 bg-black" style={{ minHeight: 180 }}>
    <div ref={holder} className="w-full" />
    {state === "loading" && <p className="p-3 text-center text-xs text-zinc-300" role="status">Loading official MoviPlayer web preview…</p>}
    {state === "error" && <p className="p-3 text-xs text-red-300" role="alert">{message}</p>}
  </div>;
}

const formatSeconds=(seconds:number)=>String(Math.round(seconds*1000)/1000);
async function readDuration(file: File): Promise<number | null> {
  const video=document.createElement("video");
  const url=URL.createObjectURL(file);
  video.preload="metadata";video.muted=true;video.playsInline=true;
  try {
    const duration=await new Promise<number | null>(resolve=>{
      let settled=false;
      const finish=(value:number|null)=>{
        if(settled)return;settled=true;clearTimeout(timer);resolve(value);
      };
      const timer=setTimeout(()=>finish(null),5000);
      video.onloadedmetadata=()=>finish(Number.isFinite(video.duration)&&video.duration>0?video.duration:null);
      video.onerror=()=>finish(null);
      video.src=url;
      video.load();
    });
    return duration;
  } finally {
    video.removeAttribute("src");video.load();URL.revokeObjectURL(url);
  }
}

export function MediaWizard({ onComplete }: Props) {
  const [files,setFiles]=useState<File[]>([]);
  const [useWasm,setUseWasm]=useState(true);
  const [videoHeight,setVideoHeight]=useState<360|480|720>(360);
  const [videoFps,setVideoFps]=useState<8|12|15|24|30>(12);
  const [clipStart,setClipStart]=useState("0");
  const [clipLength,setClipLength]=useState("");
  const [fullDuration,setFullDuration]=useState<number | null>(null);
  const lengthEditedRef=useRef(false);
  const durationJob=useRef(0);
  const [includeSound,setIncludeSound]=useState(true);
  const [cat,setCat]=useState<Cat | null>(null);
  const [ctwNightlySvgMode,setCtwNightlySvgMode]=useState<"image"|"editable">("image");
  const [scale,setScale]=useState(1);
  const [every,setEvery]=useState(1);
  const [busy,setBusy]=useState(false);
  const [stage,setStage]=useState("");
  const [progress,setProgress]=useState<number | null>(null);
  const [error,setError]=useState("");
  const task=useRef<Task|null>(null);
  const closed=useRef(false);
  const finish=(result:MediaSelection|null)=>{if(closed.current)return;closed.current=true;onComplete(result)};
  useEffect(()=>()=>{task.current?.cancel()},[]);
  const pick=async()=>{
    setError("");
    try {
      const next=await pickFiles(IMAGE_PICK);
      if(!next.length)return;
      const kind=await classifyFile(next[0]);
      const job=++durationJob.current;
      setFiles(next);setCat(kind);
      setCtwNightlySvgMode("image");
      if (kind === "font") setError("That's a font file, use a text layer to use it.");
      else if (kind === "audio") setError("That's an audio file. Use the Audio tab.");
      else if (!kind) setError("Unsupported file. Choose an image, SVG, GIF or video.");
      else setError("");
      setClipStart("0");setClipLength("");setFullDuration(null);lengthEditedRef.current=false;
      setScale(kind==="video"?0.5:1);setEvery(kind==="video"?2:1);
      if (kind === "video") {
        void readDuration(next[0]).then(async browserDuration=>{
          const duration=browserDuration ?? await probeVideoDurationWasm(next[0]);
          if (job!==durationJob.current) return;
          if (duration !== null) {
            setFullDuration(duration);
            if (!lengthEditedRef.current) setClipLength(formatSeconds(duration));
          }
        }).catch(()=>{});
      }
    } catch(e:any){setError(String(e?.message||e))}
  };
  const start=async()=>{
    if(!files.length||busy)return;
    if(cat===null||cat==="font"||cat==="audio") {
      setError(cat==="font" ? "That's a font file, use a text layer to use it." : cat==="audio" ? "That's an audio file. Use the Audio tab." : "Unsupported file. Choose an image, SVG, GIF or video.");
      return;
    }
    const job=new Task("Import media");task.current=job;
    const unSub=job.subscribe(t=>{
      setProgress(t.frac);setStage(t.message||"Processing media…");
    });
    setBusy(true);setError("");setStage("Reading file…");setProgress(0);
    try{
      let selected: MediaSelection;
      if(false && cat === "vector" && ctwNightlySvgMode === "editable") {
        if(files.length !== 1) throw new Error("Select one SVG at a time for editable shapes.");
        selected={sources:[],svgFile:files[0],svgMode:"editable"};
      } else if(cat === "video" && useWasm){
        if(files.length!==1)throw new Error("Choose one video clip at a time.");
        const startSeconds=Number(clipStart);
        const seconds=clipLength.trim() ? Number(clipLength) : null;
        if(!Number.isFinite(startSeconds)||startSeconds<0||(seconds!==null&&(!Number.isFinite(seconds)||seconds<=0))) throw new Error("Enter a valid video start and length.");
        const out:VideoWasmResult=await decodeVideoWasm(files[0],{
          start:startSeconds,seconds,height:videoHeight,fps:videoFps,
          sound:includeSound,progress:job,
        });
        selected={sources:out.sources,audio:out.audio};
      } else {
        const sources=await loadImgSrcs(files,{scale,every,prog:job});
        selected={sources,audio:cat==="video"&&includeSound?files[0]:undefined};
      }
      job.check();
      if(!selected.sources.length && !selected.svgFile)throw new Error("No readable media was found.");
      setProgress(1);finish(selected);
    }catch(e:any){
      if(!(e instanceof Cancelled)&&!closed.current){
        const raw=String(e?.message||e);
        setError(/memory access out of bounds|out of memory|allocation failed|cannot enlarge memory|RuntimeError/i.test(raw)
          ? "This video exceeded the browser's WebAssembly memory. Your original file is untouched. Import a shorter section or lower the frame rate, then add the next section separately. No quality settings were changed automatically."
          : raw);
        setStage("");
      }
    }finally{unSub();if(!closed.current)setBusy(false);task.current=null}
  };
  const close=()=>{task.current?.cancel();finish(null)};
  const isVideo=cat==="video";
  const animationControls=isVideo||cat==="animation";
  return createPortal(
    <div className="ctw-media-overlay fixed inset-0 z-[500] flex items-center justify-center bg-black/80 p-3" role="presentation" onPointerDown={e=>{if(e.target===e.currentTarget&&!busy)close()}}>
      <div role="dialog" aria-modal="true" aria-labelledby="ctw-media-heading" className="ctw-media-sheet w-full max-w-[420px] overflow-y-auto rounded-[20px] border border-zinc-700 bg-black p-4 text-white shadow-2xl" style={{maxHeight:"min(90dvh,760px)"}}>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id="ctw-media-heading" className="text-xl font-semibold">Import Media</h2>
          <button type="button" aria-label="Close media picker" disabled={busy} className="rounded-full p-2 hover:bg-zinc-800 disabled:opacity-30" onClick={close}><CI name="close" size={22}/></button>
        </div>
        <button type="button" disabled={busy} onClick={()=>void pick()} className="flex w-full items-center justify-center gap-2 rounded-full bg-white px-4 py-3 text-sm font-semibold text-black disabled:opacity-50">
          <CI name="upload" size={18} color="black"/>{files.length ? "Change file" : "Choose image, GIF or video"}
        </button>
        {files.length>0 && <>
          <p className="mt-3 truncate text-center text-sm text-zinc-300">{files.length===1?files[0].name:`${files.length} files selected`}</p>
          {isVideo ? <div className="mt-3"><VideoPreview file={files[0]}/></div>
            : (cat === "image" || cat === "animation" || cat === "vector") ? <div className="mt-3 flex h-40 items-center justify-center overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950"><PicturePreview file={files[0]}/></div> : null}
          {isVideo && <label className="mt-4 flex items-center gap-2 text-sm text-zinc-200">
            <input type="checkbox" disabled={busy} checked={useWasm} onChange={e=>setUseWasm(e.target.checked)} />
            Decode with FFmpeg WebAssembly
          </label>}
          {isVideo && useWasm ? <>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-xs text-zinc-400">Max height
                <select disabled={busy} value={videoHeight} onChange={e=>setVideoHeight(Number(e.target.value) as 360|480|720)} className="h-11 rounded-xl border border-zinc-600 bg-black px-2 text-sm text-white">
                  <option value={360}>360p</option><option value={480}>480p</option><option value={720}>720p</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs text-zinc-400">Output FPS
                <select disabled={busy} value={videoFps} onChange={e=>setVideoFps(Number(e.target.value) as 8|12|15|24|30)} className="h-11 rounded-xl border border-zinc-600 bg-black px-2 text-sm text-white">
                  <option value={8}>8 FPS</option><option value={12}>12 FPS</option><option value={15}>15 FPS</option><option value={24}>24 FPS</option><option value={30}>30 FPS</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs text-zinc-400">Start (seconds)
                <input type="number" min="0" step="0.1" disabled={busy} value={clipStart} onChange={e=>{
                  const v=e.target.value;setClipStart(v);
                  if(!lengthEditedRef.current&&fullDuration!==null){
                    setClipLength(formatSeconds(Math.max(0,fullDuration-(Number(v)||0))));
                  }
                }} className="h-11 rounded-xl border border-zinc-600 bg-black px-2 text-sm text-white" />
              </label>
              <label className="flex flex-col gap-1 text-xs text-zinc-400">Length (seconds)
                <input type="number" min="0.01" step="0.1" disabled={busy} value={clipLength} placeholder="Full video" onChange={e=>{lengthEditedRef.current=true;setClipLength(e.target.value)}} className="h-11 rounded-xl border border-zinc-600 bg-black px-2 text-sm text-white" />
              </label>
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm text-zinc-200">
              <input type="checkbox" disabled={busy} checked={includeSound} onChange={e=>setIncludeSound(e.target.checked)} />
              Import matching soundtrack into this blueprint
            </label>

          </> : animationControls ? <>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5 text-xs text-zinc-400">Output size
              <select disabled={busy} value={scale} onChange={e=>setScale(Number(e.target.value))} className="h-11 rounded-xl border border-zinc-600 bg-black px-2.5 text-sm text-white">
                <option value={1}>100% original</option><option value={0.75}>75%</option><option value={0.5}>50%</option><option value={0.25}>25%</option>
              </select>
            </label>
            <label className="flex flex-col gap-1.5 text-xs text-zinc-400">Frame sampling
              <select disabled={busy} value={every} onChange={e=>setEvery(Number(e.target.value))} className="h-11 rounded-xl border border-zinc-600 bg-black px-2.5 text-sm text-white">
                <option value={1}>Every frame</option><option value={2}>Every 2nd</option><option value={3}>Every 3rd</option><option value={4}>Every 4th</option><option value={6}>Every 6th</option><option value={8}>Every 8th</option>
              </select>
            </label>
          </div>

          </> : null}
        </>}
        {busy && <div className="mt-4" role="status" aria-live="polite">
          <div className="flex justify-between gap-2 text-xs text-zinc-300"><span className="min-w-0 truncate">{stage||"Processing…"}</span><span>{progress!==null?Math.round(progress*100)+"%":"…"}</span></div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-800" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress===null?undefined:Math.round(progress*100)}>
            <div className="h-full rounded-full bg-white transition-[width] duration-150" style={{width:`${Math.round((progress||0)*100)}%`}}/>
          </div>
        </div>}
        {error && <p role="alert" className="mt-3 rounded-lg border border-red-900 px-3 py-2 text-sm text-red-300">{error}</p>}
        <div className="mt-5 flex flex-col gap-2">
          <button type="button" onClick={()=>void start()} disabled={!files.length||busy||cat===null||cat==="font"||cat==="audio"} className="h-12 rounded-full bg-white font-semibold text-black disabled:opacity-40">{busy?"Processing…":cat==="image"?"Add image":cat==="vector"?"Add SVG image":animationControls?"Create frames":"Choose a supported file"}</button>
          <button type="button" onClick={close} className="h-11 rounded-full border border-zinc-700 text-sm">Cancel</button>
        </div>
      </div>
      <style>{`
        .ctw-media-overlay{animation:ctw-media-fade .2s ease-out both}
        .ctw-media-sheet{animation:ctw-media-rise .32s cubic-bezier(.17,.85,.22,1) both}
        @keyframes ctw-media-fade{from{opacity:0}to{opacity:1}}
        @keyframes ctw-media-rise{from{opacity:0;transform:translateY(18px) scale(.96)}to{opacity:1;transform:translateY(0) scale(1)}}
        @media(prefers-reduced-motion:reduce){.ctw-media-overlay,.ctw-media-sheet{animation:none!important}}
      `}</style>
    </div>,document.body
  );
}
function PicturePreview({file}:{file:File}){
  const [url,setUrl]=useState("");
  useEffect(()=>{const v=URL.createObjectURL(file);setUrl(v);return()=>URL.revokeObjectURL(v)},[file]);
  return url?<img src={url} alt="Media preview" className="max-h-full max-w-full object-contain"/>:null;
}
