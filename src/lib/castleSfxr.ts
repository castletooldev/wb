export interface CastleSfxrVoice {
  wave?: string; attack?: number; release?: number; amp?: number;
  rate?: number; shift?: number; vol?: number;
  params?: Record<string, any>;
}

type SfxrParameters = {
  waveType: number; baseFreq: number; freqLimit: number; freqRamp: number; freqDramp: number;
  duty: number; dutyRamp: number; vibStrength: number; vibSpeed: number;
  attack: number; sustain: number; decay: number; punch: number;
  lpfFreq: number; lpfRamp: number; lpfResonance: number; hpfFreq: number; hpfRamp: number;
  phaserOffset: number; phaserRamp: number; repeatSpeed: number; arpSpeed: number; arpMod: number;
  masterVol: number; soundVol: number;
};

const limit = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const safe = (v: unknown, fallback: number) => Number.isFinite(Number(v)) ? Number(v) : fallback;
const defaults = (): SfxrParameters => ({
  waveType: 0, baseFreq: 0.3, freqLimit: 0, freqRamp: 0, freqDramp: 0,
  duty: 0, dutyRamp: 0, vibStrength: 0, vibSpeed: 0,
  attack: 0, sustain: 0.3, decay: 0.4, punch: 0,
  lpfFreq: 1, lpfRamp: 0, lpfResonance: 0, hpfFreq: 0, hpfRamp: 0,
  phaserOffset: 0, phaserRamp: 0, repeatSpeed: 0, arpSpeed: 0, arpMod: 0,
  masterVol: 0.05, soundVol: 0.5,
});

class Well512 {
  private state = new Uint32Array(16);
  private index = 0;
  constructor(seed = 0x792352) {
    for (let i = 0; i < 16; i++) this.state[i] = (seed * (i + 1) + i) >>> 0;
  }
  rand(): number {
    let a = this.state[this.index], c = this.state[(this.index + 13) & 15];
    const b = (a ^ c ^ (a << 16) ^ (c << 15)) >>> 0;
    c = (this.state[(this.index + 9) & 15] ^ (this.state[(this.index + 9) & 15] >>> 11)) >>> 0;
    a = this.state[this.index] = (b ^ c) >>> 0;
    const d = (a ^ ((a << 5) & 0xda442d24)) >>> 0;
    this.index = (this.index + 15) & 15;
    a = this.state[this.index];
    this.state[this.index] = (a ^ b ^ d ^ (a << 2) ^ (b << 18) ^ (c << 28)) >>> 0;
    return this.state[this.index];
  }
  fract() { return (this.rand() % 10001) / 10000; }
}

export function renderSfxr(p: SfxrParameters, sr: number, seconds: number, fadeOut = false): Float32Array {
  const samples = Math.max(1, Math.round(Math.max(0.012, seconds) * sr));
  const out = new Float32Array(samples), rng = new Well512();
  const noise = new Float32Array(32), phaser = new Float32Array(1024);
  let phase = 0, repTime = 0, arpTime = 0;
  let fperiod = 0, fmaxperiod = 0, fslide = 0, fdslide = 0, arpMod = 0, arpLimit = 0, repLimit = 0;
  let squareDuty = 0, squareSlide = 0, fltp = 0, fltdp = 0, fltw = 0, fltwD = 0, fltdmp = 0;
  let fltphp = 0, flthp = 0, flthpD = 0, vibPhase = 0, vibSpeed = 0, vibAmp = 0;
  let envStage = 0, envTime = 0, envVol = 0, fphase = 0, fdphase = 0, ipp = 0;
  let envLength: [number, number, number] = [0,0,0];
  const reset = (restart: boolean) => {
    if (!restart) phase = 0;
    fperiod = 100 / (p.baseFreq * p.baseFreq + 0.001);
    fmaxperiod = 100 / (p.freqLimit * p.freqLimit + 0.001);
    fslide = 1 - Math.pow(p.freqRamp, 3) * 0.01;
    fdslide = -Math.pow(p.freqDramp, 3) * 0.000001;
    squareDuty = 0.5 - p.duty * 0.5;
    squareSlide = -p.dutyRamp * 0.00005;
    arpMod = p.arpMod >= 0 ? 1 - p.arpMod * p.arpMod * 0.9 : 1 + p.arpMod * p.arpMod * 10;
    arpTime = 0;
    arpLimit = p.arpSpeed === 1 ? 0 : Math.floor((1 - p.arpSpeed) ** 2 * 20000 + 32);
    if (restart) return;
    fltp = fltdp = fltphp = 0;
    fltw = p.lpfFreq ** 3 * 0.1;
    fltwD = 1 + p.lpfRamp * 0.0001;
    fltdmp = Math.min(0.8, 5 / (1 + p.lpfResonance ** 2 * 20) * (0.01 + fltw));
    flthp = p.hpfFreq ** 2 * 0.1;
    flthpD = 1 + p.hpfRamp * 0.0003;
    vibPhase = 0; vibSpeed = p.vibSpeed ** 2 * 0.01; vibAmp = p.vibStrength * 0.5;
    envStage = 0; envTime = 0; envVol = 0;
    envLength = [p.attack, p.sustain, p.decay].map(v => Math.floor(v * v * 100000)) as [number,number,number];
    fphase = p.phaserOffset ** 2 * 1020 * Math.sign(p.phaserOffset);
    fdphase = p.phaserRamp ** 2 * Math.sign(p.phaserRamp);
    ipp = 0; phaser.fill(0);
    for (let i = 0; i < 32; i++) noise[i] = rng.fract() * 2 - 1;
    repTime = 0;
    repLimit = p.repeatSpeed === 0 ? 0 : Math.floor((1 - p.repeatSpeed) ** 2 * 20000 + 32);
  };
  reset(false);
  for (let i = 0; i < samples; i++) {
    if (repLimit && ++repTime >= repLimit) { repTime = 0; reset(true); }
    if (arpLimit && ++arpTime >= arpLimit) { arpLimit = 0; fperiod *= arpMod; }
    fslide += fdslide;
    fperiod *= fslide;
    if (fperiod > fmaxperiod) { fperiod = fmaxperiod; if (p.freqLimit > 0) { out.fill(0, i); break; } }
    let rfperiod = fperiod;
    if (vibAmp > 0) { vibPhase += vibSpeed; rfperiod = fperiod * (1 + Math.sin(vibPhase) * vibAmp); }
    const period = Math.max(8, Math.floor(rfperiod));
    squareDuty = limit(squareDuty + squareSlide, 0, 0.5);
    ++envTime;
    if (envTime > envLength[envStage]) {
      envTime = 0;
      if (++envStage === 3) { out.fill(0, i); break; }
    }
    if (envStage === 0) envVol = envLength[0] ? envTime / envLength[0] : 0;
    else if (envStage === 1) envVol = envLength[1] ? 1 + (1 - envTime / envLength[1]) * 2 * p.punch : 0;
    else envVol = envLength[2] ? 1 - envTime / envLength[2] : 0;
    fphase += fdphase;
    const iphase = Math.min(1023, Math.abs(Math.trunc(fphase)));
    if (flthpD !== 0) flthp = limit(flthp * flthpD, 0.00001, 0.1);
    let sum = 0;
    for (let sub = 0; sub < 8; sub++) {
      let sample = 0;
      if (++phase >= period) {
        phase %= period;
        if (p.waveType === 3) for (let k = 0; k < 32; k++) noise[k] = rng.fract() * 2 - 1;
      }
      const fp = phase / period;
      switch (p.waveType) {
        case 0: sample = fp < squareDuty ? 0.5 : -0.5; break;
        case 1: sample = 1 - fp * 2; break;
        case 2: sample = Math.sin(fp * 2 * Math.PI); break;
        case 3: sample = noise[Math.min(31, Math.floor(phase * 32 / period))]; break;
      }
      const prev = fltp;
      fltw = limit(fltw * fltwD, 0, 0.1);
      if (p.lpfFreq !== 1) {
        fltdp += (sample - fltp) * fltw;
        fltdp -= fltdp * fltdmp;
      } else { fltp = sample; fltdp = 0; }
      fltp += fltdp;
      fltphp += fltp - prev;
      fltphp -= fltphp * flthp;
      sample = fltphp;
      phaser[ipp & 1023] = sample;
      sample += phaser[(ipp - iphase + 1024) & 1023];
      ipp = (ipp + 1) & 1023;
      sum += sample * envVol;
    }
    let value = (sum / 8) * p.masterVol * 2 * p.soundVol;
    if (fadeOut) value *= 1 - i / samples;
    out[i] = limit(value, -1, 1);
  }
  return out;
}

const WAVE: Record<string, number> = { square: 0, sawtooth: 1, sine: 2, noise: 3 };
export function castleSfxrTone(voice: CastleSfxrVoice, key: number, sr: number): Float32Array {
  const attack = limit(safe(voice.attack, 0), 0, 30);
  const release = limit(safe(voice.release, 0.3), 0, 30);
  const length = Math.max(0.05, attack + release);
  const hz = 440 * 2 ** ((key + safe(voice.shift, 0) - 12 - 69) / 12) * Math.max(0.01, safe(voice.rate, 1));
  const p = defaults();
  p.baseFreq = Math.sqrt(Math.max(0.000001, (100 * hz) / (sr * 8) - 0.001));
  p.waveType = WAVE[voice.wave || 'sine'] ?? 2;
  p.attack = attack; p.sustain = release; p.decay = 0;
  if (p.attack + p.sustain > 1) {
    const sc = 1 / (p.attack + p.sustain);
    p.attack *= sc; p.sustain *= sc;
  }
  p.soundVol *= limit(safe(voice.amp, 1) * safe(voice.vol, 1), 0, 4);
  return renderSfxr(p, sr, length, true);
}

export function castleSfxrDrum(voice: CastleSfxrVoice, key: number, sr: number): Float32Array {
  const definitions: Record<number, [string, string]> = {
    36: ['kick', 'useKick'], 37: ['loTom', 'useLoTom'], 38: ['hiTom', 'useHiTom'],
    39: ['snare', 'useSnare'], 40: ['clap', 'useClap'],
    41: ['closedHat', 'useClosedHat'], 42: ['openHat', 'useOpenHat'],
  };
  const chosen = definitions[Math.floor(key)];
  if (!chosen || voice.params?.[chosen[1]] === false) return new Float32Array(Math.round(sr * 0.05));
  const raw = voice.params?.[chosen[0]] || {};
  const v = (name: string, fallback: number) => safe(raw[name], fallback);
  const rate = 44100;
  const normFreq = (hz: number) => Math.sqrt(Math.max(0.000001, (100 * Math.max(0, hz)) / (rate * 8) - 0.001));
  const gain = limit(safe(voice.vol, 1), 0, 4);
  const hits: { sound: Float32Array; delay: number; volume: number }[] = [];
  const add = (p: SfxrParameters, delay = 0, volume = 1) => {
    const envSamples = 100000 * (p.attack * p.attack + p.sustain * p.sustain + p.decay * p.decay);
    const length = Math.max(0.04, Math.min(8, (envSamples + 10) / rate));
    hits.push({ sound: renderSfxr(p, rate, length), delay, volume });
  };
  if (key === 40) {
    const p = defaults();
    const freq = v('freq', 0.5);
    p.waveType = 3;
    p.baseFreq = 0.2 + 0.05 * freq;
    p.soundVol = 1.75 - 0.25 * freq;
    p.sustain = 0.025;
    p.decay = limit(v('decay', 0.3), 0.01, 2);
    p.punch = 0.8;
    p.lpfResonance = 0.75;
    p.lpfFreq = normFreq(80 + 50 * freq);
    p.hpfFreq = 0.28;
    p.hpfRamp = 0.1;
    p.phaserOffset = 0.1;
    p.phaserRamp = -0.05;
    for (const at of [0.01, 0.015, 0.02]) add(p, at, 0.8);
  } else if (key === 39) {
    const decay = limit(v('decay', 0.2), 0.01, 2);
    const freq = v('freq', 0.5), timbre = v('tambre', 0.5);
    const tonal = defaults();
    tonal.waveType = 2;
    tonal.soundVol = 1.5 - 0.25 * freq;
    tonal.baseFreq = normFreq(180 + 180 * freq);
    tonal.sustain = 0.05;
    tonal.decay = decay * 0.5;
    tonal.punch = 0.77;
    tonal.vibStrength = 0.66; tonal.vibSpeed = 0.1;
    tonal.lpfResonance = 0.66; tonal.lpfFreq = 0.1;
    tonal.hpfFreq = 0.18; tonal.hpfRamp = 0.06;
    add(tonal);
    const noise = defaults();
    noise.waveType = 3;
    noise.soundVol = 0.75 - 0.5 * decay;
    noise.baseFreq = 0.4 + 0.2 * freq;
    noise.sustain = 0.05;
    noise.decay = decay;
    noise.punch = 0.77;
    noise.vibStrength = 0.66; noise.vibSpeed = 0.1;
    noise.lpfResonance = 0.66; noise.lpfFreq = 0.1;
    noise.hpfFreq = 0.28; noise.hpfRamp = 0.06;
    noise.phaserOffset = timbre * 0.3;
    add(noise);
  } else if (key === 41 || key === 42) {
    const p = defaults();
    const body = limit(v('body', 0.1), 0, 1);
    p.waveType = 3;
    p.soundVol = 0.75;
    p.sustain = key === 41 ? 0 : 0.1;
    p.decay = limit(v('decay', 0.1), 0.01, 2);
    p.punch = 0.3;
    p.baseFreq = limit(v('freq', 0.9), 0.005, 1);
    p.lpfResonance = 0.6; p.lpfFreq = 0.96;
    p.hpfFreq = Math.pow(0.999, 1 - body) * Math.pow(0.75, body);
    p.hpfRamp = 0.2;
    add(p);
  } else if (key === 37 || key === 38) {
    const p = defaults();
    const f = limit(v('freq', 0.75), 0, 1);
    const hz = key === 38 ? 90 + 180 * f : 80 + 160 * f;
    p.waveType = 2;
    p.soundVol = 1.75 - 0.5 * f;
    p.baseFreq = normFreq(hz);
    p.lpfFreq = normFreq(2.5 * hz);
    p.sustain = 0.05;
    p.decay = limit(v('decay', 0.2), 0.01, 2);
    p.punch = 0.77;
    p.lpfResonance = 0.5;
    p.hpfFreq = 0.18; p.hpfRamp = 0.06;
    add(p);
  } else if (key === 36) {
    const p = defaults();
    const freq = limit(v('freq', 80), 30, 240);
    const sweep = limit(v('sweep', 0.6), 0, 1);
    p.waveType = 2;
    p.soundVol = 1.5;
    p.baseFreq = normFreq(freq);
    p.freqLimit = normFreq(Math.max(15, freq * (1 - sweep)));
    p.freqRamp = Math.min(-0.2, 2.5 * (p.freqLimit - p.baseFreq));
    p.sustain = 0;
    p.decay = limit(v('decay', 0.3), 0.01, 2);
    p.punch = 0.75;
    p.lpfResonance = 0.5;
    p.lpfFreq = 0.9;
    p.lpfRamp = -0.4;
    add(p);
    const snap = defaults();
    snap.waveType = 3;
    snap.soundVol = 0.2 + 0.2 * sweep;
    snap.sustain = 0;
    snap.decay = 0.04;
    snap.punch = 0.75;
    snap.lpfResonance = 0.5;
    snap.lpfFreq = Math.pow(0.1, 1 - sweep) * Math.pow(0.5, sweep);
    snap.lpfRamp = -0.8;
    add(snap);
  }
  const total = Math.max(1, ...hits.map(h => Math.ceil(h.delay * rate) + h.sound.length));
  const result = new Float32Array(total);
  for (const hit of hits) {
    const at = Math.round(hit.delay * rate);
    for (let i = 0; i < hit.sound.length; i++) result[at + i] += hit.sound[i] * hit.volume * gain;
  }
  for (let i = 0; i < total; i++) result[i] = limit(result[i], -1, 1);
  if (sr === rate) return result;
  const out = new Float32Array(Math.max(1, Math.ceil(total * sr / rate)));
  for (let i = 0; i < out.length; i++) {
    const pos = i * rate / sr, from = Math.min(total - 1, Math.floor(pos));
    const to = Math.min(total - 1, from + 1), frac = pos - from;
    out[i] = result[from] * (1 - frac) + result[to] * frac;
  }
  return out;
}

