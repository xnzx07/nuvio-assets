// Les fichiers des trackers avec leur date de publication, par un site de recherche à compte (secrets TRACKERS_URL,
// TRACKERS_PSEUDO, TRACKERS_MDP ; son adresse n'est pas écrite ici, le dépôt est public). Sans eux : rien. Sert à
// dater l'arrivée d'une VFF, même après coup (tourneeTrackers, index.js), sans passer par un débrideur.

/** Les mêmes noms qu'index.js (VFF_NOM, RIP) : la VFF d'après le nom, jamais sur une copie refaite. */
const VFF = /\b(TRUEFRENCH|VFF|VFI|VF2)\b/i;
const RIP = /\b(WEB-?RIP|HD-?CAM|CAM-?RIP|CAM|HD-?TS|TELESYNC|TS|HD-?TC|TELECINE|TC|MD|LiNE)\b/i;
/**
 * Fichiers VFF qu'il faut pour y croire. Un seul isolé est trop souvent un nom faux : L'Invitation, vérifié à l'oreille
 * en VFQ, avait un unique « MULTi.VFF.1080p.BluRay.REMUX ».
 */
const FICHIERS_MIN = 2;
const JOUR_PARIS = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" });

/** Le jour (Paris) du plus ancien fichier VFF de ce film, ou null. fichiers : [{ title, publishedAt (ms), tmdbId? }]. */
export function premiereVff(fichiers, tmdbId) {
  const vff = (fichiers || []).filter((f) => f && f.publishedAt > 0 && VFF.test(f.title || "") && !RIP.test(f.title || "")
    && (!f.tmdbId || String(f.tmdbId) === String(tmdbId)));
  if (new Set(vff.map((f) => f.title.toLowerCase())).size < FICHIERS_MIN) return null;
  return JOUR_PARIS.format(new Date(Math.min(...vff.map((f) => f.publishedAt))));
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
