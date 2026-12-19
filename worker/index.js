/**
 * Cloudflare Worker: a CORS-enabled mirror of the two NYT puzzle endpoints the
 * site uses. It's the first fallback for when the deployed site is missing a
 * baked puzzle file (see scripts/fetch-puzzles.js). NYT sends no CORS headers,
 * so a browser can't read its JSON directly, and free public CORS proxies keep
 * dying.
 *
 * Paths mirror nytimes.com, so the page maps a URL by swapping the origin:
 *   /svc/connections/v2/YYYY-MM-DD.json
 *   /svc/pips/v1/YYYY-MM-DD.json
 * Anything else is a 404, so this can't be used as an open proxy.
 *
 * Deployed by Cloudflare Workers Builds from the public repo on every push
 * (config: wrangler.jsonc at the repo root).
 */

const NYT = 'https://www.nytimes.com';
const ALLOWED = /^\/svc\/(connections\/v2|pips\/v1)\/\d{4}-\d{2}-\d{2}\.json$/;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
};

function text(status, body) {
  return new Response(body, { status, headers: { ...CORS, 'Content-Type': 'text/plain' } });
}

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (request.method !== 'GET') return text(405, 'Method not allowed');

    const { pathname } = new URL(request.url);
    if (!ALLOWED.test(pathname)) return text(404, 'Not found');

    let upstream;
    try {
      // Cached at Cloudflare's edge: a published puzzle doesn't change, so most
      // requests never reach NYT. Misses aren't cached for long.
      upstream = await fetch(NYT + pathname, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; nyt-puzzle-pal)', Accept: 'application/json' },
        cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 3600, '404': 60, '500-599': 0 } },
      });
    } catch (err) {
      return text(502, 'Upstream fetch failed');
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        ...CORS,
        'Content-Type': upstream.headers.get('Content-Type') || 'application/json',
        'Cache-Control': upstream.ok ? 'public, max-age=3600' : 'no-store',
      },
    });
  },
};
