import type { ImgSrc } from "@/editor/sources";
import type { Prog } from "@/lib/tasks";

const PACKAGE = "https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/dist/esm";
const CORE = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm";
const dec = new TextDecoder();
type Engine = {
  loaded: boolean;
  on(type: "log", fn: (event: { message: string }) => void): void;
  load(opts: {classWorkerURL: string; coreURL: string; wasmURL: string}): Promise<boolean>;
  createDir(path: string): Promise<boolean>;
  mount(fs: string, opts: { files: File[] }, path: string): Promise<boolean>;
  unmount(path: string): Promise<boolean>;
  writeFile(name: string, data: Uint8Array): Promise<boolean>;
  exec(args: string[], timeout?: number): Promise<number>;
  readFile(path: string): Promise<Uint8Array | string>;
  deleteFile(path: string): Promise<boolean>;
  terminate(): void;
};

export type VideoWasmOptions = {
  start: number;
  seconds: number | null;
  height: 360 | 480 | 720;
  fps: 8 | 12 | 15 | 24 | 30;
  sound: boolean;
  progress: Prog;
};
export type VideoWasmResult = { sources: ImgSrc[]; audio?: File; warning?: string };

async function blobUrl(url: string, type: string): Promise<string> {
  const response = await fetch(url, { cache: "force-cache" });
  if (!response.ok) throw new Error(`FFmpeg.wasm download returned HTTP ${response.status}.`);
  const blob = await response.blob();
  return URL.createObjectURL(new Blob([blob], { type }));
}

async function openEngine(p: Prog): Promise<{ff: Engine; urls: string[]}> {
  p.say("Loading FFmpeg WebAssembly (first use downloads its core)", 0.01);
  const indexURL = `${PACKAGE}/index.js`;
  const workerURL = `${PACKAGE}/worker.js`;
  const module = await import(/* @vite-ignore */ indexURL);
  if (typeof module.FFmpeg !== "function") throw new Error("FFmpeg.wasm module wasn't initialized.");
  const ff = new module.FFmpeg() as Engine;
  const urls: string[] = [];
  try {
    const classWorkerURL = URL.createObjectURL(new Blob([`import ${JSON.stringify(workerURL)};`], {type:"text/javascript"}));
    urls.push(classWorkerURL);
    const coreURL = await blobUrl(`${CORE}/ffmpeg-core.js`, "text/javascript");
    const wasmURL = await blobUrl(`${CORE}/ffmpeg-core.wasm`, "application/wasm");
    urls.push(coreURL, wasmURL);
    p.check();
    await ff.load({classWorkerURL,coreURL,wasmURL});
    p.say("FFmpeg.wasm ready", 0.06);
    return {ff,urls};
  } catch (e) {
    ff.terminate();
    urls.forEach(URL.revokeObjectURL);
    throw e;
  }
}

const MAX_FILE_COPY = 128 * 1024 * 1024;

export async function probeVideoDurationWasm(file: File): Promise<number | null> {
  let worker: Awaited<ReturnType<typeof openEngine>> | null = null;
  let mounted=false, wrote=false, input="";
  try {
    worker=await openEngine({
      check() {}, say() {}, step() {}, sub() { return this; }
    });
    const ff=worker.ff;
    const lines:string[]=[];
    ff.on("log",({message})=>{if(message)lines.push(message)});
    await ff.createDir("/ctw-probe");
    try { mounted=await ff.mount("WORKERFS",{files:[file]},"/ctw-probe"); }
    catch { mounted=false; }
    if(mounted) input="/ctw-probe/"+file.name;
    else {
      if(file.size>MAX_FILE_COPY)return null;
      input="ctw-probe."+(file.name.split(".").pop()?.replace(/[^a-z0-9]/gi,"")||"mp4");
      await ff.writeFile(input,new Uint8Array(await file.arrayBuffer()));wrote=true;
    }
    await ff.exec(["-hide_banner","-i",input]);
    const text=lines.join("\n");
    const match=/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
    if(!match)return null;
    const value=Number(match[1])*3600+Number(match[2])*60+Number(match[3]);
    return Number.isFinite(value)&&value>0?value:null;
  } catch { return null; }
  finally {
    if(worker) {
      if(mounted)try{await worker.ff.unmount("/ctw-probe")}catch{}
      if(wrote)try{await worker.ff.deleteFile(input)}catch{}
      worker.ff.terminate();worker.urls.forEach(URL.revokeObjectURL);
    }
  }
}

export async function decodeVideoWasm(file: File, opt: VideoWasmOptions): Promise<VideoWasmResult> {
  const { start, seconds, height, fps, sound, progress: p } = opt;
  if (!Number.isFinite(start) || start < 0 ||
      (seconds !== null && (!Number.isFinite(seconds) || seconds <= 0)))
    throw new Error("Choose a valid video start and length.");
  const projectedBytes = expected * height * Math.ceil(height * 16 / 9) * 4;
  if (projectedBytes > 112 * 1024 * 1024) {
    throw new Error("The selected video frames would exceed a safe mobile memory budget at this quality. Import a shorter section, or choose a lower FPS. Resolution will not be changed automatically.");
  }
  const {ff, urls} = await openEngine(p);
  const images: ImageBitmap[] = [];
  let input = "", mounted = false, wrote = false;
  const logs: string[] = [];
  ff.on("log", ({message}) => { if (message) { logs.push(message); if (logs.length > 80) logs.shift(); } });
  try {
    await ff.createDir("/ctw-input");
    try {
      mounted = await ff.mount("WORKERFS", {files:[file]}, "/ctw-input");
    } catch { mounted = false; }
    if (mounted) input = "/ctw-input/" + file.name;
    else {
      if (file.size > MAX_FILE_COPY) throw new Error("This browser can't mount the video directly and it exceeds the 128 MB memory-safe fallback. Try another browser or Termux FFmpeg.");
      input = "ctw-input." + (file.name.split(".").pop()?.replace(/[^a-z0-9]/gi, "") || "mp4");
      await ff.writeFile(input, new Uint8Array(await file.arrayBuffer()));
      wrote = true;
    }
    const BATCH = 4;
    const expected = seconds === null ? null : Math.ceil(seconds * fps);
    const getPath = (i:number) => `ctw_${String(i).padStart(3,"0")}.png`;
    const vf = `fps=${fps},scale=-2:min(ih\\,${height}):flags=lanczos`;
    let offset = 0;
    for (;;) {
      if (expected !== null && offset >= expected) break;
      p.check();
      const n = expected === null ? BATCH : Math.min(BATCH, expected - offset);
      const totalText = expected === null ? "" : `/${expected}`;
      p.say(`Decoding frame ${offset+1}${totalText}`, expected ? 0.08+0.7*offset/expected : null);
      const at = (start + offset / fps).toFixed(4);
      const args = [
        "-hide_banner", "-loglevel", "error", "-ss", at, "-i", input,
        "-t", (n / fps).toFixed(4), "-map", "0:v:0", "-an",
        "-vf", vf, "-frames:v", String(n),
        "-start_number", "0", "ctw_%03d.png"
      ];
      const result = await ff.exec(args);
      if (result !== 0) {
        if (!images.length) throw new Error(`FFmpeg couldn't decode this video: ${logs.slice(-2).join(" ") || "unknown format"}`);
      }
      let received=0;
      for (let i=0;i<n;i++) {
        let data: Uint8Array|string;
        try { data=await ff.readFile(getPath(i)); } catch { break; }
        if (!(data instanceof Uint8Array)) throw new Error("FFmpeg returned an invalid frame.");
        const bitmap=await createImageBitmap(new Blob([data as BlobPart], {type:"image/png"}));
        images.push(bitmap); received++;
        await ff.deleteFile(getPath(i));
        p.say(`Decoded ${images.length}${totalText} frames`, expected ? 0.08+0.7*(offset+i+1)/expected : null);
      }
      offset += received;
      if (!received || received < n) break;
      await new Promise<void>(resolve=>setTimeout(resolve,0));
    }
    if (!images.length) throw new Error("The clip contains no decodable video frames.");
    const w=images[0].width, h=images[0].height;
    const src: ImgSrc = {
      name:file.name,file,cat:"video",w,h,frames:images,
      fps,svg:false,multi:true,single:false,scale:1,
    };
    let audio: File | undefined;
    if (sound) {
      p.say("Extracting soundtrack", 0.81);
      const audioArgs = [
        "-hide_banner", "-loglevel", "error", "-ss", String(start),
        "-i", input,
        ...(seconds === null ? [] : ["-t", String(seconds)]),
        "-map", "0:a:0", "-vn", "-ac", "2", "-ar", "44100",
        "-c:a", "libmp3lame", "-b:a", "96k", "ctw-sound.mp3"
      ];
      let ret = await ff.exec(audioArgs);
      if (ret === 0) {
        try {
          const bytes=await ff.readFile("ctw-sound.mp3");
          if (bytes instanceof Uint8Array && bytes.length > 256)
            audio=new File([bytes as BlobPart],"clip-sound.mp3",{type:"audio/mpeg"});
        } catch {   }
      }
      try { await ff.deleteFile("ctw-sound.mp3"); } catch {   }
      if (!audio) {
        p.say("Preparing soundtrack for Castle", 0.85);
        ret = await ff.exec([
          "-hide_banner", "-loglevel", "error", "-ss", String(start), "-i", input,
          ...(seconds === null ? [] : ["-t", String(seconds)]),
          "-map", "0:a:0", "-vn", "-ac", "2", "-ar", "44100",
          "-c:a", "pcm_s16le", "ctw-sound.wav"
        ]);
        if (ret === 0) {
          try {
            const bytes=await ff.readFile("ctw-sound.wav");
            if (bytes instanceof Uint8Array && bytes.length > 44)
              audio=new File([bytes as BlobPart],"clip-sound.wav",{type:"audio/wav"});
          } catch {   }
        }
        try { await ff.deleteFile("ctw-sound.wav"); } catch {   }
      }
      if (!audio) throw new Error("Could not extract a soundtrack from this video. You can turn off 'Import soundtrack' to import just the frames.");
    }
    p.say("Video frames ready", 1);
    return {sources:[src],audio};
  } catch(e) {
    images.forEach(x=>x.close());
    throw e;
  } finally {
    if (mounted) try { await ff.unmount("/ctw-input"); } catch {   }
    if (wrote) try { await ff.deleteFile(input); } catch {   }
    ff.terminate();
    urls.forEach(URL.revokeObjectURL);
  }
}
