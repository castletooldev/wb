"use client"
import { useRef, useState, type KeyboardEvent } from "react"
import { Button } from "@/components/ui/button"
import { useHighlightedCode } from "@/hooks/use-highlighted-code"
import { CodeBlock, CodeBlockActions, CodeBlockContent, CodeBlockCopyButton, CodeBlockHeader, CodeBlockLine, CodeBlockTitle } from "@/components/ui/code-block"

function Svg({kind}:{kind:"wrap"|"download"|"file"|"reset"}){
  const paths={
    wrap:<><path d="M4 6h16M4 10h16M4 14h10"/><path d="M14 18h3a3 3 0 0 0 0-6h-1"/><path d="m14 16 2 2-2 2"/></>,
    download:<><path d="M12 3v12m-4-4 4 4 4-4"/><path d="M5 17v3h14v-3"/></>,
    file:<><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M13 2v7h7"/></>,
    reset:<><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 3v6h6"/></>
  }
  return <svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none" aria-hidden="true">{paths[kind]}</svg>
}
const iconBtn = "inline-flex h-8 w-8 items-center justify-center rounded-lg p-0 text-zinc-300 hover:text-white"
function download(value:string,filename:string){
  const url=URL.createObjectURL(new Blob([value],{type:"text/x-python;charset=utf-8"}))
  const a=document.createElement("a");a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove()
  window.setTimeout(()=>URL.revokeObjectURL(url),1000)
}
export function EditableCodeBlock({value,onChange,disabled=false,onReset,title="compressor.py"}:{value:string;onChange:(v:string)=>void;disabled?:boolean;onReset?:()=>void;title?:string}){
  const [wrap,setWrap]=useState(false)
  const lines=useHighlightedCode(value,"python")
  const editor=useRef<HTMLTextAreaElement>(null)
  const syntax=useRef<HTMLDivElement>(null)
  const onKeyDown=(e:KeyboardEvent<HTMLTextAreaElement>)=>{
    if(e.key!=="Tab")return
    e.preventDefault()
    const node=e.currentTarget,start=node.selectionStart,end=node.selectionEnd
    onChange(value.slice(0,start)+"    "+value.slice(end))
    requestAnimationFrame(()=>{node.selectionStart=node.selectionEnd=start+4})
  }
  const sync=()=>{
    const a=editor.current,b=syntax.current?.querySelector("[data-slot='code-block-content']") as HTMLElement|null
    if(a&&b){b.scrollTop=a.scrollTop;b.scrollLeft=a.scrollLeft}
  }
  return <CodeBlock className="ctw-python-codeblock" dir="ltr">
    <CodeBlockHeader>
      <CodeBlockTitle><Svg kind="file"/>{title}<span className="ml-1 text-[10px] font-normal text-zinc-500">Python</span></CodeBlockTitle>
      <CodeBlockActions>
        <Button type="button" variant="ghost" className={iconBtn} aria-label="Wrap lines" aria-pressed={wrap} title="Wrap lines" onClick={()=>setWrap(!wrap)}><Svg kind="wrap"/></Button>
        {onReset&&<Button type="button" variant="ghost" disabled={disabled} className={iconBtn} aria-label="Restore default script" title="Restore default script" onClick={onReset}><Svg kind="reset"/></Button>}
        <Button type="button" variant="ghost" className={iconBtn} aria-label="Download script" title="Download script" onClick={()=>download(value,title)}><Svg kind="download"/></Button>
        <CodeBlockCopyButton value={value}/>
      </CodeBlockActions>
    </CodeBlockHeader>
    <div className="ctw-code-edit-container relative h-[min(50vh,330px)] min-h-[230px] overflow-hidden" ref={syntax}>
      <CodeBlockContent aria-hidden="true" tabIndex={-1} wrap={wrap} lineNumbers
        className="ctw-code-highlight pointer-events-none absolute inset-0 m-0 h-full w-full select-none overflow-hidden p-3 text-[12px] leading-[20px]">
        {lines.map((line,index)=><CodeBlockLine key={index}>{line}</CodeBlockLine>)}
      </CodeBlockContent>
      <textarea ref={editor} value={value} disabled={disabled} onChange={e=>onChange(e.target.value)}
        onScroll={sync} onKeyDown={onKeyDown} spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off"
        wrap={wrap?"soft":"off"} aria-label="Editable Python compressor script"
        className="ctw-code-input absolute inset-0 m-0 h-full w-full resize-none overflow-auto rounded-none border-0 bg-transparent p-3 pl-[50px] font-mono text-[12px] leading-[20px] text-transparent caret-white outline-none focus:ring-0 disabled:opacity-60"/>
    </div>
    <div className="border-t border-zinc-800 px-3 py-1.5 text-[11px] text-zinc-500">Editable Python · {value.split("\n").length} lines · Tab inserts spaces</div>
  </CodeBlock>
}
