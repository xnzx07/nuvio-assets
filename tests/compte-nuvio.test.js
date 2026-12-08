import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { fusionCollections, fusionAddons, lienSource, avecAffiches, avecAffichesAppli, compteNuvioPage, associerProfils, migrer, pairesBascule } from "../worker/compte-nuvio.js";

test("fusion_garde_les_collections_perso", () => {
  // Nuvio remplace toute sa liste par celle du compte : celles de la personne restent, les nôtres sont remplacées.
  const distantes = [{ id: "genres", title: "Genres (ancienne)" }, { id: "a-moi", title: "Mes films" }, { id: "studios" }];
  const nos = [{ id: "plateformes-streaming" }, { id: "genres", title: "Genres" }];
  const ids = ["plateformes-streaming", "genres", "studios"];   // studios : masquée depuis, retirée quand même
  assert.deepEqual(fusionCollections(distantes, nos, ids).map((c) => c.title || c.id),
    ["plateformes-streaming", "Genres", "Mes films"]);
});

test("fusion_compte_vide", () => {
  assert.deepEqual(fusionCollections(null, [{ id: "x" }], ["x"]), [{ id: "x" }]);
  assert.deepEqual(fusionCollections([], [{ id: "x" }], []), [{ id: "x" }]);
});

const O = "https://exemple.workers.dev";

test("fusion_addons_remplace_le_notre_a_sa_place", () => {
  // Nuvio remplace toute sa liste : les addons de la personne restent dans leur ordre, le nôtre prend le nouveau lien.
  const distants = [
    { url: "https://torrentio.strem.fun/manifest.json", sort_order: 1, enabled: true },
    { url: O + "/ancien/manifest.json", sort_order: 0, enabled: false, name: "Catalogue FR" },
    { url: "https://opensubtitles-v3.strem.io/manifest.json", sort_order: 2, enabled: false },
    { url: O + "/doublon/manifest.json", sort_order: 3, enabled: true },
  ];
  assert.deepEqual(fusionAddons(distants, O + "/fNouveau/manifest.json", O), [
    { url: O + "/fNouveau/manifest.json", sort_order: 0, enabled: true, name: "Catalogue FR" },
    { url: "https://torrentio.strem.fun/manifest.json", sort_order: 1, enabled: true },
    { url: "https://opensubtitles-v3.strem.io/manifest.json", sort_order: 2, enabled: false },
  ]);
});

test("fusion_addons_sans_le_notre_en_tete", () => {
  assert.deepEqual(fusionAddons([{ url: "https://torrentio.strem.fun/manifest.json", sort_order: 0, enabled: true }], O + "/manifest.json", O),
    [{ url: O + "/manifest.json", sort_order: 0, enabled: true }, { url: "https://torrentio.strem.fun/manifest.json", sort_order: 1, enabled: true }]);
  assert.deepEqual(fusionAddons(null, O + "/manifest.json", O), [{ url: O + "/manifest.json", sort_order: 0, enabled: true }]);
});

test("fusion_addons_sources_du_guide_apres_le_notre", () => {
  // Les addons de sources du guide suivent le nôtre, dans l'ordre du guide ; l'ancienne version du même addon
  // (même site) est remplacée, les autres addons de la personne restent après.
  const distants = [
    { url: "https://autre.exemple/manifest.json", sort_order: 0, enabled: true },
    { url: O + "/ancien/manifest.json", sort_order: 1, enabled: true },
    { url: "https://torrentio.strem.fun/vieille-cle/manifest.json", sort_order: 2, enabled: true },
  ];
  const sources = ["https://lumio.exemple/abc/manifest.json", "https://torrentio.strem.fun/neuve/manifest.json", "https://lumio.exemple/double/manifest.json", O + "/x/manifest.json"];
  assert.deepEqual(fusionAddons(distants, O + "/manifest.json", O, sources).map((a) => a.url), [
    "https://autre.exemple/manifest.json", O + "/manifest.json",
    "https://lumio.exemple/abc/manifest.json", "https://torrentio.strem.fun/neuve/manifest.json",
  ]);
  // Compte vide : le nôtre en tête, puis les sources.
  assert.deepEqual(fusionAddons(null, O + "/manifest.json", O, ["https://lumio.exemple/a/manifest.json"]).map((a) => [a.url, a.sort_order]),
    [[O + "/manifest.json", 0], ["https://lumio.exemple/a/manifest.json", 1]]);
});

test("lien_source_colle", () => {
  assert.equal(lienSource(" stremio://lumio.exemple/abc/manifest.json "), "https://lumio.exemple/abc/manifest.json");
  assert.equal(lienSource("https://sf.exemple/abc"), "https://sf.exemple/abc/manifest.json");
  assert.equal(lienSource("https://sf.exemple/abc/"), "https://sf.exemple/abc/manifest.json");
  assert.equal(lienSource("http://sf.exemple/manifest.json"), "");
  assert.equal(lienSource("ma clé"), "");
});

test("affiches_dans_les_reglages_tv", () => {
  const lien = "https://affiches.exemple/maison/{type}/{shape}/{id}.jpg";
  const avant = { version: 1, features: { theme_settings: { t: { type: "string", value: "x" } },
    layout_settings: { poster_shape: { type: "string", value: "l" }, custom_poster_url_pattern: { type: "string", value: "ancien" } } } };
  const apres = avecAffiches(avant, lien);
  // Tout le reste est renvoyé tel quel : Nuvio efface chaque rubrique reçue avant de l'appliquer.
  assert.deepEqual(apres.features.theme_settings, avant.features.theme_settings);
  assert.deepEqual(apres.features.layout_settings.poster_shape, { type: "string", value: "l" });
  assert.deepEqual(apres.features.layout_settings.custom_poster_url_pattern, { type: "string", value: lien });
  assert.equal(avant.features.layout_settings.custom_poster_url_pattern.value, "ancien");   // pas modifié en place
  // Pas de réglages TV dans le compte : rien (en créer effacerait ceux de la TV).
  assert.equal(avecAffiches(null, lien), null);
  assert.equal(avecAffiches({}, lien), null);
});

test("page_compte_nuvio_script_valide", () => {
  const html = compteNuvioPage({ origin: "https://exemple.workers.dev" });
  const js = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(js.length, 1);
  assert.doesNotThrow(() => new Function(js[0]));
  // La session reste dans le navigateur : aucun appel vers ce site avec les jetons, seulement vers Nuvio.
  assert.ok(html.includes("https://api.nuvio.tv/.well-known/nuvio"));
  assert.ok(html.includes("https://nuvio.tv/link"));
  // Lien d'addon repris de la salle 2 (dernière programmation), jamais sans la clé Gemini gardée.
  assert.ok(html.includes('lu("derniere-programmation")'));
  assert.ok(html.includes('lu("cle-gemini")'));
  assert.match(html, /<meta name="robots" content="noindex">/);
});

test("bouton_tout_envoyer_billet_et_guide", async () => {
  // Le billet et l'étape 7 ouvrent la page avec leurs liens dans l'ancre (jamais envoyée au serveur).
  const { SALLE2_JS } = await import("../worker/page.js");
  const { GUIDE_JS, guidePage } = await import("../worker/guide.js");
  assert.match(SALLE2_JS, /"[/]compte-nuvio#" \+ new URLSearchParams\(\{ lien: \$\("u-manifest"\)/);
  assert.match(GUIDE_JS, /new URLSearchParams\(\{ lien: \$id\("u-cat"\)/);
  assert.match(GUIDE_JS, /q[.]append\("source", lien\)/);
  assert.match(GUIDE_JS, /"[/]compte-nuvio#" \+ q/);
  // L'envoi est au bout de l'étape 8 ; les addons de sources se collent dans leur carte.
  const html = guidePage({ origin: O });
  assert.match(html, /id="envoi"/);
  for (const id of ["lumio", "streamfusion", "wastream"]) assert.match(html, new RegExp('data-source="' + id + '"'));
  assert.match(guidePage({ origin: O }), /data-compte-nuvio/);
});

test("page_compte_nuvio_remplit_les_liens", () => {
  // Le script tourne comme dans le navigateur. L'outil de Cloudflare ajoute des appels à __name dans les fonctions
  // recopiées telles quelles (fusionAddons…) : on en met un en tête du script ; sans « var __name », il plantait
  // et aucun lien n'était rempli.
  const html = compteNuvioPage({ origin: O });
  const js = /<script>([\s\S]*?)<\/script>/.exec(html)[1].replace("(() => {", "(() => { __name(() => {}, \"essai\");");
  const els = {};
  const el = (id) => els[id] || (els[id] = { id, value: "", hidden: false, textContent: "", className: "", checked: true, dataset: {}, addEventListener() {}, append() {} });
  const lien = O + "/fAbcdefghijklmnop/manifest.json", affiches = "https://affichesfr.pages.dev/maison/{type}/{shape}/{id}.jpg";
  vm.runInNewContext(js, { document: { getElementById: el, createElement: () => el(String(Math.random())) },
    location: { hash: "#" + new URLSearchParams({ lien, affiches }), origin: O }, localStorage: { getItem: () => null, setItem() {} },
    URLSearchParams, URL, fetch: () => Promise.reject(new Error("hors ligne")), setTimeout, clearTimeout, crypto: globalThis.crypto });
  assert.equal(els.lien.value, lien);
  assert.equal(els.affiches.value, affiches);
});

// Nuvio PC et téléphone (plateformes « desktop » et « mobile ») : le lien des affiches est un champ texte des réglages
// (custom_poster_url_pattern), pas le format de la TV ; le reste des réglages est gardé.
test("affiches_sur_pc_et_telephone", () => {
  const lien = "https://affiches.example/{type}/{shape}/{id}.jpg?s=x";
  const avant = { version: 4, features: { theme_settings: { a: 1 }, custom_poster_url_pattern: "", custom_poster_enabled_screens: "home" } };
  const apres = avecAffichesAppli(avant, lien);
  assert.equal(apres.features.custom_poster_url_pattern, lien);
  assert.deepEqual(apres.features.theme_settings, { a: 1 });
  assert.equal(apres.features.custom_poster_enabled_screens, "home");
  assert.equal(apres.version, 4);
  // Appareil qui n'a jamais envoyé ses réglages : rien à écrire (un réglage presque vide effacerait les siens).
  assert.equal(avecAffichesAppli(null, lien), null);
  assert.equal(avecAffichesAppli({}, lien), null);
});

test("envoi_des_affiches_aux_trois_appareils", () => {
  const html = compteNuvioPage({ origin: "https://x" });
  assert.match(html, /p_platform: "tv"/);
  assert.ok(html.includes('["desktop", "le PC"]') && html.includes('["mobile", "le téléphone"]'));
  assert.match(html, /const avecAffichesAppli = function avecAffichesAppli/);
});

// Mes profils → profils Nuvio : même nom d'abord (accents et majuscules oubliés), le principal au profil 1 sinon.
test("profils_associes_par_leur_nom", () => {
  const nos = [{ i: "fMoi", n: "Catalogue FR" }, { i: "fLeo", n: "Léo" }, { i: "fEmma", n: "Emma" }];
  const nuvio = [{ profile_index: 1, name: "Enzo" }, { profile_index: 2, name: "leo " }, { profile_index: 3, name: "Invité" }];
  assert.deepEqual(associerProfils(nuvio, nos), ["fMoi", "fLeo", ""]);
  // Le principal porte le nom d'un autre profil Nuvio : il y va, et le profil 1 ne reçoit rien d'office.
  assert.deepEqual(associerProfils([{ profile_index: 1, name: "Papa" }, { profile_index: 2, name: "Catalogue FR" }], nos), ["", "fMoi"]);
  // Deux profils Nuvio du même nom : un seul reçoit le lien.
  assert.deepEqual(associerProfils([{ profile_index: 2, name: "Emma" }, { profile_index: 3, name: "Emma" }], nos), ["fEmma", ""]);
  assert.deepEqual(associerProfils([], nos), []);
});

test("export_des_vus_par_profil", async () => {
  const { lignesVus, versCsv } = await import("../worker/compte-nuvio.js");
  const t = Date.UTC(2026, 10, 1, 12, 0);
  const lignes = lignesVus([
    { profil: { profile_index: 1, name: "Moi" },
      vus: [
        { content_id: "tt0133093", content_type: "movie", title: "Matrix", watched_at: t },
        { content_id: "tt0903747", content_type: "series", title: "Breaking Bad", season: 1, episode: 2, watched_at: t + 60000 },
      ],
      enCours: [
        { content_id: "tt0903747", content_type: "series", season: 1, episode: 2, position: 100, duration: 200, last_watched: t },   // déjà vu : sauté
        { content_id: "tt0903747", content_type: "series", season: 1, episode: 3, position: 50, duration: 200, last_watched: t + 120000 },
      ] },
    { profil: { profile_index: 2, name: "" }, vus: [{ content_id: "tmdb:1", content_type: "movie", title: "A; \"b\"", watched_at: Math.round(t / 1000) }], enCours: null },
  ]);
  assert.deepEqual(lignes.map((l) => [l.profil, l.statut, l.titre, l.saison, l.episode, l.avancement]), [
    ["Moi", "En cours", "Breaking Bad", 1, 3, "25 %"],
    ["Moi", "Vu", "Breaking Bad", 1, 2, ""],
    ["Moi", "Vu", "Matrix", "", "", ""],
    ["Profil 2", "Vu", "A; \"b\"", "", "", ""],
  ]);
  assert.equal(lignes[2].type, "Film");
  assert.equal(lignes[2].imdb, "https://www.imdb.com/title/tt0133093/");
  assert.equal(lignes[3].imdb, "");
  assert.match(lignes[3].date, /^2026-11-0[12] \d\d:\d\d$/);   // secondes reconnues
  const csv = versCsv(lignes);
  assert.ok(csv.startsWith("\uFEFFProfil;Statut;Type;Titre;"));
  assert.ok(csv.includes(';"A; ""b""";'));
  assert.equal(csv.split("\r\n").length, 6);
  assert.deepEqual(lignesVus([]), []);
});

test("page_compte_nuvio_a_l_export", () => {
  const html = compteNuvioPage({ origin: O });
  for (const id of ["b-export", "export-csv", "export-json", "export-etat"]) assert.ok(html.includes('id="' + id + '"'), id);
  assert.ok(html.includes("sync_pull_watched_items") && html.includes("sync_pull_watch_progress"));
});

test("les deux adresses du site : l'ancien addon est remplacé, pas doublé", () => {
  const ancienne = "https://nuvio-assets.xnzxflix.workers.dev", courte = "https://cataloguefr.pages.dev";
  const liste = fusionAddons([{ url: ancienne + "/manifest.json", sort_order: 0 }], courte + "/manifest.json", courte, [], [ancienne, courte]);
  assert.deepEqual(liste.map((a) => a.url), [courte + "/manifest.json"]);
});

test("bascule : tout est gardé, seules les adresses et l'identifiant changent", async () => {
  const avant = "https://nuvio-assets.xnzxflix.workers.dev", ici = "https://cataloguefr.pages.dev";
  const accueil = { items: [{ addon_id: "com.xnzx07.catalogue-fr", catalog_id: "x", enabled: false, custom_title: "À moi" }] };
  assert.deepEqual(migrer(accueil, pairesBascule()), { items: [{ addon_id: "fr.catalogue", catalog_id: "x", enabled: false, custom_title: "À moi" }] });
  assert.equal(migrer({ a: "autre" }, pairesBascule()), null);

  const html = compteNuvioPage({ origin: ici });
  assert.ok(!html.includes("xnzx"));
  const js = /<script>([\s\S]*?)<\/script>/.exec(html)[1].replace("(() => {", "(() => { __name(() => {}, \"essai\");");
  const els = {}, clics = {}, envois = {};
  const el = (id) => els[id] || (els[id] = { id, value: "", hidden: false, textContent: "", className: "", checked: true, dataset: {}, append() {}, focus() {}, scrollIntoView() {},
    addEventListener(t, f) { if (t === "click") clics[id] = f; } });
  const repond = (d) => Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify(d), json: async () => d });
  const fetch = (u, o) => {
    const a = String(u);
    if (a.includes("well-known")) return repond({ backend_url: "https://n.test", publishable_key: "k" });
    if (a.includes("sync_push_")) { envois[a.split("/").pop()] = JSON.parse(o.body); return repond(null); }
    if (a.includes("/rest/v1/addons")) return repond([{ url: avant + "/fAbc/manifest.json", name: "Mon nom", enabled: true, sort_order: 0 }]);
    if (a.includes("pull_collections")) return repond([{ collections_json: [{ id: "g", folders: [{ coverImageUrl: "https://raw.githubusercontent.com/xnzx07/nuvio-assets/main/a.png" }] }] }]);
    if (a.includes("pull_home")) return repond([{ settings_json: accueil }]);
    if (a.includes("settings_blob")) return repond([]);
    if (a.includes("pull_profiles")) return repond([{ profile_index: 1, name: "Moi" }]);
    return repond({ id: "fr.catalogue" });
  };
  vm.runInNewContext(js, { document: { getElementById: el, createElement: () => el(String(Math.random())), querySelectorAll: () => [] },
    location: { hash: "", origin: ici }, localStorage: { getItem: (k) => (/nuvio/i.test(k) ? JSON.stringify({ acces: "a.b.c", renouv: "r" }) : null), setItem() {} },
    URLSearchParams, URL, fetch, atob, matchMedia: () => ({ matches: true }), setTimeout, clearTimeout, clearInterval, crypto: globalThis.crypto });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(els["b-bascule"].hidden, false);
  await clics.basculer();
  assert.equal(envois.sync_push_addons.p_addons[0].url, ici + "/fAbc/manifest.json");
  assert.equal(envois.sync_push_addons.p_addons[0].name, "Mon nom");
  assert.equal(envois.sync_push_collections.p_collections_json[0].folders[0].coverImageUrl, ici + "/img/main/a.png");
  assert.equal(envois.sync_push_home_catalog_settings.p_settings_json.items[0].addon_id, "fr.catalogue");
  assert.equal(envois.sync_push_profile_settings_blob, undefined);
});

test("bascule : le profil encore à l'ancienne adresse est nommé, et le bloc suit les envois", async () => {
  const avant = "https://nuvio-assets.xnzxflix.workers.dev", ici = "https://cataloguefr.pages.dev";
  const js = /<script>([\s\S]*?)<\/script>/.exec(compteNuvioPage({ origin: ici }))[1].replace("(() => {", "(() => { __name(() => {}, \"essai\");");
  const els = {}, clics = {};
  const el = (id) => els[id] || (els[id] = { id, value: "", hidden: false, textContent: "", className: "", checked: true, dataset: {}, append() {}, focus() {}, scrollIntoView() {},
    addEventListener(t, f) { if (t === "click") clics[id] = f; } });
  const addon = (base) => [{ url: base + "/fAbc/manifest.json", enabled: true, sort_order: 0 }];
  // Le profil 3 prend les addons du principal : sa vieille liste ne sert plus, elle ne compte pas.
  const comptes = { 1: addon(ici), 2: addon(avant), 3: addon(avant) };
  const repond = (d) => Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify(d), json: async () => d });
  const fetch = (u, o) => {
    const a = String(u);
    if (a.includes("well-known")) return repond({ backend_url: "https://n.test", publishable_key: "k" });
    if (a.includes("sync_push_addons")) { const c = JSON.parse(o.body); comptes[c.p_profile_id] = c.p_addons; return repond(null); }
    if (a.includes("/rest/v1/addons")) return repond(comptes[/profile_id=eq\.(\d+)/.exec(a)[1]]);
    if (a.includes("pull_profiles")) return repond([{ profile_index: 1, name: "Moi" }, { profile_index: 2, name: "Salon" }, { profile_index: 3, name: "Invité", uses_primary_addons: true }]);
    if (a.includes("/rest/")) return repond([]);
    return repond({ id: "fr.catalogue" });
  };
  vm.runInNewContext(js, { document: { getElementById: el, createElement: () => el(String(Math.random())), querySelectorAll: () => [] },
    location: { hash: "", origin: ici }, localStorage: { getItem: (k) => (/nuvio/i.test(k) ? JSON.stringify({ acces: "a.b.c", renouv: "r" }) : null), setItem() {} },
    URLSearchParams, URL, fetch, atob, matchMedia: () => ({ matches: true }), setTimeout, clearTimeout, clearInterval, crypto: globalThis.crypto });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(els["b-bascule"].hidden, false);
  assert.match(els["bascule-aide"].textContent, /Salon/);
  assert.doesNotMatch(els["bascule-aide"].textContent, /Moi|Invité/);
  // Un envoi dans ce profil remplace l'ancien lien : le bloc disparaît sans recharger.
  Object.assign(el("lien"), { value: ici + "/fAbc/manifest.json" });
  Object.assign(el("profil"), { value: "2", selectedOptions: [] });
  for (const id of ["e-coll", "e-acc", "e-aff"]) el(id).checked = false;
  await clics.envoyer();
  assert.equal(els["b-bascule"].hidden, true);
});

test("connexion : un appareil dont l'horloge avance ne voit pas son code déjà expiré", async () => {
  const ici = "https://cataloguefr.pages.dev";
  const js = /<script>([\s\S]*?)<\/script>/.exec(compteNuvioPage({ origin: ici }))[1].replace("(() => {", "(() => { __name(() => {}, \"essai\");");
  const els = {}, clics = {}, tours = [];
  const el = (id) => els[id] || (els[id] = { id, value: "", hidden: false, textContent: "", className: "", dataset: {}, append() {}, focus() {}, scrollIntoView() {},
    addEventListener(t, f) { if (t === "click") clics[id] = f; } });
  const repond = (d) => Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify(d), json: async () => d });
  const demandes = [];
  const fetch = (u) => {
    const a = String(u);
    demandes.push(a);
    if (a.includes("well-known")) return repond({ backend_url: "https://n.test", publishable_key: "k" });
    // Vu d'un appareil en avance d'une heure, les 5 minutes du serveur sont finies depuis longtemps.
    if (a.includes("start_device_login_session")) return repond([{ user_code: "ABC123", device_code: "d", verification_uri_complete: "https://nuvio.tv/link?code=ABC123", expires_at: new Date(Date.now() - 55 * 60000).toISOString(), poll_interval_seconds: 3 }]);
    return repond([{ status: "pending" }]);
  };
  vm.runInNewContext(js, { document: { getElementById: el, createElement: () => el(String(Math.random())), querySelectorAll: () => [], head: { append() {} } },
    location: { hash: "", origin: ici }, localStorage: { getItem: () => null, setItem() {} },
    chargerQr: () => new Promise(() => {}), URLSearchParams, URL, fetch, atob, matchMedia: () => ({ matches: true }), setTimeout: (f) => tours.push(f), clearTimeout() {}, setInterval: () => 1, clearInterval() {}, crypto: globalThis.crypto });
  await clics.connecter();
  assert.match(els.reste.textContent, /expire dans (5:00|4:5\d)/);
  await tours.at(-1)();
  assert.ok(demandes.some((a) => a.includes("poll_tv_login_session")), "la page attend l'accord au lieu de dire « expiré »");
});

// L'ancre peut être écrite par n'importe qui (un lien envoyé sur Discord) : ce que le guide de ce navigateur n'a pas
// préparé ne part pas tout seul dans le compte.
function ouvrirAvecAncre(ancre, garde = {}) {
  const js = /<script>([\s\S]*?)<\/script>/.exec(compteNuvioPage({ origin: O }))[1];
  const els = {};
  const el = (id) => els[id] || (els[id] = { id, value: "", hidden: false, textContent: "", className: "", checked: true, dataset: {}, addEventListener() {}, append() {} });
  vm.runInNewContext(js, { document: { getElementById: el, createElement: () => el(String(Math.random())) },
    location: { hash: "#" + new URLSearchParams(ancre), origin: O, pathname: "/compte-nuvio" }, history: { replaceState() {} },
    localStorage: { getItem: (k) => (k in garde ? garde[k] : null), setItem() {} },
    URLSearchParams, URL, fetch: () => Promise.reject(new Error("hors ligne")), setTimeout, clearTimeout, crypto: globalThis.crypto });
  return els;
}
const CLE_AD = "abcdefghij0123456789";
const torrentio = (cle) => "https://torrentio.strem.fun/language=french|debridoptions=nocatalog|alldebrid=" + cle + "/manifest.json";
const OS = "https://opensubtitles-v3.strem.io/manifest.json";

test("ancre_les_sources_du_guide_restent_cochees", () => {
  const els = ouvrirAvecAncre([["source", "https://lumio.exemple/abc/manifest.json"], ["nom", "Lumio"], ["source", torrentio(CLE_AD)], ["nom", "Torrentio"], ["source", OS], ["nom", "OpenSubtitles"]],
    { "ad-key": CLE_AD, "guide-src-lumio": "stremio://lumio.exemple/abc/manifest.json" });
  assert.equal(els["e-src"] ? els["e-src"].checked : true, true);
  assert.match(els["src-noms"].textContent, /^Lumio, Torrentio, OpenSubtitles /);
});

test("ancre_une_source_inconnue_est_decochee_et_son_site_affiche", () => {
  for (const url of ["https://pirate.exemple/manifest.json", torrentio("clePirate0123456789")]) {
    const els = ouvrirAvecAncre([["source", url], ["nom", "Torrentio de confiance"]], { "ad-key": CLE_AD });
    assert.equal(els["e-src"].checked, false, url);
    assert.ok(els["src-noms"].textContent.includes(new URL(url).hostname), url);
    assert.ok(!els["src-noms"].textContent.includes("de confiance"), url);
  }
});

test("ancre_un_serveur_d_affiches_inconnu_est_ignore", () => {
  const els = ouvrirAvecAncre({ affiches: "https://pirate.exemple/maison/{type}/{shape}/{id}.jpg" });
  assert.ok(els.affiches.value.startsWith("https://affichesfr.pages.dev/"), els.affiches.value);
});
