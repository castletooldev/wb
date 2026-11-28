import { TopBar, BackButton } from "@/components/TopBar";
import { useState } from "react";

const topics = [
  {title:"How do I import an image, GIF, or video?", answer:["Open your deck, card, and blueprint, then enter the editor.","Select or add an Image layer. Choose the Media tool, then tap empty space to insert or an existing image to replace it.","Pick a file and review the preview. JPG/PNG imports as a single image; GIF/video can be converted to frames.","Confirm, then save your blueprint."]},
  {title:"Why did importing a file fail?",answer:["Only supported image, vector, and animation files can be imported into an image layer.","Fonts belong in a Text layer. A corrupt or unsupported file displays an error before conversion.","Very large GIFs and videos can use significant memory. Reduce the resolution or sample fewer frames if conversion stalls."]},
  {title:"How do I import an SVG?",answer:["Choose an SVG with the Media tool and check its preview.","Import it as an image to preserve its gradients, paths, fills, and text appearance.","SVG content is kept as an image object instead of splitting it into editable shapes."]},
  {title:"How do I add and place a blueprint?",answer:["Open a card, then choose Add blueprint.","Open your new blueprint, add drawing or behavior components, then save the card.","The blank blueprint includes default Layout/Body and Drawing components so Castle can position an actor created from it."]},
  {title:"How do I rename a blueprint?",answer:["Open a card and tap the three-dot menu beside the blueprint.","Choose Rename, enter its new title, then save."]},
  {title:"What happens when Android interrupts the file picker?",answer:["Your previously saved deck stays in browser storage.","If the browser reloads during file selection, reopen the editor and choose the file again. Android doesn't preserve an interrupted file selection."]},
  {title:"How do I use snapping?",answer:["Open the editor and tap the grid icon beside Redo.","Enable snapping and choose its spacing in pixels. You can disable it in the same panel."]},
  {title:"How do I save and export?",answer:["Save edits to your local deck before closing it.","For individual frames, use the PNG export option. For animation, use GIF or MP4 export.","Text and image layers can be flattened into Castle-compatible artwork when saving."]},
];
function Chevron({open}:{open:boolean}) {return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 transition-transform duration-200 ${open?"rotate-180":""}`}><path d="m6 15 6-6 6 6"/></svg>}
export function FaqPage({ onBack }: { onBack: () => void }) {
  const [expanded,setExpanded]=useState<number|null>(null);
  return <div className="h-full flex flex-col bg-black text-white" style={{paddingTop:"env(safe-area-inset-top)",paddingBottom:"env(safe-area-inset-bottom)"}}>
    <TopBar title="FAQ" left={<BackButton />} />
    <main className="min-h-0 flex-1 overflow-y-auto px-4 pb-12 pt-5">
      <div className="mx-auto max-w-2xl"><h2 className="mb-2 text-lg font-semibold">Frequently asked questions</h2><p className="mb-6 text-sm text-zinc-400">Help with editing, importing, saving, and Castle blueprints.</p>
      <div className="space-y-3">{topics.map((topic,i)=><section key={topic.title} className="overflow-hidden rounded-xl border border-zinc-700">
        <button type="button" aria-expanded={expanded===i} onClick={()=>setExpanded(expanded===i?null:i)} className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left text-sm font-semibold">
          <span>{topic.title}</span><Chevron open={expanded===i}/>
        </button>
        {expanded===i&&<div className="border-t border-zinc-800 px-5 py-4 text-sm leading-6 text-zinc-300"><ol className="list-decimal space-y-2 pl-4">{topic.answer.map((line,j)=><li key={j}>{line}</li>)}</ol></div>}
      </section>)}</div>
      <a href="https://castletool.github.io/requests/" target="_blank" rel="noopener noreferrer"
        className="mt-6 flex w-full items-center justify-center gap-3 rounded-lg border border-zinc-600 bg-zinc-900 px-4 py-4 text-center text-sm font-semibold text-white hover:bg-zinc-800">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>
        Community support
      </a></div>
    </main>
  </div>;
}
