/**
 * /note/{type}/{id}.json?imdb=…&s=… : la note que l'affiche maison de ce lien écrit (IMDb, TMDB, ou la moyenne des
 * notes cochées dans « Notes »), pour que Kalyo montre la même sur ses fiches. Mêmes réglages et même calcul que le
 * dessin (lib/contenu.js, notesDuTitre), sans rien dessiner ; la note reste montrée même si l'affiche la cache (titre pas
 * sorti, notes éteintes : la principale).
 * Le lien en chemin (/perso/<s>/…, /<style>/…) : ?perso=<s>[-<sp>] ou ?style=<nom> à la place de s.
 * Réponse : { note: 7.4, source: "moy" | "imdb" | "tmdb" | "rt"… } ou { note: null }.
 * &detail=1 (Kalyo, à l'ouverture de « détail des notes » seulement : MDBList a un quota) : en plus, detail :
 * [{ s, v, n, c }], tous les sites trouvés, c vrai pour ceux qui font la note écrite.
 */
import { titleFacts } from "../lib/tmdb.js";
import { lireNoteImdb } from "../lib/notes.js";
import { notesPlus } from "../lib/notes-plus.js";
import { noteMal } from "../lib/mal.js";
import { notesDuTitre, toutesLesNotes } from "../lib/contenu.js";
import { lireReglages } from "../lib/lien-affiches.js";
import { parametresDuStyle } from "../lib/styles.js";

const CORS = { "Access-Control-Allow-Origin": "*" };
const ATTENTE_NOTES_MS = 1500;
const GARDE_MS = 6 * 3600 * 1000;
const MAX = 3000;

export function makeNote({ fetchImpl = fetch, env = process.env, horloge = Date.now } = {}) {
  const memo = new Map();   // clé → { fin, corps }
  const reponse = (corps, secondes) => new Response(JSON.stringify(corps), {
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": `public, max-age=${secondes}` },
  });
  return async function GET(request) {
    const q = new URL(request.url).searchParams;
    const type = q.get("type"), id = q.get("id") || "";
    const imdb = /^tt\d{1,10}$/.test(q.get("imdb") || "") ? q.get("imdb") : "";
    if (!["movie", "series"].includes(type) || !/^(tt\d{1,10}|tmdb:\d{1,10})$/.test(id)) {
      return new Response(null, { status: 404, headers: { ...CORS, "Cache-Control": "public, max-age=3600" } });
    }
    // Lien de la forme /perso/<s>[-<sp>]/… ou /<style>/… (affichesfr.pages.dev) : Kalyo envoie ce morceau du chemin.
    const perso = q.get("perso"), style = q.get("style");
    if (perso && /^[0-9A-Za-z]{1,600}(-[0-9A-Za-z]{1,600})?$/.test(perso)) {
      const s = perso.split("-")[0];
      if (s !== "0") q.set("s", "1." + s);
    } else if (style) {
      const p = parametresDuStyle(style);
      if (p && p.get("s")) q.set("s", p.get("s"));
    }
    const r = lireReglages(q);
    const detail = q.get("detail") === "1";
    const cle = `${type}/${id}/${imdb}/${JSON.stringify(r.note)}/${detail ? 1 : 0}`;
    const hit = memo.get(cle);
    if (hit && hit.fin > horloge()) return reponse(hit.corps, 21600);
    const facts = await titleFacts(env, { type, id, imdb }, fetchImpl, {});
    if (!facts) return reponse({ note: null }, 3600);
    const relais = new URL(request.url).origin;
    const autres = detail || r.note.rt || r.note.mc || r.note.lb;
    const [{ note: imdbRating, manque }, plus, mal] = await Promise.all([
      facts.imdbId ? lireNoteImdb(facts.imdbId, fetchImpl, ATTENTE_NOTES_MS) : { note: undefined, manque: false },
      autres && facts.imdbId ? notesPlus(facts.imdbId, fetchImpl, relais, env.RELAIS_KEY, type).catch(() => null) : null,
      detail || r.note.mal ? noteMal(env, type, facts.tmdbId, fetchImpl).catch(() => null) : null,
    ]);
    const notes = mal ? { ...(plus || {}), mal } : plus;
    const { n, autres: cote, moyenne } = notesDuTitre(facts, imdbRating, notes, r);
    const choisie = moyenne || (n ? { s: n.source, n: Number(n.valeur.replace(",", ".")) } : cote[0]) || null;
    const corps = choisie ? { note: choisie.n, source: choisie.s } : { note: null };
    if (detail) {
      const comptees = !choisie ? [] : choisie.s === "moy" ? [...(n ? [n.source] : []), ...cote.map((x) => x.s)] : [choisie.s];
      corps.detail = toutesLesNotes(facts, imdbRating, notes).map((x) => ({ ...x, c: comptees.includes(x.s) }));
    }
    // Fichier IMDb pas encore lu (serveur qui démarre), ou relais des notes en panne pendant un détail : pas gardé,
    // redemandé bientôt.
    if (manque || (detail && facts.imdbId && !plus)) return reponse(corps, 300);
    memo.set(cle, { fin: horloge() + GARDE_MS, corps });
    while (memo.size > MAX) memo.delete(memo.keys().next().value);
    return reponse(corps, 21600);
  };
}

export const GET = makeNote();
