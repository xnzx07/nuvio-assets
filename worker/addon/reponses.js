/** Réponses HTTP : en-têtes, JSON, pages, sécurité. */
import { sha256 } from "../outils-serveur.js";

export const triCle = (env) => sha("tri:" + (env.TMDB_API_KEY || ""));

// ---------- HTTP ----------
export const HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
};

export function json(data, maxAge) {
  return new Response(JSON.stringify(data), {
    headers: { ...HEADERS, "Cache-Control": `public, max-age=${maxAge}` },
  });
}

export const RESERVED = new Set(["manifest.json", "catalog", "configure", "collections.json", "accueil.json", "guide", "tv", "trailer", "lien", "meta", "logo.png", "debug", "affiche", "prefetch", "dossier", "hote", "statique", "copie", "lien-fixe", "tendances", "sf", "avis", "rangee", "sans-vf", "saison.json", "seance", "diagnostic", "nouveautes", "cpu", "reserve", "compte-nuvio", "vfq", "vff", "tops.json", "transfert", "mdblist", "couverture"]);

/** Empreinte courte (24 caractères) : clés de cache, en-tête x-prefetch. */
export const sha = async (text) => (await sha256(text)).slice(0, 24);

export function html(body) {
  return new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}

/**
 * En-têtes de sécurité ajoutés à toutes les réponses : pas de devinette du type de fichier, l'adresse
 * complète (qui contient parfois une clé Gemini) jamais envoyée aux autres sites, et les pages du site
 * jamais affichées dans le cadre d'un autre site.
 */
export function withSecurity(res) {
  const out = new Response(res.body, res);
  out.headers.set("X-Content-Type-Options", "nosniff");
  out.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  if ((out.headers.get("Content-Type") || "").startsWith("text/html")) {
    out.headers.set("Content-Security-Policy", "frame-ancestors 'self'; object-src 'none'; base-uri 'self'");
    out.headers.set("X-Frame-Options", "SAMEORIGIN");
  }
  return out;
}
// Adresse du site telle que le visiteur l'a tapée (sur Docker, l'en-tête Host vient de lui) : un nom,
// une adresse IP et un port, rien d'autre, puisqu'elle est recopiée dans les pages.
export const SAFE_HOST = /^([a-z0-9-]+(\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])(:\d{1,5})?$/i;
