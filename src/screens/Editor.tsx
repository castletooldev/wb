import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { interruptedPickerFor, clearFilePickerCheckpoint } from "@/lib/pickerRecovery";
import "@/editor/editor.css";
import { createEditor, type EditorApi } from "@/editor/engine";
import { ColorPanel } from "@/components/widgets";
import { loadImgSrc } from "@/editor/sources";
import type { ImgSrc } from "@/editor/sources";
import { MediaWizard, type MediaSelection } from "@/editor/MediaWizard";
import { attachAudio, audioUrls } from "@/lib/audio";
import { editAsync } from "@/lib/store";
import { registerFont } from "@/lib/fonts";
import { pickFile, pickFiles, saveBlob } from "@/lib/pick";
import { back, canRedo, canUndo, cardOf, editQuick, log, redo, toast, undo, useApp } from "@/lib/store";
import * as ops from "@/lib/ops";
import { OpError, d2Of, rehash } from "@/lib/drawing";

const ASSET = (n: string) => `${import.meta.env.BASE_URL}icons/${n}`;

const blankDrawing = () => ({
  initialFrame: 1, currentFrame: 1, framesPerSecond: 4, playMode: "still", loopStartFrame: -1, loopEndFrame: -1, opacity: 1, hash: "0", playing: false, loop: false,
  drawData: { color: [1, 1, 1, 1], lineColor: [0, 0, 0, 1], gridSize: 0.71428, scale: 10, version: 3, fillPixelsPerUnit: 25.6, numTotalLayers: 1, framesBounds: [], colors: [], selectedFrame: 1, layers: [] },
  physicsBodyData: { shapes: [], scale: 10, version: 2, zeroShapesInV1: false }, disabled: false,
});

export function EditorScreen({ deckId, cardId, entryId }: { deckId: string; cardId: string; entryId: string }) {
  useApp();                                    
  const [resumePicker, setResumePicker] = useState(() => interruptedPickerFor(deckId, cardId, entryId));
  const root = useRef<HTMLDivElement>(null), api = useRef<EditorApi | null>(null), [pickEl, setPickEl] = useState<HTMLElement | null>(null);
  const [mediaOpen, setMediaOpen] = useState(false);
  const mediaResolve = useRef<((r: ImgSrc[] | null)=>void) | null>(null);

  const completeMedia=(selection: MediaSelection | null)=>{
    if (selection?.svgMode === "editable" && selection.svgFile) {
      const finish = mediaResolve.current;
      mediaResolve.current = null;
      setMediaOpen(false);
      const engine = api.current;
      if (!engine) {
        toast("Editor unavailable.", true);
        finish?.(null);
        return;
      }
      void engine.importSvgFile(selection.svgFile)
        .then(() => finish?.(null))
        .catch(error => {
          toast(String(error?.message || error), true);
          finish?.(null);
        });
      return;
    }
  
    const finish=mediaResolve.current;
    mediaResolve.current=null;
    if (!selection?.audio) {
      setMediaOpen(false);
      finish?.(selection?.sources||null);
      return;
    }
    void editAsync(deckId,cardId,"Importing video soundtrack",async(task,rc)=>{
      const actor=ops.libraryOf(rc)[entryId];
      if(!actor) throw new Error("Blueprint was deleted.");
      const response=await attachAudio(actor,selection.audio!,false,task,(message)=>log(message,2));
      if(!response.ok) throw new Error(response.error||"Sound couldn't be uploaded.");
      if(!audioUrls(actor).length) throw new Error("Sound upload finished, but the blueprint has no sound rule.");
      return true;
    }).then((ok)=>{
      setMediaOpen(false);
      finish?.(ok ? selection.sources : null);
    }).catch((e)=>{
      setMediaOpen(false);
      toast(String(e?.message||e),true);
      finish?.(null);
    });
  };
  useEffect(()=>()=>{mediaResolve.current?.(null);mediaResolve.current=null},[]);

  useEffect(() => {
    const el = root.current!;
    const commit = async (E: EditorApi): Promise<boolean> => {
      if (!E.dirty()) return true;
      await E.ready();                          
      const ok = await editQuick(deckId, cardId, (rc) => {
        const bp = ops.libraryOf(rc)[entryId];
        if (!bp) throw new OpError("This blueprint no longer exists.");
        let d2 = d2Of(bp);
        if (!d2) d2 = bp.actorBlueprint.components.Drawing2 = blankDrawing();
        E.toDraw(d2.drawData);
        const fps = E.fps();                      
        if (fps) { d2.framesPerSecond = fps; d2.playMode = "loop"; d2.loop = true; }
        rehash(d2);
      });
      if (ok) E.clean();
      return ok;
    };
    let timer = 0, chain: Promise<boolean> = Promise.resolve(true);
    const flush = () => { clearTimeout(timer); return (chain = chain.then(() => commit(E))); };
    const load = (keep = false) => {
      const d2 = d2Of(ops.libraryOf(cardOf(deckId, cardId)!)[entryId]);
      log(`art editor: ${api.current!.loadDraw(structuredClone(d2?.drawData || { layers: [] }), keep)}`, 2);
    };
    const step = async (fn: typeof undo) => { if (!(await flush())) return; await fn(deckId, cardId); load(true); };
    const E = createEditor(el, {
      arrow1: ASSET("assets_images_arrow1.png"), arrow2: ASSET("assets_images_arrow2.png"),
      exit: () => { void flush().then((ok) => { if (ok) back(); }); },       
      changed: () => { clearTimeout(timer); timer = window.setTimeout(() => void flush(), 120); },
      undo: () => void step(undo), redo: () => void step(redo),
      pickImages: () => new Promise<ImgSrc[] | null>((resolve)=>{
        mediaResolve.current=resolve;
        setMediaOpen(true);
      }),
      reloadImage: async (src, every) => { try { return await loadImgSrc(src.file, src.cat, every); } catch (e: any) { toast(e?.message || String(e), true); return null; } },
      loadImage: async (r) => {
        try {
          const bin = atob(r.b64), bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          return await loadImgSrc(new File([bytes], r.name), r.cat as any, r.every || 1, !!r.single, (r as any).scale || 1);
        } catch { return null; }
      },
      pickFont: async () => {
        const f = await pickFile(["ttf", "otf", "woff", "eot"]);
        if (!f) return null;
        try { return await registerFont(f); } catch { toast("Couldn't read that font.", true); return null; }
      },
      save: (name, blob) => saveBlob(name, blob),
      notify: (msg, bad) => toast(msg, bad),
      fps: () => +d2Of(ops.libraryOf(cardOf(deckId, cardId)!)[entryId])?.framesPerSecond || 4,
      pickHost: setPickEl,
    });
    api.current = E;
    load();
    return () => { clearTimeout(timer); api.current = null; if (E.dirty()) void chain.then(() => commit(E)); E.dispose(); };    
  }, [deckId, cardId, entryId]);

  useEffect(() => { api.current?.setHistory(canUndo(deckId, cardId), canRedo(deckId, cardId)); });

  return (<>
    <div ref={root} className="ae">
      {pickEl && createPortal(<ColorPanel current={api.current?.getColor() || "#000000"} onChange={(h) => api.current?.setColor(h)} alpha={api.current?.getAlpha() ?? 1} onAlphaChange={(value) => api.current?.setAlpha(value)} />, pickEl)}
      {resumePicker && <div className="absolute inset-x-4 top-[18%] z-[90] mx-auto max-w-sm rounded-2xl border border-zinc-600 bg-zinc-950 p-5 text-white shadow-2xl">
        <h2 className="mb-2 text-lg font-semibold">File selection interrupted</h2>
        <p className="mb-4 text-sm text-zinc-300">Android reloaded this tab while the file picker was open. Your editor is still here, but Chrome can't restore the selected file.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="rounded-full bg-white px-4 py-2 font-semibold text-black" onClick={() => {
            clearFilePickerCheckpoint(); setResumePicker(false);
            const pickerButton = root.current?.querySelector<HTMLButtonElement>('[data-a="mediaPick"], [data-a="isrc"]');
            pickerButton?.click();
            if (!pickerButton) toast("Tap the Media tool to choose the file again.");
          }}>Choose file again</button>
          <button type="button" className="rounded-full border border-zinc-600 px-4 py-2" onClick={() => { clearFilePickerCheckpoint(); setResumePicker(false); }}>Not now</button>
        </div>
      </div>}

    </div>
    {mediaOpen && <MediaWizard onComplete={completeMedia} />}
  </>);
}
