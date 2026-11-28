(function(){"use strict";const c="https://cdn.jsdelivr.net/pyodide/v0.28.3/full/";let n=null;async function i(){return n||(n=(async()=>await(await import("https://cdn.jsdelivr.net/pyodide/v0.28.3/full/pyodide.mjs")).loadPyodide({indexURL:c}))().catch(e=>{throw n=null,new Error("Couldn't load Pyodide from its CDN: "+String((e==null?void 0:e.message)||e))})),n}self.onmessage=async e=>{const{id:o,png:r,script:l}=e.data;let a="load",s=null;try{self.postMessage({id:o,progress:"Loading Python/WASM (first use may take a while)..."}),s=await i(),a="execute",self.postMessage({id:o,progress:"Running Python PNG optimizer..."}),s.globals.set("_ctw_source_b64",r),await s.runPythonAsync(`import base64
_ctw_png=base64.b64decode(_ctw_source_b64)
`+l+`
_ctw_result=optimize(_ctw_png)
if not isinstance(_ctw_result,(bytes,bytearray)): raise TypeError('optimize(png) must return bytes')
_ctw_out=base64.b64encode(_ctw_result).decode('ascii')
`);const t=String(s.globals.get("_ctw_out"));if(t.length>r.length*3+1e3)throw new Error("Python returned a PNG much larger than the input.");self.postMessage({id:o,output:t})}catch(t){self.postMessage({id:o,error:String((t==null?void 0:t.message)||t),phase:a})}finally{if(s)for(const t of["_ctw_source_b64","_ctw_png","_ctw_result","_ctw_out"])try{s.globals.delete(t)}catch{}}}})();
