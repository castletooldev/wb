const CDN = "https://cdn.jsdelivr.net/pyodide/v0.28.3/full/";
let runtime: Promise<any> | null = null;

async function getPython(): Promise<any> {
  if (!runtime) {
    runtime = (async () => {
      const pkg: any = await import(/* @vite-ignore */ "https://cdn.jsdelivr.net/pyodide/v0.28.3/full/pyodide.mjs");
      return await pkg.loadPyodide({ indexURL: CDN });
    })().catch((e: any) => {
      runtime = null;
      throw new Error("Couldn't load Pyodide from its CDN: " + String(e?.message || e));
    });
  }
  return runtime;
}

self.onmessage = async (event: MessageEvent<{ id: number; png: string; script: string }>) => {
  const { id, png, script } = event.data;
  let phase: "load" | "execute" = "load";
  let py: any = null;
  try {
    (self as any).postMessage({ id, progress: "Loading Python/WASM (first use may take a while)..." });
    py = await getPython();
    phase = "execute";
    (self as any).postMessage({ id, progress: "Running Python PNG optimizer..." });
    py.globals.set("_ctw_source_b64", png);
    await py.runPythonAsync(
      "import base64\n_ctw_png=base64.b64decode(_ctw_source_b64)\n" +
      script +
      "\n_ctw_result=optimize(_ctw_png)\n" +
      "if not isinstance(_ctw_result,(bytes,bytearray)): raise TypeError('optimize(png) must return bytes')\n" +
      "_ctw_out=base64.b64encode(_ctw_result).decode('ascii')\n"
    );
    const output = String(py.globals.get("_ctw_out"));
    if (output.length > png.length * 3 + 1000)
      throw new Error("Python returned a PNG much larger than the input.");
    (self as any).postMessage({ id, output });
  } catch (e: any) {
    (self as any).postMessage({
      id,
      error: String(e?.message || e),
      phase
    });
  } finally {
    if (py) {
      for (const k of ["_ctw_source_b64", "_ctw_png", "_ctw_result", "_ctw_out"]) {
        try { py.globals.delete(k); } catch {   }
      }
    }
  }
};
