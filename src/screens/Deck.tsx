import { FitSwatch, Minor } from "@/components/widgets";
import { cn } from "@/lib/utils";
import { useApp, requestNav } from "@/lib/store";
import { coverOf } from "@/components/CardBar";
import { validHex } from "@/lib/theme";
import { CI } from "@/components/widgets";
import { getSetting, toast } from "@/lib/store";
import { addLocalCard } from "@/lib/experimentalActions";

export function cardIds(rec: any): string[] {
  const ids: string[] = (rec.deck.cards || []).map((c: any) => c.cardId).filter(Boolean);
  for (const k of Object.keys(rec.cards).sort()) if (!ids.includes(k)) ids.push(k);
  return ids;
}

export function DeckBody({ deckId, selectedCardId }: { deckId: string; selectedCardId?: string | null }) {
  const app = useApp(), rec = app.local[deckId];
  if (!rec) return <div className="flex h-full items-center justify-center"><Minor size={13}>No cards</Minor></div>;
  if (rec.cauldron) return <div className="flex h-full items-center justify-center"><Minor size={13}>This deck uses cauldron</Minor></div>;    
  const ids = cardIds(rec);
  return (
    <div className="h-full overflow-auto p-3.5">
      {getSetting("experimental_mode") !== false && <button type="button"
        className="mb-5 inline-flex items-center gap-2 rounded-md bg-white px-5 py-3 text-base font-semibold text-black"
        onClick={() => void addLocalCard(deckId).then(cid => requestNav({cardId:cid,bpId:null})).catch(e => toast(String(e?.message || e),true))}>
        <CI name="add" size={22} color="#000"/> Add a card
      </button>}
      <div className="grid grid-cols-3 gap-x-3 gap-y-3.5">
        {ids.map((cid) => {
          const rc = rec.cards[cid], meta = rc?.meta || (rec.deck.cards || []).find((c: any) => c.cardId === cid) || {};
          return (
            <button key={cid} type="button" onClick={() => requestNav({ cardId: cid, bpId: null })} className={cn("flex min-w-0 flex-col items-start gap-1 rounded-xl text-left hover:bg-accent/60", selectedCardId === cid && "bg-accent")}>
              <FitSwatch bg={validHex(meta.backgroundColor)} cover={coverOf({ meta })} />
              <Minor size={10} className="line-clamp-2 w-full break-all text-center">{cid}</Minor>
            </button>
          );
        })}
      </div>
    </div>
  );
}
