const KEY = "ctw.pickerCheckpoint.v1";

export type PickerNav = {
  deckId: string | null;
  cardId: string | null;
  bpId: string | null;
  profile: boolean;
  editor?: boolean;
};

type Checkpoint = { nav: PickerNav; created: number };
let pickerAlive = false;

function safeNav(value: any): PickerNav | null {
  if (!value || typeof value !== "object") return null;
  return {
    deckId: typeof value.deckId === "string" ? value.deckId : null,
    cardId: typeof value.cardId === "string" ? value.cardId : null,
    bpId: typeof value.bpId === "string" ? value.bpId : null,
    profile: !!value.profile,
    editor: !!value.editor,
  };
}
function read(): Checkpoint | null {
  try {
    const text = sessionStorage.getItem(KEY) || localStorage.getItem(KEY);
    if (!text) return null;
    const value: Checkpoint = JSON.parse(text);
    const nav = safeNav(value?.nav);
    if (!nav || typeof value.created !== "number" || Date.now() - value.created > 24 * 60 * 60 * 1000) {
      clearFilePickerCheckpoint();
      return null;
    }
    return { nav, created: value.created };
  } catch { return null; }
}

export function beginFilePickerCheckpoint(nav: PickerNav) {
  const safe = safeNav(nav);
  if (!safe) return;
  const value = JSON.stringify({ nav: safe, created: Date.now() });
  pickerAlive = true;
  try { sessionStorage.setItem(KEY, value); } catch {   }
  try { localStorage.setItem(KEY, value); } catch {   }
}

export function clearFilePickerCheckpoint() {
  pickerAlive = false;
  try { sessionStorage.removeItem(KEY); } catch {   }
  try { localStorage.removeItem(KEY); } catch {   }
}

export function filePickerIsOpen() { return pickerAlive; }
export function recoverFilePickerNav(): PickerNav | null { return read()?.nav || null; }
export function interruptedPickerFor(deckId: string, cardId: string, bpId: string) {
  const nav = !pickerAlive && read()?.nav;
  return !!(nav && nav.editor && nav.deckId === deckId && nav.cardId === cardId && nav.bpId === bpId);
}
