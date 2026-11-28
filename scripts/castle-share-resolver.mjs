const CODE = /^[A-Za-z0-9_-]{8,40}$/;
const ID = /^[A-Za-z0-9_-]{8,40}$/;
const RE = /(?:https?:\/\/)?(?:www\.)?castle\.xyz\/(?:d|deck|play)\/([A-Za-z0-9_-]{8,40})(?=[/?#"'\s]|$)/i;

function getDeckId(value) {
  if (!value || typeof value !== 'string') return null;
  const plain = value.replaceAll('\\/', '/').replaceAll('&amp;', '&');
  const direct = plain.match(RE);
  if (direct && ID.test(direct[1])) return direct[1];
  const encoded = plain.match(/(?:[?&]|\\u0026)(?:deckId|deck_id)=([A-Za-z0-9_-]{8,40})(?:&|$)/);
  if (encoded && ID.test(encoded[1])) return encoded[1];
  const json = plain.match(/["'](?:deckId|deck_id)["']\s*:\s*["']([A-Za-z0-9_-]{8,40})["']/);
  return json && ID.test(json[1]) ? json[1] : null;
}

async function resolve(code) {
  let url = `https://s.castle.xyz/${encodeURIComponent(code)}`;
  for (let i = 0; i < 8; i++) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 10000);
    let r;
    try {
      r = await fetch(url, { redirect: 'manual', signal: abort.signal, headers: { 'User-Agent': 'Mozilla/5.0 CastletoolWeb/0.7', 'Accept': 'text/html,application/json,*/*' } });
    } finally { clearTimeout(timer); }
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      const location = r.headers.get('location');
      if (!location) break;
      const id = getDeckId(location);
      if (id) return id;
      const next = new URL(location, url);
      if (next.protocol !== 'https:' || !['castle.xyz', 'www.castle.xyz', 's.castle.xyz'].includes(next.hostname)) break;
      url = next.href;
      continue;
    }
    const finalId = getDeckId(r.url);
    if (finalId) return finalId;
    if (r.ok) {
      const body = (await r.text()).slice(0, 1200000);
      const bodyId = getDeckId(body);
      if (bodyId) return bodyId;
    }
    break;
  }
  return null;
}

export function castleShareResolver() {
  return {
    name: 'castletool-share-link-resolver',
    configureServer(server) {
      server.middlewares.use('/__castle/resolve-share', async (req, res, next) => {
        const pathname = new URL(req.url || '/', 'http://localhost').pathname;
        const match = pathname.match(/^\/([A-Za-z0-9_-]{8,40})\/?$/);
        if (!match || req.method !== 'GET') return next();
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        try {
          const deckId = await resolve(match[1]);
          res.statusCode = deckId ? 200 : 422;
          res.end(JSON.stringify(deckId ? { deckId } : { error: 'Could not map the Castle share slug to a deck ID.' }));
        } catch (err) {
          res.statusCode = 502;
          res.end(JSON.stringify({ error: err?.message || 'Castle is unreachable' }));
        }
      });
    }
  };
}
