/**
 * /tendances/{movie|series}.json (réécrit vers /api/tendances par vercel.json) : la photo du jour des tendances
 * TMDB ({ ids: [identifiants TMDB, dans l'ordre] }), prise par l'addon et gardée par le CDN jusqu'au changement
 * de photo (4 h UTC). Les affiches y lisent leur N°, et l'addon y range ses rangées « Tendances du jour » : même
 * ordre partout. En secours (addon injoignable, classement du moment) : gardée 5 minutes seulement.
 */
import { photoDuJour, secondesAvantBascule, GARDE_PHOTO_MS } from "../lib/tendances.js";

export function makeTendances({ fetchImpl = fetch, env = process.env } = {}) {
  return async function GET(request) {
    const type = new URL(request.url).searchParams.get("type");
    if (!["movie", "series"].includes(type)) {
      return new Response(null, { status: 404, headers: { "Cache-Control": "public, max-age=3600", "Vercel-CDN-Cache-Control": "max-age=3600" } });
    }
    const photo = await photoDuJour(env, type, fetchImpl);
    if (!photo) return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
    const s = photo.secours ? Math.min(300, secondesAvantBascule()) : Math.min(GARDE_PHOTO_MS / 1000, secondesAvantBascule());
    const vf = photo.vf && Object.keys(photo.vf).length ? { vf: photo.vf } : {};
    const q = photo.q && Object.keys(photo.q).length ? { q: photo.q } : {};
    return new Response(JSON.stringify(photo.secours ? { ids: photo.ids, secours: true } : { ids: photo.ids, ...vf, ...q }), {
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Cache-Control": `public, max-age=${s}`, "Vercel-CDN-Cache-Control": `max-age=${s}` },
    });
  };
}

export const GET = makeTendances();
