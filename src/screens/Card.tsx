import { useEffect, useState, useRef } from "react";
import { CI, Minor, showDialog, TextAction, confirmDialog } from "@/components/widgets";
import { MINOR1, SEP } from "@/lib/theme";
import { useApp, nav, getSetting, toast } from "@/lib/store";
import { addLocalBlueprint, renameLocalBlueprint, duplicateLocalBlueprint, deleteLocalBlueprint, repairEmptyLocalBlueprints } from "@/lib/experimentalActions";
import { blueprintsOf, blueprintTitle } from "@/lib/ops";
import { frameCount, iconUrl, d2Of } from "@/lib/drawing";

export function BlueprintIcon({ bp, size = 48, holder = 52 }: { bp: any; size?: number; holder?: number }) {
  const d2 = d2Of(bp), has = !!d2 && frameCount(d2) > 0, [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (has) iconUrl(d2, 128).then((u) => { if (live) setUrl(u); }).catch(() => {});
    return () => { live = false; };
  }, [d2?.hash, has]);
  return (
    <div className="flex shrink-0 items-center justify-center" style={{ width: holder, height: holder }}>
      {has ? (url ? <img src={url} width={size} height={size} alt="" draggable={false} style={{ objectFit: "contain" }} /> : null) : <CI name="brick" size={holder === 52 ? 22 : 28} color={MINOR1} />}
    </div>
  );
}

export function CardBody({ deckId, cardId, selectedId, onOpen }: { deckId: string; cardId: string; selectedId?: string | null; onOpen?: (id: string) => void }) {
  const app = useApp(), rc = app.local[deckId]?.cards[cardId], bps = blueprintsOf(rc);
  const repaired = useRef(new Set<string>());
  useEffect(() => {
    const key = deckId + ":" + cardId;
    if (!rc || repaired.current.has(key)) return;
    repaired.current.add(key);
    void repairEmptyLocalBlueprints(deckId,cardId).catch(error => console.warn("Could not repair an empty blueprint",error));
  },[deckId,cardId,!!rc]);
  const experimental = getSetting("experimental_mode") !== false;
  const [menuBp,setMenuBp] = useState<string|null>(null);
  const create = async () => {
    try {
      const id = await addLocalBlueprint(deckId,cardId);
      if(id) (onOpen ? onOpen(id) : nav({bpId:id}));
    } catch(e:any) { toast(String(e?.message||e),true); }
  };
  useEffect(()=>{const close=(e:PointerEvent)=>{if(!(e.target as Element)?.closest?.('[data-ctw-menu]'))setMenuBp(null)};document.addEventListener('pointerdown',close);return()=>document.removeEventListener('pointerdown',close)},[]);
  const bpAction=(action:'duplicate'|'delete',id:string)=>{
    setMenuBp(null);
    if(action==='delete'){
      confirmDialog(
        'Delete blueprint',
        'Delete this blueprint? This cannot be undone after saving.',
        'Delete',
        () => deleteLocalBlueprint(deckId,cardId,id).then(
          () => undefined
        ).catch(e => toast(String(e?.message||e),true))
      );
      return;

    }else{
      void duplicateLocalBlueprint(deckId,cardId,id).then(newId=>{if(newId)(onOpen?onOpen(newId):nav({bpId:newId}))}).catch(e=>toast(String(e?.message||e),true));
    }
  };
  const rename = (entryId:string,current:string) => {
    const inputId = "ctw-rename-blueprint";
    showDialog("Rename blueprint", () => <input id={inputId} defaultValue={current} maxLength={140}
      className="w-full rounded-xl border border-zinc-600 bg-black p-3 text-white" autoFocus/>, {
      actions:(close) => <TextAction label="Rename" onClick={() => {
        const title = (document.getElementById(inputId) as HTMLInputElement | null)?.value || "";
        if(!title.trim()) {toast("Enter a name.",true);return;}
        close();void renameLocalBlueprint(deckId,cardId,entryId,title);
      }}/>
    });
  };
  return (
    <div className="h-full overflow-auto">
      {experimental && <button type="button" onClick={() => void create()}
        className="m-3.5 inline-flex items-center gap-2 rounded-md bg-white px-5 py-3 font-semibold text-black">
        <CI name="add" size={21} color="#000"/> Add blueprint
      </button>}
      {bps.map((bp: any) => (
        <div key={bp.entryId} role="button" tabIndex={0} onClick={() => (onOpen ? onOpen(bp.entryId) : nav({ bpId: bp.entryId }))}
          className="flex w-full items-center gap-3 border-b px-3.5 py-2 text-left hover:bg-accent active:bg-accent" style={{ borderColor: SEP, background: selectedId === bp.entryId ? "#1a1a1a" : undefined }}>
          <BlueprintIcon bp={bp} />
          <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{blueprintTitle(bp, bp.entryId)}</span>
          {experimental && <span data-ctw-menu="" className="relative inline-flex shrink-0">
            <span role="button" tabIndex={0} aria-label={`Actions for ${blueprintTitle(bp,bp.entryId)}`}
              className="flex h-10 w-10 items-center justify-center rounded-md hover:bg-zinc-800"
              onClick={e=>{e.stopPropagation();setMenuBp(menuBp===bp.entryId?null:bp.entryId)}}
              onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();setMenuBp(menuBp===bp.entryId?null:bp.entryId)}}}>
              <CI name="more" size={20}/>
            </span>
            {menuBp===bp.entryId && <span role="menu" className="ctw-blueprint-dropdown absolute right-0 top-10 z-50 flex w-44 flex-col rounded-lg border border-zinc-600 bg-zinc-950 p-1 shadow-none" onClick={e=>e.stopPropagation()}>
              <span role="menuitem" tabIndex={0} className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 text-sm hover:bg-zinc-800" onClick={()=>{setMenuBp(null);rename(bp.entryId,blueprintTitle(bp,bp.entryId))}}><CI name="pencil" size={18}/> Rename</span>
              <span role="menuitem" tabIndex={0} className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 text-sm hover:bg-zinc-800" onClick={()=>bpAction('duplicate',bp.entryId)}><CI name="copy" size={18}/> Duplicate</span>
              <span role="menuitem" tabIndex={0} className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 text-sm text-red-400 hover:bg-zinc-800" onClick={()=>bpAction('delete',bp.entryId)}><CI name="delete" size={18}/> Delete</span>
            </span>}
          </span>}
        </div>
      ))}
    </div>
  );
}
