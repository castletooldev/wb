import { gatherMedia } from "@/lib/archive";
import { loadPng } from "@/lib/drawing";
import { IMAGE_EXTS, VECTOR_EXTS, VIDEO_EXTS, CATEGORY_LABELS, bitmapOf, extOf, extractVideoFrames, icoSizes, loadImageFrames, nativeSize, type Cat } from "@/lib/imaging";
import { parseSvgFile, svgDims } from "@/lib/svg";
import { Prog, NOOP } from "@/lib/tasks";

export interface ImgSrc {
  name: string; file: File; cat: Cat;
  w: number; h: number;                        
  frames: CanvasImageSource[];                 
  fps: number; scale?: number;
  svg: boolean;                                
  multi: boolean;                              
  single?: boolean;                            
  b64?: string;                                
}
const KEEP_MAX = 8_000_000;
const fileB64 = (f: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1] || ""); r.onerror = () => rej(r.error); r.readAsDataURL(f); });

const ext = (s: Set<string>) => [...s].map((e) => e.replace(".", ""));
export const IMAGE_PICK = [...new Set([...ext(IMAGE_EXTS), ...ext(VIDEO_EXTS), ...ext(VECTOR_EXTS), "zip", "tar", "gz", "tgz", "bz2", "xz", "tbz2", "txz"])].sort();

const decoded = async (b64s: string[]): Promise<CanvasImageSource[]> =>
  (await Promise.all(b64s.map(loadPng))).map((i) => { if (!i) throw new Error("Couldn't decode a frame."); return i; });

async function svgImage(f: File): Promise<{ img: HTMLImageElement; w: number; h: number }> {
  const root = await parseSvgFile(f), [vx, vy, vw, vh] = svgDims(root), clone = root.cloneNode(true) as Element;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(vw)); clone.setAttribute("height", String(vh));
  clone.setAttribute("viewBox", `${vx} ${vy} ${vw} ${vh}`); clone.setAttribute("preserveAspectRatio", "none");
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: "image/svg+xml" }));
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("That SVG can't be drawn.")); i.src = url; });
    return { img, w: Math.max(1, Math.round(vw)), h: Math.max(1, Math.round(vh)) };
  } finally { URL.revokeObjectURL(url); }
}

export async function loadImgSrc(f: File, cat: Cat, every = 1, single = false, scale = 1, prog: Prog = NOOP): Promise<ImgSrc> {
  const s = await decodeSrc(f, cat, every, single, scale, prog);
  s.scale = scale;
  s.single = single;
  if (f.size <= KEEP_MAX) s.b64 = await fileB64(f);
  return s;
}
async function decodeSrc(f: File, cat: Cat, every: number, single: boolean, scale: number, prog: Prog): Promise<ImgSrc> {
  scale = Math.max(0.05, Math.min(2, scale));
  const base = { name: f.name, file: f, cat };
  if (cat === "vector") { const { img, w, h } = await svgImage(f); return { ...base, w: Math.max(1,Math.round(w*scale)), h: Math.max(1,Math.round(h*scale)), frames: [img], fps: 1, svg: true, multi: false }; }
  if (cat === "video") {
    const [nw, nh] = await nativeSize(f, cat), w = Math.max(1,Math.round(nw*scale)), h = Math.max(1,Math.round(nh*scale)), r = await extractVideoFrames(f, w, h, single ? 1e9 : Math.max(1, every), false, prog);
    return { ...base, w, h, frames: await decoded(r.frames), fps: r.fps, svg: false, multi: !single };
  }
  if (cat === "animation" && !single) {
    const [nw, nh] = await nativeSize(f, cat), w = Math.max(1,Math.round(nw*scale)), h = Math.max(1,Math.round(nh*scale)), r = await loadImageFrames(f, w, h, undefined, false, prog, Math.max(1, every));
    return { ...base, w, h, frames: await decoded(r.frames), fps: r.fps, svg: false, multi: true };
  }
  const bm = extOf(f.name) === ".ico" ? await bitmapOf(f, (await icoSizes(f))[0]) : await bitmapOf(f);
  const w = Math.max(1,Math.round(bm.width*scale)), h = Math.max(1,Math.round(bm.height*scale));
  if (w===bm.width && h===bm.height) return { ...base, w, h, frames: [bm], fps: 1, svg: false, multi: false };
  const cv=document.createElement("canvas");cv.width=w;cv.height=h;const x=cv.getContext("2d")!;
  x.imageSmoothingEnabled=true;x.imageSmoothingQuality="high";x.drawImage(bm,0,0,w,h);bm.close();
  return { ...base, w, h, frames: [cv], fps: 1, svg: false, multi: false };
}

export interface MediaDecodeOptions { scale?: number; every?: number; prog?: Prog }
export async function loadImgSrcs(picked: File[], options: MediaDecodeOptions = {}): Promise<ImgSrc[]> {
  const found = await gatherMedia(picked.length === 1 ? picked[0] : picked);
  if (!found) throw new Error("No usable files found.");
  if (found.cat === "audio" || found.cat === "font") throw new Error(`That is a ${CATEGORY_LABELS[found.cat]} file, not a picture.`);
  const single = found.files.length > 1, out: ImgSrc[] = [];
  for (let i=0;i<found.files.length;i++) {
    const prog=options.prog?.sub(i/found.files.length,(i+1)/found.files.length)||NOOP;
    prog.say(`Processing ${found.files[i].name}`,0);
    out.push(await loadImgSrc(found.files[i], found.cat, Math.max(1,options.every||1), single, options.scale||1, prog));
    prog.say(`Processed ${found.files[i].name}`,1);
  }
  return out;
}
