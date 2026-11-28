"use client"
import * as React from "react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export function CodeBlock({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="code-block" className={cn("group/code-block relative flex w-full min-w-0 flex-col overflow-hidden rounded-xl border border-zinc-700 bg-[#0b0b0b]", className)} {...props}/>
}
export function CodeBlockHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="code-block-header" className={cn("flex min-w-0 shrink-0 items-center justify-between border-b border-zinc-800 px-2 py-1.5", className)} {...props}/>
}
export function CodeBlockTitle({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="code-block-title" className={cn("flex min-w-0 items-center gap-2 truncate px-2 text-xs font-medium text-zinc-300", className)} {...props}/>
}
export function CodeBlockActions({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="code-block-actions" className={cn("ml-auto flex shrink-0 items-center gap-1", className)} {...props}/>
}
function CopyIcon({ checked }: {checked:boolean}) {
  return checked ? <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m20 6-11 11-5-5"/></svg> :
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>
}
export function CodeBlockCopyButton({ value, className, onClick, ...props }: Omit<React.ComponentProps<typeof Button>, "children"> & {value:string}) {
  const [copied, setCopied] = React.useState(false)
  React.useEffect(() => { if (!copied) return; const id = window.setTimeout(() => setCopied(false), 1700); return () => window.clearTimeout(id) }, [copied])
  return <Button type="button" variant="ghost" aria-label={copied ? "Copied" : "Copy code"} title={copied ? "Copied" : "Copy code"}
    className={cn("flex h-8 w-8 items-center justify-center rounded-lg p-0 text-zinc-300", className)}
    onClick={async e => { onClick?.(e); try { await navigator.clipboard.writeText(value); setCopied(true) } catch { setCopied(false) } }} {...props}>
    <CopyIcon checked={copied}/><span className="sr-only" aria-live="polite">{copied ? "Copied" : ""}</span>
  </Button>
}
export function CodeBlockContent({ className, children, wrap = false, lineNumbers = false, ...props }: React.ComponentProps<"pre"> & {wrap?:boolean; lineNumbers?:boolean}) {
  return <pre data-slot="code-block-content" data-wrap={wrap||undefined} data-numbered={lineNumbers||undefined}
    dir="ltr" tabIndex={0} className={cn("min-h-0 min-w-0 overflow-auto font-mono text-[12px] leading-[20px] text-zinc-200 outline-none", wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre", className)} {...props}>
    <code data-slot="code-block-code" className={cn("block", wrap ? "min-w-0" : "min-w-max")}>{lineNumbers && typeof children === "string" ? children.replace(/\n$/, "").split("\n").map((line,i)=><CodeBlockLine key={i}>{line}</CodeBlockLine>) : children}</code>
  </pre>
}
export function CodeBlockLine({ className, variant="default", children, ...props }: React.ComponentProps<"span"> & {variant?:"default"|"added"|"removed"|"highlighted"}) {
  return <span data-slot="code-block-line" data-variant={variant} className={cn("block min-h-[20px]", className)} {...props}><span data-slot="code-block-line-content">{children === "" || children == null ? "\n" : children}</span></span>
}
