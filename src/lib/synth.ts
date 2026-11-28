import { castleSfxrTone, castleSfxrDrum } from "./castleSfxr";
export const SAMPLE_RATE = 22050;
export const STEPS_PER_BEAT = 4;
const DEFAULT_MIDI_NOTE = 48, TAIL_SECONDS = 0.5, LOOP_GRID = 16, MAX_LOOP_NOTES = 200_000;
const DRUM_KEYS: Record<number, [string, string]> = {
  36: ["kick", "useKick"], 37: ["loTom", "useLoTom"], 38: ["hiTom", "useHiTom"],
  39: ["snare", "useSnare"], 40: ["clap", "useClap"],
  41: ["closedHat", "useClosedHat"], 42: ["openHat", "useOpenHat"],
};

export function stepSeconds(bpm: number) { return 60 / (Math.max(1, bpm) * STEPS_PER_BEAT); }

function patternLength(pat: any): number {
  let last = -1;
  for (const k of Object.keys(pat.notes || {})) { const v = parseFloat(k); if (!Number.isNaN(v)) last = Math.max(last, v); }
  return Math.max(1, Math.ceil((last + 1) / LOOP_GRID)) * LOOP_GRID;
}
function clipsOf(track: any, patterns: any) {
  const out: [number, any, boolean][] = [];
  for (const [k, ref] of Object.entries<any>(track.sequence || {})) {
    const pat = patterns[ref?.patternId], start = parseFloat(k);
    if (!pat || Number.isNaN(start)) continue;
    out.push([start, pat, !!ref?.loop]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

export interface NoteEv { t: number; key: number; vel: number; track: number }
export function collectNotes(music: any, bpm: number): NoteEv[] {
  const song = music?.song || {}, patterns = song.patterns || {}, sec = stepSeconds(bpm);
  const tracks = (song.tracks || []).map((t: any) => clipsOf(t, patterns));
  let songEnd = 0;
  for (const clips of tracks) for (const [s, p] of clips) songEnd = Math.max(songEnd, s + patternLength(p));
  const out: NoteEv[] = [];
  const emit = (ti: number, pat: any, at: number, until = Infinity) => {
    for (const [k, notes] of Object.entries<any>(pat.notes || {})) {
      const step = parseFloat(k);
      if (Number.isNaN(step) || at + step >= until) continue;
      for (const nt of notes || []) out.push({ t: (at + step) * sec, key: nt.key ?? 60, vel: nt.vel ?? 100, track: ti });
    }
  };
  tracks.forEach((clips: any[], ti: number) => clips.forEach(([start, pat, loops]: any, ci: number) => {
    emit(ti, pat, start);
    if (!loops) return;
    const len = patternLength(pat), limit = ci + 1 < clips.length ? clips[ci + 1][0] : songEnd;
    for (let at = start + len; at < limit && out.length < MAX_LOOP_NOTES; at += len) emit(ti, pat, at, limit);
  }));
  return out.sort((a, b) => a.t - b.t);
}

export function trackColors(music: any): string[] {
  const song = music?.song || {}, patterns = song.patterns || {};
  return (song.tracks || []).map((t: any) => {
    const c = clipsOf(t, patterns)[0]?.[1]?.color;
    if (!c || typeof c !== "object") return "#ffffff";
    const ch = (k: string) => { const v = parseFloat(c[k] ?? 1); return Math.round(Math.max(0, Math.min(1, Number.isFinite(v) ? v : 1)) * 255).toString(16).padStart(2, "0"); };
    return "#" + ch("r") + ch("g") + ch("b");
  });
}

export function musicStats(music: any, bpm: number) {
  const notes = collectNotes(music, bpm), song = music?.song || {};
  return { tracks: (song.tracks || []).length, patterns: Object.keys(song.patterns || {}).length, notes: notes.length, seconds: notes.length ? notes[notes.length - 1].t : 0, bpm };
}

export function voicesFromMusic(music: any): { voices: any[]; warnings: string[] } {
  const voices: any[] = [], warnings: string[] = [];
  ((music?.song || {}).tracks || []).forEach((track: any, ti: number) => {
    const inst = track.instrument || {}, sample = inst.sample || {}, props = inst.props || {};
    if (inst.type === "drums") { voices.push({ drums: true, params: inst.params || {}, vol: +(props.volume ?? 1), muted: !!props.muted }); return; }
    if (sample.type != null && sample.type !== "tone") warnings.push(`Track ${ti + 1}: '${sample.type}' samples can't be previewed; using a sine tone.`);
    voices.push({
      wave: sample.waveform || "sine", attack: +(sample.attack || 0), release: +(sample.release ?? 0.3),
      amp: +(sample.amplitude?.value ?? 1), rate: +(sample.playbackRate?.value ?? 1),
      shift: (+(sample.midiNote ?? DEFAULT_MIDI_NOTE) || DEFAULT_MIDI_NOTE) - DEFAULT_MIDI_NOTE, vol: +(props.volume ?? 1), muted: !!props.muted,
    });
  });
  return { voices, warnings };
}

export function noteBuffer(voice: any, key: number, sr: number, _seed = 1337): Float32Array {
  return voice.drums ? castleSfxrDrum(voice, key, sr) : castleSfxrTone(voice, key, sr);
}

export function renderMusic(music: any, bpm: number, sr = 44100): Float32Array | null {
  const { voices } = voicesFromMusic(music);
  const notes = collectNotes(music, bpm).filter((n) => n.track < voices.length && !voices[n.track].muted);
  if (!notes.length) return null;
  const bufs = new Map<string, Float32Array>();
  const bufOf = (n: NoteEv) => {
    const k = n.track + ":" + n.key;
    let b = bufs.get(k);
    if (!b) { b = noteBuffer(voices[n.track], n.key, sr); bufs.set(k, b); }
    return b;
  };
  let end = 0;
  for (const n of notes) end = Math.max(end, Math.round(n.t * sr) + bufOf(n).length);
  const mix = new Float32Array(end + Math.round(TAIL_SECONDS * sr));
  for (const n of notes) {
    const b = bufOf(n), at = Math.round(n.t * sr), g = n.vel / 127;
    for (let i = 0; i < b.length; i++) mix[at + i] += b[i] * g;
  }
  for (let i = 0; i < mix.length; i++) mix[i] = Math.tanh(mix[i] * 0.9);
  return mix;
}

export class LiveSynth {
  warnings: string[];
  notes: NoteEv[];
  duration = 0;
  loop = true;
  playing = false;
  onEnd?: () => void;
  private voices: any[];
  private ctx: AudioContext | null = null;
  private out: AudioNode | null = null;
  private bufs = new Map<string, AudioBuffer>();
  private startedAt = 0;        
  private base = 0;
  private timer: number | null = null;
  private nextIdx = 0;
  private live = new Set<AudioBufferSourceNode>();
  private closed = false;

  constructor(music: any, bpm: number, onEnd?: () => void) {
    const v = voicesFromMusic(music);
    this.voices = v.voices; this.warnings = v.warnings; this.onEnd = onEnd;
    this.notes = collectNotes(music, bpm).filter((n) => n.track < this.voices.length && !this.voices[n.track].muted);
    let maxLen = 0;
    for (const n of this.notes) { const l = this.rawLen(n); maxLen = Math.max(maxLen, l); }
    this.duration = this.notes.length ? this.notes[this.notes.length - 1].t + maxLen + TAIL_SECONDS : 0;
  }
  private rawLen(n: NoteEv) { const v = this.voices[n.track]; return v.drums ? Math.max(0.05, +(v.params?.[DRUM_KEYS[n.key]?.[0]]?.decay ?? 0.2) * 1.3) : Math.max(0.05, v.attack + v.release); }

  get position(): number {
    if (!this.ctx || !this.playing) return this.base;
    return Math.min(this.duration, this.base + (this.ctx.currentTime - this.startedAt));
  }
  private ensureCtx() {
    if (this.ctx) return;
    const ctx = new AudioContext(), shaper = ctx.createWaveShaper(), g = ctx.createGain();
    const curve = new Float32Array(2048);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i / (curve.length - 1)) * 2 - 1) * 3 * 0.9) / 3;    
    shaper.curve = curve; g.gain.value = 3;
    shaper.connect(g); g.connect(ctx.destination);
    this.ctx = ctx; this.out = shaper;
  }
  private bufFor(n: NoteEv): AudioBuffer {
    const k = n.track + ":" + n.key;
    let b = this.bufs.get(k);
    if (!b) {
      const data = noteBuffer(this.voices[n.track], n.key, SAMPLE_RATE);
      b = this.ctx!.createBuffer(1, Math.max(1, data.length), SAMPLE_RATE);
      b.copyToChannel(data as any, 0);
      this.bufs.set(k, b);
    }
    return b;
  }
  play() {
    if (this.closed || !this.notes.length) return;
    this.ensureCtx();
    void this.ctx!.resume();
    if (this.base >= this.duration) this.base = 0;
    this.playing = true;
    this.startedAt = this.ctx!.currentTime;
    this.nextIdx = this.notes.findIndex((n) => n.t >= this.base);
    if (this.nextIdx < 0) this.nextIdx = this.notes.length;
    this.pump();
    this.timer = window.setInterval(() => this.pump(), 40);
  }
  private pump() {
    if (!this.playing || !this.ctx) return;
    const pos = this.position, horizon = pos + 0.3;
    while (this.nextIdx < this.notes.length && this.notes[this.nextIdx].t < horizon) {
      const n = this.notes[this.nextIdx++];
      const src = this.ctx.createBufferSource(), gain = this.ctx.createGain();
      src.buffer = this.bufFor(n); gain.gain.value = n.vel / 127;
      src.connect(gain); gain.connect(this.out!);
      src.start(this.startedAt + (n.t - this.base));
      this.live.add(src); src.onended = () => this.live.delete(src);
    }
    if (pos >= this.duration) {
      if (this.loop) { this.halt(); this.base = 0; this.play(); }
      else { this.halt(); this.base = 0; this.onEnd?.(); }
    }
  }
  private halt() {
    if (this.timer !== null) { clearInterval(this.timer); this.timer = null; }
    this.live.forEach((s) => { try { s.stop(); } catch {   } });
    this.live.clear();
    this.playing = false;
  }
  pause() { if (!this.playing) return; const p = this.position; this.halt(); this.base = p; }
  stop() { this.halt(); this.base = 0; }
  seek(sec: number) {
    const was = this.playing;
    this.halt();
    this.base = Math.max(0, Math.min(sec, Math.max(0, this.duration - 0.001)));
    if (was) this.play();
  }
  close() { this.closed = true; this.halt(); void this.ctx?.close(); this.ctx = null; }
}
