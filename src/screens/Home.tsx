import { useEffect, useRef, useState } from "react";
import { FitSwatch, Minor, PillButton, Spinner, confirmDialog, showDialog } from "@/components/widgets";
import { Input } from "@/components/ui/input";
import { MAJOR, MINOR1, SEP, timestamp, validHex } from "@/lib/theme";
import { TABS, useApp, setSetting, refreshProfile, refreshGlobal, loadMoreGlobal, openDeck, deleteDeck, deckHasUnsaved, cloneRef, toast, cancelAllTasks, get, signedIn } from "@/lib/store";

interface DeckItem { deckId: string; title: string; caption: string; visibility: string; lastModified: any; playCount: number; bg: string; cover: string; local: boolean }
const coverOf = (c: any) => { const i = c?.backgroundImage; return i && typeof i === "object" ? i.smallUrl || i.url || "" : ""; };

export function tabDecks(tab: string): DeckItem[] {
  const s = get(), local = new Map<string, DeckItem>();
  for (const rec of Object.values(s.local)) {
    const d = rec.deck, initial = d.initialCard || {};
    local.set(rec.deckId, { deckId: rec.deckId, title: (d.title || "").trim(), caption: String(d.caption || "").split(/\s+/).join(" "), visibility: String(d.visibility || "").toLowerCase(), lastModified: d.lastModified, playCount: d.playCount || 0, bg: validHex(initial.backgroundColor), cover: coverOf(initial), local: true });
  }
  const remote: DeckItem[] = s.globalDecks.filter((d: any) => !local.has(d.deckId)).map((d: any) => ({
    deckId: d.deckId, title: d.title === "(untitled)" ? "" : (d.title || "").trim(), caption: String(d.caption || "").split(/\s+/).join(" "), visibility: String(d.visibility || "").toLowerCase(),
    lastModified: d.lastModified, playCount: d.playCount || 0, bg: validHex(d.initialCard?.backgroundColor ?? d.bg), cover: coverOf(d.initialCard) || d.cover || "", local: false,
  }));
  let items: DeckItem[];
  if (tab === "LOCAL") items = [...local.values()];
  else if (tab === "GLOBAL") items = remote;
  else {
    items = [...local.values(), ...remote];
    if (["PUBLIC", "UNLISTED", "PRIVATE"].includes(tab)) items = items.filter((i) => i.visibility === tab.toLowerCase());
  }
  return items.sort((a, b) => timestamp(b.lastModified) - timestamp(a.lastModified));
}

export function askDeleteDeck(deckId: string, name: string) {
  const unsaved = deckHasUnsaved(get().local[deckId]);
  confirmDialog(`Delete "${name}"?`, "Only the copy on this device is removed." + (unsaved ? " Unsaved changes will be lost." : ""), "Delete", () => deleteDeck(deckId));
}

export function cloneDialog() {
  const Body = ({ close }: { close: () => void }) => {
    const [v, setV] = useState("");
    const go = async () => { if (!v) return; const rec = await cloneRef(v); if (rec) { close(); toast("Deck cloned."); } };
    return (
      <div className="flex flex-col gap-3" style={{ width: 280 }}>
        <Input autoFocus placeholder="Deck ID or link" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void go(); }} />
        <PillButton label="Clone" filled width={280} onClick={() => void go()} />
      </div>
    );
  };
  showDialog("Clone a deck", (close) => <Body close={close} />, { onClose: cancelAllTasks });
}

function DeckTile({ d, selected, onOpen }: { d: DeckItem; selected?: boolean; onOpen: () => void }) {
  const title = d.title || "Untitled";
  const timer = useRef<number | null>(null), fired = useRef(false);
  const startPress = () => {
    fired.current = false;
    if (!d.local) return;
    timer.current = window.setTimeout(() => { fired.current = true; askDeleteDeck(d.deckId, title); }, 550);
  };
  const endPress = () => { if (timer.current !== null) window.clearTimeout(timer.current); timer.current = null; };
  useEffect(() => endPress, []);
  return (
    <button type="button" aria-label={`Open ${title}`} onClick={() => { if (!fired.current) onOpen(); }}
      onPointerDown={startPress} onPointerUp={endPress} onPointerLeave={endPress} onPointerCancel={endPress}
      onContextMenu={(e) => { if (d.local) { e.preventDefault(); askDeleteDeck(d.deckId, title); } }}
      className="flex min-w-0 select-none flex-col gap-1.5 rounded-xl p-1 text-center outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-white active:bg-accent/50"
      style={{ background: selected ? "#1a1a1a" : undefined, WebkitTouchCallout: "none" }}>
      <FitSwatch bg={d.bg} cover={d.cover} />
      <span className="line-clamp-2 w-full break-words text-[13px] font-medium leading-[18px]">{title}</span>
    </button>
  );
}

export function HomeBody({ selectedDeckId }: { selectedDeckId?: string | null }) {
  const app = useApp(), [busy, setBusy] = useState(false), scroller = useRef<HTMLDivElement>(null), pull = useRef<{ y: number; dist: number } | null>(null);
  useEffect(() => { void refreshGlobal(); }, []);
  const items = tabDecks(app.tab), signed = signedIn();
  const canLoadMore = signed && app.tab !== "LOCAL" && app.globalMore && !app.globalLoading;
  const maybeMore = () => {
    const el = scroller.current;
    if (canLoadMore && el && el.scrollHeight - el.scrollTop - el.clientHeight < 320) void loadMoreGlobal();
  };
  useEffect(maybeMore, [canLoadMore, items.length, app.tab]);
  const refresh = async () => {
    if (busy) return;
    setBusy(true);
    if (signed) { await refreshProfile(); if (!(await refreshGlobal(true)) && !get().online) toast("No Wi-Fi.", true); }
    setBusy(false);
  };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0">
        {TABS.map((t) => {
          const sel = t === app.tab;
          return <button key={t} type="button" onClick={() => setSetting("tab", t)} className="flex-1 whitespace-nowrap px-px py-2.5 text-center text-[11px] hover:bg-accent/50"
            style={{ color: sel ? MAJOR : MINOR1, fontWeight: sel ? 700 : 400, borderBottom: `${sel ? 2 : 1}px solid ${sel ? MAJOR : SEP}` }}>{t}</button>;
        })}
      </div>
      {busy && <div className="flex h-9 shrink-0 items-center justify-center"><Spinner size={20} /></div>}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto" onScroll={maybeMore}
        onTouchStart={(e) => { if ((scroller.current?.scrollTop || 0) <= 0) pull.current = { y: e.touches[0].clientY, dist: 0 }; }}
        onTouchMove={(e) => { const p = pull.current; if (!p) return; p.dist = e.touches[0].clientY - p.y; if (p.dist >= 80) { pull.current = null; void refresh(); } }}
        onTouchEnd={() => { pull.current = null; }}>
        {items.length ? <>
          <div className="grid grid-cols-3 gap-x-2 gap-y-4 p-2.5 sm:grid-cols-4 lg:grid-cols-3">
            {items.map((d) => <DeckTile key={d.deckId} d={d} selected={selectedDeckId === d.deckId} onOpen={() => void openDeck(d.deckId)} />)}
          </div>
          {app.globalLoading && app.tab !== "LOCAL" && <div className="flex h-9 items-center justify-center"><Spinner size={20} /></div>}
        </>
          : <div className="flex h-[200px] items-center justify-center"><Minor size={13}>{signed ? "No decks" : "You are not signed in"}</Minor></div>}
      </div>
    </div>
  );
}
