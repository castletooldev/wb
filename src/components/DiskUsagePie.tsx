import { useEffect, useRef } from "react";

type Piece = { label: string; value: number; top: [number, number, number]; side: [number, number, number] };
const TWO_PI = Math.PI * 2;
const format = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(2)} MB` : `${(n / 1024).toFixed(1)} KB`;
const VS = `
attribute vec3 aPosition;
attribute vec3 aNormal;
attribute vec3 aColor;
uniform mat4 uMvp;
varying vec3 vNormal;
varying vec3 vColor;
void main() {
  gl_Position = uMvp * vec4(aPosition, 1.0);
  vNormal = aNormal;
  vColor = aColor;
}`;
const FS = `
precision mediump float;
varying vec3 vNormal;
varying vec3 vColor;
void main() {
  // Flat cel-colored materials: top and sides use their own solid palette.
  gl_FragColor = vec4(vColor, 1.0);
}`;
function shader(gl: WebGLRenderingContext, type: number, source: string) {
  const s = gl.createShader(type);
  if (!s) throw new Error("Could not create a WebGL shader");
  gl.shaderSource(s, source);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const error = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error(error || "WebGL shader compilation failed");
  }
  return s;
}
function projection(aspect: number) {
  const f = 1 / Math.tan(27 * Math.PI / 180);
  const near = 0.1, far = 30;
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]);
}
function multiply(a: Float32Array, b: Float32Array) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let sum = 0;
    for (let k = 0; k < 4; k++) sum += a[k * 4 + r] * b[c * 4 + k];
    out[c * 4 + r] = sum;
  }
  return out;
}
function view(angle: number) {
  const eye: [number, number, number] = [Math.sin(angle) * 0.4, 3.15, 4.5];
  const target: [number, number, number] = [0, -0.08, 0];
  const norm = (a: number[]) => {
    const l = Math.hypot(...a) || 1;
    return a.map(x => x / l);
  };
  const cross = (a: number[], b: number[]) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const dot = (a: number[], b: number[]) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const z = norm(eye.map((e, i) => e - target[i]));
  const x = norm(cross([0,1,0], z));
  const y = cross(z, x);
  return new Float32Array([
    x[0],y[0],z[0],0,
    x[1],y[1],z[1],0,
    x[2],y[2],z[2],0,
    -dot(x,eye),-dot(y,eye),-dot(z,eye),1
  ]);
}
function mesh(pieces: Piece[], progress: number): Float32Array {
  const v: number[] = [];
  const height = 0.72;
  const add = (p: number[], n: number[], color: number[]) => v.push(...p, ...n, ...color);
  const tri = (a: number[], b: number[], c: number[], n: number[], color: number[]) => { add(a, n, color); add(b, n, color); add(c, n, color); };
  const pos = (angle: number, y: number) => [Math.cos(angle) * 1.62, y, Math.sin(angle) * 1.62];
  const center = (y: number) => [0, y, 0];
  const total = pieces.reduce((n, s) => n + s.value, 0);
  let cursor = -Math.PI / 2;
  for (const piece of pieces) {
    const width = total ? piece.value / total * TWO_PI : 0;
    const end = cursor + Math.min(width, Math.max(0, progress * TWO_PI - (cursor + Math.PI / 2)));
    if (end - cursor > 0.0001) {
      const steps = Math.max(2, Math.ceil((end - cursor) / (Math.PI / 80)));
      for (let i = 0; i < steps; i++) {
        const a = cursor + (end - cursor) * i / steps, b = cursor + (end - cursor) * (i + 1) / steps;
        tri(center(0), pos(b, 0), pos(a, 0), [0, 1, 0], piece.top);
        tri(center(-height), pos(a, -height), pos(b, -height), [0, -1, 0], piece.side);
        const normal = [Math.cos((a + b) / 2), 0, Math.sin((a + b) / 2)];
        tri(pos(a, 0), pos(b, 0), pos(a, -height), normal, piece.side);
        tri(pos(b, 0), pos(b, -height), pos(a, -height), normal, piece.side);
      }
      const startNormal = [Math.sin(cursor), 0, -Math.cos(cursor)];
      const endNormal = [-Math.sin(end), 0, Math.cos(end)];
      tri(center(0), pos(cursor, 0), center(-height), startNormal, piece.side);
      tri(pos(cursor, 0), pos(cursor, -height), center(-height), startNormal, piece.side);
      tri(center(0), center(-height), pos(end, 0), endNormal, piece.side);
      tri(pos(end, 0), center(-height), pos(end, -height), endNormal, piece.side);
    }
    cursor += width;
  }
  return new Float32Array(v);
}
export function DiskUsagePie({ pngBytes, otherBytes }: { pngBytes: number; otherBytes: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const png = Math.max(0, pngBytes || 0), other = Math.max(0, otherBytes || 0), total = png + other;
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const gl = el.getContext("webgl", { alpha: true, antialias: true, premultipliedAlpha: false });
    if (!gl) return;
    let program: WebGLProgram | null = null, buffer: WebGLBuffer | null = null, raf = 0;
    try {
      const vs = shader(gl, gl.VERTEX_SHADER, VS), fs = shader(gl, gl.FRAGMENT_SHADER, FS);
      program = gl.createProgram();
      if (!program) return;
      gl.attachShader(program, vs); gl.attachShader(program, fs); gl.linkProgram(program);
      gl.deleteShader(vs); gl.deleteShader(fs);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "WebGL link failed");
      buffer = gl.createBuffer();
      if (!buffer) return;
      const attribute = (name: string, offset: number) => {
        const location = gl.getAttribLocation(program!, name);
        if (location < 0) return;
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, 3, gl.FLOAT, false, 36, offset);
      };
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      attribute("aPosition", 0); attribute("aNormal", 12); attribute("aColor", 24);
      const location = gl.getUniformLocation(program, "uMvp");
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.clearColor(0, 0, 0, 0);
      const pieces: Piece[] = [
        { label: "Embedded PNGs", value: png, top: [0.98, 0.78, 0.23], side: [0.88, 0.55, 0.08] },
        { label: "Other scene data", value: other, top: [0.30, 0.61, 0.87], side: [0.14, 0.40, 0.68] },
      ];
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      let start = 0;
      const frame = (time: number) => {
        if (!start) start = time;
        const elapsed = time - start;
        const progress = reduce ? 1 : Math.min(1, elapsed / 1100);
        const eased = 1 - Math.pow(1 - progress, 3);
        const pixels = Math.min(window.devicePixelRatio || 1, 2);
        const width = Math.max(1, Math.round(el.clientWidth * pixels));
        const height = Math.max(1, Math.round(el.clientHeight * pixels));
        if (el.width !== width || el.height !== height) { el.width = width; el.height = height; }
        gl.viewport(0, 0, width, height);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        if (total > 0) {
          const data = mesh(pieces, eased);
          gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
          const orbit = 0.18;
          gl.uniformMatrix4fv(location, false, multiply(projection(width / height), view(orbit)));
          gl.drawArrays(gl.TRIANGLES, 0, data.length / 9);
        }
        if (progress < 1) raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    } catch (e) {
      console.error("Disk usage WebGL rendering failed", e);
    }
    return () => {
      cancelAnimationFrame(raf);
      if (buffer) gl.deleteBuffer(buffer);
      if (program) gl.deleteProgram(program);
    };
  }, [png, other, total]);
  return <section className="rounded-xl border border-zinc-700 bg-[#171717] p-3" aria-label="Disk space breakdown">
    <div className="flex items-center justify-between gap-2"><strong className="text-sm">Disk space breakdown</strong><span className="text-xs text-zinc-400">{format(total)}</span></div>
    <canvas ref={canvas} width={680} height={420} className="mx-auto block aspect-[340/210] w-full max-w-[420px]" role="img" aria-label={`3D pie chart: embedded PNGs ${format(png)}, other scene data ${format(other)}`} />
    <div className="mt-1 flex flex-wrap gap-x-5 gap-y-2 text-xs">
      <div className="flex items-center gap-2"><span className="inline-block h-3 w-3 border border-zinc-600 bg-[#f4c847]" />Embedded PNGs: {format(png)}</div>
      <div className="flex items-center gap-2"><span className="inline-block h-3 w-3 border border-zinc-600 bg-[#559ed9]" />Other scene data: {format(other)}</div>
    </div>
    <p className="mt-2 text-xs text-zinc-500">Estimated scene JSON bytes. Hosted audio files aren't included.</p>
  </section>;
}
