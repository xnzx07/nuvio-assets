import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { makeNote } from "../api/note.js";
import { resetMemo as r1 } from "../lib/tmdb.js";
import { resetMemo as r2 } from "../lib/notes.js";
import { resetMemo as r3 } from "../lib/notes-plus.js";

beforeEach(() => { r1(); r2(); r3(); });

const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
const film = {
  id: 693134, release_date: "2024-02-27", genres: [{ id: 878 }], vote_average: 8.1, vote_count: 6000,
  poster_path: "/fr.jpg", backdrop_path: "/bd.jpg", external_ids: { imdb_id: "tt15239678" },
  images: { posters: [], backdrops: [], logos: [] },
};
// TMDB 8,1 ; le fichier IMDb vide (pas de note IMDb : TMDB en principale) ; RT 94 %, MC 81, LB 4,1 au relais des notes.
const f = async (url) => {
  const u = String(url);
  if (u.includes("/find/")) return json({ movie_results: [{ id: 693134 }], tv_results: [] });
  if (u.includes("api.themoviedb.org")) return json(film);
  if (u.includes("imdb-ratings.bin")) return new Response(new Uint8Array(4));
  if (/\/notes\/tt15239678\.json/.test(u)) return json({ rt: 94, mc: 81, lb: 4.1 });
  return new Response("?", { status: 404 });
};
const demande = (q) => makeNote({ fetchImpl: f, env: { TMDB_API_KEY: "k" } })(new Request(`https://affiches.test/api/note?${q}`));

// La même note que l'affiche maison du lien : la moyenne des notes cochées, sinon la principale.
test("note_de_kalyo_comme_l_affiche", async () => {
  // TMDB 8,1 (pas d'IMDb), RT 9,4, MC 8,1, LB 8,2 → 8,45 → 8,5 (même réglage que notes_mal_et_moyenne)
  const moy = await (await demande("type=movie&id=tt15239678&s=1.R1M1b13l13m1")).json();
  assert.deepEqual(moy, { note: 8.5, source: "moy" });
  const seule = await (await demande("type=movie&id=tt15239678")).json();
  assert.deepEqual(seule, { note: 8.1, source: "tmdb" });
  // Lien en chemin (affichesfr.pages.dev/perso/<s>/…) : le code passe par ?perso=, la même note.
  const perso = await (await demande("type=movie&id=tt15239678&perso=R1M1b13l13m1")).json();
  assert.deepEqual(perso, { note: 8.5, source: "moy" });
});

test("note_de_kalyo_adresse_invalide", async () => {
  assert.equal((await demande("type=film&id=tt1")).status, 404);
  assert.equal((await demande("type=movie&id=abc")).status, 404);
});

// Kalyo, « détail des notes » : chaque site avec sa note telle qu'il la donne, ramenée sur 10, et s'il compte dans la
// note écrite. Tous les sites trouvés, cochés ou pas.
test("note_de_kalyo_detail_de_chaque_site", async () => {
  const moy = await (await demande("type=movie&id=tt15239678&s=1.R1M1b13l13m1&detail=1")).json();
  assert.equal(moy.note, 8.5);
  assert.equal(moy.source, "moy");
  assert.deepEqual(moy.detail, [
    { s: "tmdb", v: "8,1", n: 8.1, c: true },
    { s: "rt", v: "94 %", n: 9.4, c: true },
    { s: "mc", v: "81", n: 8.1, c: true },
    { s: "lb", v: "4,1", n: 8.2, c: true },
  ]);
  const seule = await (await demande("type=movie&id=tt15239678&detail=1")).json();
  assert.deepEqual(seule.detail.map((x) => [x.s, x.c]), [["tmdb", true], ["rt", false], ["mc", false], ["lb", false]]);
});

test("note_de_kalyo_detail_relais_en_panne_pas_garde", async () => {
  let panne = true;
  const g = async (url) => (panne && /\/notes\//.test(String(url)) ? new Response("?", { status: 503 }) : f(url));
  const get = makeNote({ fetchImpl: g, env: { TMDB_API_KEY: "k" } });
  const q = () => get(new Request("https://affiches.test/api/note?type=movie&id=tt15239678&detail=1"));
  const r = await q();
  assert.match(r.headers.get("Cache-Control"), /max-age=300$/);
  assert.deepEqual((await r.json()).detail.map((x) => x.s), ["tmdb"]);
  panne = false;
  r3();
  assert.deepEqual((await (await q()).json()).detail.map((x) => x.s), ["tmdb", "rt", "mc", "lb"]);
});
