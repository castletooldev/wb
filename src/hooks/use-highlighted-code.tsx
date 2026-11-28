"use client"
import { useMemo, type ReactNode } from "react"

const regex = /(#.*$|\b(?:False|None|True|and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield)\b|\b(?:bytes|bytearray|int|str|len|range|enumerate|zip|print|list|dict|set|tuple|Exception)\b|\b\d+(?:\.\d+)?\b|(?:[rbufRBUF]{0,2})(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'))/gm
function tokenize(line:string, i:number) {
  const out:ReactNode[]=[]; let pos=0,k=0
  regex.lastIndex=0
  for(const match of line.matchAll(regex)){
    const at=match.index ?? 0
    if(at>pos)out.push(line.slice(pos,at))
    const t=match[0]
    const cl=t.startsWith("#") ? "text-zinc-500" : /^['"rRbBuUfF]/.test(t) && (t.includes("'")||t.includes('"')) ? "text-emerald-300" : /^\d/.test(t) ? "text-amber-300" : /^(bytes|bytearray|int|str|len|range|enumerate|zip|print|list|dict|set|tuple|Exception)$/.test(t) ? "text-sky-300" : "text-violet-300"
    out.push(<span key={`${i}-${k++}`} className={cl}>{t}</span>)
    pos=at+t.length
  }
  if(pos<line.length)out.push(line.slice(pos))
  return out.length?out:" "
}
export function useHighlightedCode(code:string, language="python") {
  return useMemo(()=>{
    const lines=code.replace(/\n$/,"").split("\n")
    return language==="python" || language==="py" ? lines.map(tokenize) : lines.map(l=>l||" ")
  },[code,language])
}
