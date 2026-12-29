// Habitudes VFF apprises par studio : route /vff/historique, grandStudio enrichi et vffApresVo affiné.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { vffApresVo } from "../worker/index.js";
import { grandStudio, douteStudio } from "../worker/studios-vff.js";
import { delaiVffStudio } from "../worker/addon/vod.js";
import { triCle } from "../worker/addon/reponses.js";

test("grandStudio reconnaît un studio appris avec vffAvecUs", () => {
  const tableVff = { studios: { "a24": { vffAvecUs: true, joursFr: 95 }, "indie corp": { vffAvecUs: false, joursFr: 110 } } };
  assert.equal(grandStudio(["A24"]), false);
  assert.equal(grandStudio(["A24"], tableVff), true);
  assert.equal(grandStudio(["Indie Corp"], tableVff), false);
});

test("douteStudio lève le doute si le studio est appris vffAvecUs", () => {
  const tableVff = { studios: { "a24": { vffAvecUs: true, joursFr: 95 } } };
  const avis = { vf: true, vff: true, sources: 4 };
  const avo = { date: "2027-04-01", vers: true };
  const sans = douteStudio(avis, avo, { langue: "en", abonnement: false, societes: ["A24"] });
  assert.equal(sans.vfqPossible, true);
  const avec = douteStudio(avis, avo, { langue: "en", abonnement: false, societes: ["A24"], tableVff });
  assert.equal(avec.vff, true);
  assert.equal(avec.vfqPossible, undefined);
});

test("vffApresVo utilise le délai médian appris du studio (joursFr) au lieu de 4 mois fixes", () => {
  const releases = [{ iso_3166_1: "FR", release_dates: [{ type: 3, release_date: "2026-10-01T00:00:00.000Z" }] }];
  const fixe = vffApresVo(releases, "2026-12-01");
  assert.equal(fixe.date, "2027-02-01");
  const appris = vffApresVo(releases, "2026-12-01", 90);
  assert.equal(appris.date, "2026-12-30");
  assert.equal(appris.vers, true);
});

test("delaiVffStudio choisit le plus court délai appris parmi les studios du film", () => {
  const tableVff = { studios: { "studio a": { vffAvecUs: false, joursFr: 105 }, "studio b": { vffAvecUs: false, joursFr: 85 } } };
  assert.equal(delaiVffStudio(tableVff, ["Inconnu", "Studio A", "Studio B"]), 85);
  assert.equal(delaiVffStudio(tableVff, ["Inconnu"]), null);
});

test("POST /vff/historique refuse sans x-tri et renvoie les dates VFF de D1 avec x-tri", async () => {
  const db = {
    prepare(sql) {
      return {
        run: async () => ({}),
        all: async () => {
          if (sql.includes("FROM vff_jours")) return { results: [{ cle: "movie/tt111", depuis: "2026-12-10" }, { cle: "movie/tt222", depuis: "2026-12-15" }] };
          if (sql.includes("FROM vff_trackers")) return { results: [{ cle: "movie/tt111", jour: "2026-12-08" }, { cle: "movie/tt333", jour: "2026-12-20" }] };
          return { results: [] };
        },
      };
    },
  };
  const env = { TMDB_API_KEY: "cle-test", LIENS: db };
  const refus = await worker.fetch(new Request("https://x/vff/historique", { method: "POST" }), env, { waitUntil: () => {} });
  assert.equal(refus.status, 403);
  const cle = await triCle(env);
  const ok = await worker.fetch(new Request("https://x/vff/historique", { method: "POST", headers: { "x-tri": cle } }), env, { waitUntil: () => {} });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.deepEqual(body.films, [
    { imdb: "tt333", jour: "2026-12-20" },
    { imdb: "tt222", jour: "2026-12-15" },
    { imdb: "tt111", jour: "2026-12-08" },
  ]);
});
