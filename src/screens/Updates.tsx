import { useState } from 'react';
import { nav } from '@/lib/store';

const modules = import.meta.glob('../content/updates/*.md', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;

type Post = {
  slug: string; title: string; date: string; author: string; thumbnail: string;
  thumbnailMode: string; thumbnailSvg: string; thumbnailHtml: string;
  background: string; accent: string; body: string;
};
function parsePost(slug: string, content: string): Post | null {
  const front = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?/.exec(content);
  const metadata: Record<string,string> = {};
  if (front) {
    const lines=front[1].replace(/\r/g,'').split('\n');
    for (let i=0;i<lines.length;i++) {
      const match=/^([a-zA-Z_][\w-]*):\s*(.*?)\s*$/.exec(lines[i]);
      if (!match) continue;
      const key=match[1].toLowerCase(), val=match[2];
      if (val==='|' || val==='|-') {
        const block:string[]=[];
        while(i+1<lines.length && (lines[i+1].startsWith('  ') || !lines[i+1].trim())) {
          i++; block.push(lines[i].startsWith('  ')?lines[i].slice(2):lines[i]);
        }
        metadata[key]=block.join('\n').trim();
      } else metadata[key]=val.replace(/^['"]|['"]$/g,'');
    }
  }
  if (metadata.draft==='true'||metadata.draft==='yes') return null;
  return {
    slug,title:metadata.title||slug,date:metadata.date||'',author:metadata.author||'Castletool Team',
    thumbnail:metadata.thumbnail||'',thumbnailMode:(metadata.thumbnailmode||'auto').toLowerCase(),
    thumbnailSvg:metadata.thumbnailsvg||'',thumbnailHtml:metadata.thumbnailhtml||'',
    background:metadata.background||'#251215',accent:metadata.accent||'#ce6374',
    body:content.slice(front?.[0].length||0)
  };
}
const posts = Object.entries(modules).map(([key, value]) => parsePost(key.split('/').pop()?.replace(/\.md$/, '') || key, String(value))).filter((p): p is Post => !!p).sort((a,b) => b.date.localeCompare(a.date));

const safeUrl = (s: string) => /^(https:\/\/|http:\/\/|\/|\.\/|#)/.test(s) ? s : '#';
function inline(source: string): React.ReactNode[] {
  const result: React.ReactNode[] = [];
  const pattern = /(!?\[[^\]]+\]\([^)]+\)|\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`|:warning:|:error:)/g;
  let last = 0;
  for (const match of source.matchAll(pattern)) {
    if (match.index > last) result.push(source.slice(last, match.index));
    const token = match[0], key = match.index;
    if (token.startsWith('![')) {
      const m = /^!\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (m) result.push(<img key={key} src={safeUrl(m[2])} alt={m[1]} className="my-2 max-w-full rounded-lg" loading="lazy" />);
    } else if (token.startsWith('[')) {
      const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (m) result.push(<a key={key} href={safeUrl(m[2])} className="underline underline-offset-4" rel="noopener noreferrer" target="_blank">{m[1]}</a>);
    } else if (token.startsWith('**')) result.push(<strong key={key}>{token.slice(2,-2)}</strong>);
    else if (token.startsWith('*')) result.push(<em key={key}>{token.slice(1,-1)}</em>);
    else if (token.startsWith('`')) result.push(<code key={key} className="rounded bg-zinc-800 px-1">{token.slice(1,-1)}</code>);
    else if (token === ':warning:' || token === ':error:') result.push(<svg key={key} role="img" aria-label="Warning" className="mx-1 inline-block h-[1em] w-[1em] align-[-0.12em] text-red-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path strokeLinecap="round" d="M12 7v6m0 4h.01"/></svg>);
    last = match.index + token.length;
  }
  if (last < source.length) result.push(source.slice(last));
  return result;
}
function Markdown({content}: {content: string}) {
  const blocks: React.ReactNode[] = [];
  const lines = content.replace(/\r/g,'').split('\n');
  for (let i = 0; i < lines.length;) {
    const t = lines[i].trim();
    if (!t) { i++; continue; }
    const code = /^```([^`]*)$/.exec(t);
    if (code) { const snippet: string[] = []; i++; while (i < lines.length && !lines[i].trim().startsWith('```')) snippet.push(lines[i++]); i++; blocks.push(<pre key={i} className="overflow-x-auto rounded-xl border border-zinc-700 bg-zinc-950 p-3 text-xs"><code>{snippet.join('\n')}</code></pre>); continue; }
    const progress = /^<(?:progress|Progress)\s+[^>]*value=["']?(\d+(?:\.\d+)?)["']?[^>]*max=["']?(\d+(?:\.\d+)?)["']?[^>]*\/?>(?:<\/(?:progress|Progress)>)?$/i.exec(t);
    if (progress) { const pct = Math.max(0,Math.min(100, Number(progress[1])/Math.max(1,Number(progress[2]))*100)); blocks.push(<div key={i} className="my-3 flex items-center gap-3"><div className="h-2.5 flex-1 overflow-hidden rounded-full bg-zinc-700"><div className="h-full rounded-full bg-white transition-all" style={{width:`${pct}%`}}/></div><span className="text-xs text-zinc-400">{Math.round(pct)}%</span></div>); i++; continue; }
    const customProgress = /^\[progress:\s*(\d+(?:\.\d+)?)\s*\/?\s*(\d+(?:\.\d+)?)?\]$/i.exec(t);
    if (customProgress) { const pct = Math.max(0,Math.min(100,Number(customProgress[1])/(Number(customProgress[2])||100)*100)); blocks.push(<div key={i} className="my-3 flex items-center gap-3"><div className="h-2.5 flex-1 rounded-full bg-zinc-700"><div className="h-full rounded-full bg-white" style={{width:`${pct}%`}}/></div><span className="text-xs text-zinc-400">{Math.round(pct)}%</span></div>); i++;continue; }
    const heading = /^(#{1,4})\s+(.+)$/.exec(t);
    if (heading) { const sizes=['text-2xl','text-xl','text-lg','text-base']; blocks.push(<h3 key={i} className={`mt-6 mb-3 font-bold ${sizes[heading[1].length-1]}`}>{inline(heading[2])}</h3>); i++; continue; }
    if (/^[-*+]\s+/.test(t)) { const items: string[]=[]; while(i<lines.length && /^\s*[-*+]\s+/.test(lines[i]))items.push(lines[i++].replace(/^\s*[-*+]\s+/,''));blocks.push(<ul key={i} className="ml-5 list-disc space-y-2 text-sm leading-6">{items.map((item,j)=><li key={j}>{inline(item)}</li>)}</ul>);continue; }
    if (/^\d+\.\s+/.test(t)) { const items: string[]=[]; while(i<lines.length && /^\d+\.\s+/.test(lines[i].trim()))items.push(lines[i++].trim().replace(/^\d+\.\s+/,''));blocks.push(<ol key={i} className="ml-5 list-decimal space-y-2 text-sm leading-6">{items.map((item,j)=><li key={j}>{inline(item)}</li>)}</ol>);continue; }
    if (t.startsWith('> ')) { const items: string[]=[]; while(i<lines.length&&lines[i].trim().startsWith('> ')) items.push(lines[i++].trim().slice(2));blocks.push(<blockquote key={i} className="my-3 border-l-2 border-zinc-500 pl-4 text-sm text-zinc-300">{items.map((x,j)=><p key={j}>{inline(x)}</p>)}</blockquote>);continue; }
    if (/^---+$/.test(t)) {blocks.push(<hr key={i} className="my-5 border-zinc-700"/>);i++;continue;}
    const paragraph: string[] = []; while(i<lines.length && lines[i].trim() && !/^(#{1,4}\s|[-*+]\s|\d+\.\s|```|>\s|<(?:progress|Progress)|\[progress:)/.test(lines[i].trim())) paragraph.push(lines[i++].trim());
    if (!paragraph.length) {i++;continue;} blocks.push(<p key={i} className={`my-3 text-sm leading-7 ${paragraph.join(' ').includes(':warning:') || paragraph.join(' ').includes(':error:')?'text-red-300':'text-zinc-200'}`}>{inline(paragraph.join(' '))}</p>);
  }
  return <div className="min-w-0 break-words">{blocks}</div>;
}
function Cover({post, featured=false}: {post:Post;featured?:boolean}) {
  const [broken,setBroken] = useState(false);
  const ratio=featured?'aspect-[16/9]':'aspect-[1.65/1]';
  const bg=/^#[0-9a-fA-F]{3,8}$/.test(post.background)?post.background:'#19191c';
  const mode=post.thumbnailMode.toLowerCase();
  const customHtml=(mode==='custom-html'||mode==='html')?post.thumbnailHtml:'';
  const customSvg=(mode==='custom-svg'||mode==='svg')?post.thumbnailSvg:'';
  const autoHtml=!mode||mode==='auto'?post.thumbnailHtml:'';
  const autoSvg=!mode||mode==='auto'?post.thumbnailSvg:'';
  const html=customHtml||autoHtml;
  const svg=customSvg||autoSvg;
  if (html) {
    const doc=`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden;background:${bg}}body{display:grid;place-items:center}</style></head><body>${html}</body></html>`;
    return <div className={`relative w-full overflow-hidden ${ratio}`} style={{background:bg}}><iframe sandbox="" tabIndex={-1} title={`${post.title} cover`} aria-hidden="true" srcDoc={doc} className="pointer-events-none absolute inset-0 h-full w-full border-0" loading="lazy" /></div>;
  }
  if (svg && /<svg[\s>]/i.test(svg)) {
    const data='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
    return <div className={`relative w-full overflow-hidden ${ratio}`} style={{background:bg}}><img src={data} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" /></div>;
  }
  const imageSrc=post.thumbnail&&safeUrl(post.thumbnail)!=='#'?safeUrl(post.thumbnail):'';
  if (imageSrc&&!broken) return <img src={imageSrc} alt={post.title} loading="lazy" onError={()=>setBroken(true)} className={`w-full object-cover ${ratio}`} />;
  if (post.slug === 'jellobean') return (
    <div aria-label={post.title} className={`relative isolate w-full overflow-hidden ${ratio}`}
      style={{background:'linear-gradient(125deg, #292024 0%, #21171b 65%, #170f12 100%)'}}>
      <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round"
        className="pointer-events-none absolute inset-y-0 right-[4%] my-auto h-[82%] w-[46%] text-white opacity-[0.11]">
        <path d="M10.165 6.598C9.954 7.478 9.64 8.36 9 9c-.64.64-1.521.954-2.402 1.165A6 6 0 0 0 8 22c7.732 0 14-6.268 14-14a6 6 0 0 0-11.835-1.402Z" />
        <path d="M5.341 10.62a4 4 0 1 0 5.279-5.28" />
      </svg>
      <div className="absolute left-5 top-4 z-10 text-[10px] font-semibold uppercase tracking-[0.22em] text-white/45">{post.author}</div>
      <div className="absolute bottom-4 left-5 right-5 z-10 text-3xl font-black tracking-tight text-white/90">{post.title}</div>
    </div>
  );
  return <div aria-label={post.title} className={`relative w-full overflow-hidden bg-gradient-to-br from-[#29292e] via-[#151518] to-black ${ratio}`} style={{backgroundColor:bg}}>
    <div className="absolute left-5 top-4 text-[10px] font-semibold uppercase tracking-[0.22em] text-white/45">{post.author}</div>
    <div className="absolute bottom-4 left-5 right-5 text-3xl font-black tracking-tight text-white/90">{post.title}</div>
    <div className="absolute -bottom-16 -right-10 h-52 w-52 rotate-45 rounded-[3rem] border-[18px] border-white/10" />
  </div>;
}
function DateText({date}: {date:string}) {return <time dateTime={date} className="text-xs font-medium tracking-wide text-zinc-400">{date}</time>;}
export function UpdatesPage() {
  const featured=posts[0],others=posts.slice(1);
  return <main className="h-full overflow-y-auto bg-black px-5 pb-20 pt-6 text-white"><div className="mx-auto max-w-3xl">
    <div className="mb-9"><p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">Castletool Team</p><h1 className="text-4xl font-bold tracking-tight">What's new</h1><p className="mt-2 text-sm text-zinc-400">Releases, improvements and what's coming next.</p></div>
    {!featured && <p className="text-sm text-zinc-400">No updates published yet.</p>}
    {featured && <button type="button" onClick={()=>nav({updates:true,updatePost:featured.slug})} className="group block w-full overflow-hidden rounded-xl bg-[#141416] text-left transition-colors hover:bg-[#202024]">
      <Cover post={featured} featured />
      <div className="px-5 pb-6 pt-5"><div className="mb-2 flex items-center gap-3"><span className="text-[11px] font-semibold uppercase tracking-widest text-white/80">Latest release</span><span className="h-1 w-1 rounded-full bg-zinc-500"/><DateText date={featured.date}/></div>
        <h2 className="text-3xl font-bold tracking-tight">{featured.title}</h2>
        <p className="mt-3 text-sm font-medium text-zinc-300">Read release notes <span aria-hidden="true">→</span></p>
      </div>
    </button>}
    {others.length>0 && <section className="mt-12"><h2 className="mb-5 text-xl font-bold">Earlier updates</h2><div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
      {others.map(post=><button type="button" key={post.slug} onClick={()=>nav({updates:true,updatePost:post.slug})} className="group min-w-0 overflow-hidden rounded-xl bg-[#151517] text-left transition-colors hover:bg-[#232326]">
        <Cover post={post}/><div className="px-4 py-4"><DateText date={post.date}/><h3 className="mt-1.5 text-xl font-semibold tracking-tight">{post.title}</h3></div>
      </button>)}
    </div></section>}
  </div></main>;
}
export function UpdatesPostPage({slug}: {slug:string}) {
  const post=posts.find(p=>p.slug===slug);
  if (!post) return <div className="p-6 text-sm text-zinc-400">Update not found.</div>;
  return <main className="h-full overflow-y-auto bg-black px-5 pb-24 pt-7 text-white"><article className="mx-auto max-w-2xl">
    <div className="flex items-center gap-2 text-xs text-zinc-400"><span className="font-semibold text-zinc-200">{post.author}</span><span>·</span><DateText date={post.date}/></div>
    <h1 className="mb-6 mt-3 text-4xl font-bold leading-tight tracking-tight">{post.title}</h1>
    <div className="mb-8 overflow-hidden rounded-xl"><Cover post={post} featured /></div>
    <Markdown content={post.body}/>
  </article></main>;
}
