import { beginFilePickerCheckpoint, clearFilePickerCheckpoint } from "./pickerRecovery";
import { get } from "./store";

export function pickFile(extensions: string[]): Promise<File | null> {
  return pickFiles(extensions, false).then((fs) => fs[0] || null);
}
export function pickFiles(extensions: string[], multiple = true): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = multiple;
    input.accept = extensions.map((e) => "." + e).join(",");
    input.style.display = "none";
    beginFilePickerCheckpoint(get().nav);
    let done = false;
    const finish = (f: File[]) => { if (!done) { done = true; clearFilePickerCheckpoint(); input.remove(); resolve(f); } };
    input.onchange = () => finish(Array.from(input.files || []));
    input.oncancel = () => finish([]);
    document.body.appendChild(input);
    try { input.click(); } catch { finish([]); }
  });
}
export function saveText(name: string, text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
export function saveBlob(name: string, blob: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
