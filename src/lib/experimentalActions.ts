import { DB, type CardRec, type DeckRec } from "@/lib/db";
import { get, set, editQuick } from "@/lib/store";
import { uuid } from "@/lib/uuid";
import { libraryOf } from "@/lib/ops";

const chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_";
function makeCardId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => chars[b & 63]).join("");
}

export async function addLocalCard(deckId: string, name?: string): Promise<string> {
  const rec = get().local[deckId];
  if (!rec || rec.cauldron) throw new Error("This deck can't create cards here.");
  const original = Object.values(rec.cards)[0] as CardRec | undefined;
  if (!original?.scene?.snapshot) throw new Error("Open a card from this deck before creating another one.");
  const copy: DeckRec = structuredClone(rec);
  const cardId = makeCardId();
  const title = name?.trim() || `Card ${(copy.deck.cards?.length || 0) + 1}`;
  const meta = { cardId, title, backgroundColor: "#000000", sceneDataUrl: null };
  const scene = structuredClone(original.scene);
  const snap = scene.snapshot;
  snap.library = {};
  if (snap.actors !== undefined) snap.actors = Array.isArray(snap.actors) ? [] : {};
  if (snap.variables !== undefined) snap.variables = Array.isArray(snap.variables) ? [] : {};
  if (snap.sceneProperties) snap.sceneProperties.backgroundColor = { r: 0, g: 0, b: 0, a: 1 };
  const card: CardRec = { meta, scene, coverFileId: null, dirty: true };
  copy.cards[cardId] = card;
  copy.deck.cards = [...(copy.deck.cards || []), meta];
  copy.deck.initialCard ||= meta;
  await DB.put(copy);
  set({ local: { ...get().local, [deckId]: copy }, rev: get().rev + 1 });
  return cardId;
}

const ctwBlankBlueprintComponents = () => ({
  Body: {
    angle: 0, width: 0.98995000123978, bullet: false, height: 0.98995000123978,
    visible: true, bodyType: "static", disabled: false,
    fixtures: [{ shapeType: "polygon", points: [-5,-5,-5,5,5,5,5,-5] }],
    massData: [0,0,0,0], layerName: "main", widthScale: 0.1, heightScale: 0.1,
    editorBounds: { minX:-5,maxX:5,minY:-5,maxY:5 }
  },
  Tags: { disabled:false, tagsString:"" },
  Drawing2: {
    hash:"v2-179b77ab6e53e2309ff5399b95df146b", loop:false, playing:false, disabled:false,
    drawData: {
      color:[0.97265625,0.63671875,0.10546875,1],
      lineColor:[0.66037992589614,0.4,0.93333333333333,1],
      gridSize:0.71428571428571, scale:10, fillPixelsPerUnit:25.6,
      numTotalLayers:1, selectedFrame:1,
      layers:[{id:"layer1",title:"Layer 1",frames:[{
        isLinked:false,pathDataList:[],fillImageBounds:{minX:0,maxX:0,minY:0,maxY:0}
      }],isVisible:true}],version:3,
      framesBounds:[{minX:-5,maxX:5,minY:-5,maxY:5}],
      pathDataList:[],selectedLayerId:"layer1"
    },
    initialFrame:1,framesPerSecond:4,
    physicsBodyData: {
      scale:10,shapes:[{p1:{x:5,y:5},p2:{x:-5,y:-5},type:"rectangle"}],
      version:2,zeroShapesInV1:false
    }
  }
});

export async function repairEmptyLocalBlueprints(deckId: string, cardId: string): Promise<boolean> {
  const card = get().local[deckId]?.cards[cardId];
  if (!card) return false;
  const list = libraryOf(card);
  const broken = Object.values(list).filter((item: any) =>
    item?.entryType === "actorBlueprint" && item.actorBlueprint?.components &&
    Object.keys(item.actorBlueprint.components).length === 0
  );
  if (!broken.length) return false;
  return editQuick(deckId,cardId,(draft) => {
    for (const item of Object.values(libraryOf(draft)) as any[]) {
      if (item?.entryType === "actorBlueprint" && item.actorBlueprint?.components &&
          Object.keys(item.actorBlueprint.components).length === 0) {
        item.actorBlueprint.components = ctwBlankBlueprintComponents();
      }
    }
  });
}

export async function addLocalBlueprint(deckId: string, cardId: string, name = "New blueprint"): Promise<string | null> {
  const id = uuid();
  const ok = await editQuick(deckId, cardId, (card) => {
    if (!card.scene?.snapshot) throw new Error("Card scene isn't loaded.");
    card.scene.snapshot.library ||= {};
    const entries = libraryOf(card);
    entries[id] = {
      entryId: id,
      entryType: "actorBlueprint",
      title: name.trim() || "New blueprint",
      library: { blueprintAssetId: uuid() },
      actorBlueprint: { components: ctwBlankBlueprintComponents() },
    };
  });
  return ok ? id : null;
}

export async function renameLocalBlueprint(deckId: string, cardId: string, entryId: string, name: string): Promise<boolean> {
  const title = name.trim();
  if (!title) throw new Error("Enter a blueprint title.");
  return editQuick(deckId, cardId, card => {
    const bp = libraryOf(card)[entryId];
    if (!bp) throw new Error("Blueprint no longer exists.");
    bp.title = title;
  });
}

export async function duplicateLocalBlueprint(deckId:string,cardId:string,entryId:string):Promise<string|null>{
  const newId=uuid();
  const ok=await editQuick(deckId,cardId,card=>{
    const entries=libraryOf(card),src=entries[entryId];
    if(!src)throw new Error("Blueprint not found.");
    const copy=structuredClone(src);
    copy.entryId=newId;copy.title=(src.title||"Blueprint")+" copy";
    copy.library={...(copy.library||{}),blueprintAssetId:uuid()};
    entries[newId]=copy;
  });
  return ok?newId:null;
}
export async function deleteLocalBlueprint(deckId:string,cardId:string,entryId:string):Promise<boolean>{
  return editQuick(deckId,cardId,card=>{
    const scene=card.scene?.snapshot,entries=libraryOf(card);
    if(!entries[entryId])throw new Error("Blueprint not found.");
    if(JSON.stringify(scene?.actors||{}).includes(entryId))throw new Error("Remove instances of this blueprint from the card before deleting it.");
    delete entries[entryId];
  });
}
