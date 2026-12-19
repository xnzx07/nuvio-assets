// Les fichiers des trackers avec leur date de publication, par un site de recherche à compte (secrets TRACKERS_URL,
// TRACKERS_PSEUDO, TRACKERS_MDP ; son adresse n'est pas écrite ici, le dépôt est public). Sans eux : rien. Sert à
// dater l'arrivée d'une VFF, même après coup (tourneeTrackers, index.js), sans passer par un débrideur.

/** Les mêmes noms qu'index.js (VFF_NOM, RIP) : la VFF d'après le nom, jamais sur une copie refaite. */
const VFF = /\b(TRUEFRENCH|VFF|VFI|VF2)\b/i;
/** Pour un film français (original_language === "fr"), il n'y a pas de VFQ : « FRENCH » / « VF » est bien la VFF. */
const VF_FR = /\b(TRUEFRENCH|VFF|VFI|VF2|FRENCH|VF)\b/i;
const VOST = /\b(VOSTFR|SUBFRENCH|FASTSUB)\b/i;
const estVff = (titre, langue) => (langue === "fr" ? VF_FR.test(titre) && !VOST.test(titre) : VFF.test(titre));
const RIP = /\b(WEB-?RIP|HD-?CAM|CAM-?RIP|CAM|HD-?TS|TELESYNC|TS|HD-?TC|TELECINE|TC|MD|LiNE)\b/i;
/**
 * Fichiers VFF qu'il faut pour y croire. Un seul isolé est trop souvent un nom faux : L'Invitation, vérifié à l'oreille
 * en VFQ, avait un unique « MULTi.VFF.1080p.BluRay.REMUX ».
 */
const FICHIERS_MIN = 2;
const VFQ = /\b(VFQ|(FRENCH|MULTi)\.CA)\b/i;
/** Équipes différentes qu'il faut en VFF pour qu'elle soit « franche » (vffFranche). */
const EQUIPES_MIN = 3;
const JOUR_PARIS = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" });

/** Le jour (Paris) du plus ancien fichier VFF de ce film, ou null. fichiers : [{ title, publishedAt (ms), tmdbId? }]. */
export function premiereVff(fichiers, tmdbId, { langue } = {}) {
  const vff = (fichiers || []).filter((f) => f && f.publishedAt > 0 && estVff(f.title || "", langue) && !RIP.test(f.title || "")
    && (!f.tmdbId || String(f.tmdbId) === String(tmdbId)));
  if (new Set(vff.map((f) => f.title.toLowerCase())).size < FICHIERS_MIN) return null;
  return JOUR_PARIS.format(new Date(Math.min(...vff.map((f) => f.publishedAt))));
}

/**
 * La VFF est-elle franche ? EQUIPES_MIN équipes au moins la publient, et ses fichiers sont plus nombreux que ceux en
 * VFQ. Elle passe alors devant la règle des studios (studios-vff.js), qui ne reconnaît pas tous les labels : Klara et le
 * Soleil (3000 Pictures, de Sony), 14 fichiers VFF et aucun VFQ, restait « VFQ possible » le 8 décembre 2026 ; The Drama
 * (A24), en Blu-ray français depuis septembre, de même. Les fausses VFF n'avaient qu'un fichier pour 18 à 31 en VFQ
 * (Mutiny, L'Invitation), ou aucun (Pressure).
 */
export function vffFranche(fichiers, tmdbId, { langue } = {}) {
  const bons = (fichiers || []).filter((f) => f && f.title && !RIP.test(f.title) && (!f.tmdbId || String(f.tmdbId) === String(tmdbId)));
  const vff = new Set(bons.filter((f) => estVff(f.title, langue)).map((f) => f.title.toLowerCase()));
  const vfq = new Set(bons.filter((f) => !estVff(f.title, langue) && VFQ.test(f.title)).map((f) => f.title.toLowerCase()));
  const equipes = new Set([...vff].map((t) => (/-([a-z0-9]+)(\.mkv|\.mp4)?$/.exec(t) || [])[1]).filter(Boolean));
  // Deux équipes suffisent quand aucun fichier ne porte la VFQ (The Last Pickpocket in New York) : les fausses VFF avaient
  // toujours des VFQ en face, ou un fichier isolé.
  return (equipes.size >= EQUIPES_MIN && vff.size > vfq.size) || (equipes.size >= 2 && vff.size >= 3 && vfq.size === 0);
}

const ATTENTE_MS = 20000;
const base = (env) => String(env.TRACKERS_URL || "").trim().replace(/\/+$/, "");
export const trackersRegles = (env) => /^https:\/\//.test(base(env)) && !!env.TRACKERS_PSEUDO && !!env.TRACKERS_MDP;

/** Ouvre une session : { cookie } ou { erreur }. */
export async function connexion(env) {
  try {
    const res = await fetch(`${base(env)}/api/auth/login`, { method: "POST", signal: AbortSignal.timeout(ATTENTE_MS),
      headers: { "Content-Type": "application/json", Origin: base(env) },
      body: JSON.stringify({ username: env.TRACKERS_PSEUDO, password: env.TRACKERS_MDP }) });
    if (!res.ok) return { erreur: `connexion ${res.status}` };
    const cookie = (res.headers.get("set-cookie") || "").split(";")[0];
    return cookie ? { cookie } : { erreur: "connexion sans session" };
  } catch (e) { return { erreur: `connexion : ${e && e.name}` }; }
}

/** Les fichiers d'un film ({ id, title, release_date } de TMDB), ou null si aucun tracker n'a répondu. */
export async function fichiersDuFilm(env, cookie, film) {
  try {
    const p = new URLSearchParams({ title: film.title || film.original_title || "", year: (film.release_date || "").slice(0, 4), tmdbId: String(film.id) });
    const res = await fetch(`${base(env)}/api/streams/movie?${p}`, { signal: AbortSignal.timeout(ATTENTE_MS), headers: { Cookie: cookie } });
    if (!res.ok) return null;
    const repondus = (((await res.json()) || {}).trackers || []).filter((t) => t.ok);
    return repondus.length ? repondus.flatMap((t) => t.results || []) : null;
  } catch (e) { return null; }
}
