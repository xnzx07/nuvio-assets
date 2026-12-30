import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker, { oublierInfos } from "../worker/index.js";
import { smartSearch, prepareWords, personSplits, genreQuery, genreParams } from "../worker/search.js";

// Recherche : plusieurs personnes ensemble (« pacino de niro ») et genre + époque (« horreur années 80 »), avec un
// TMDB simulé. Les recherches d'avant (titre, personne seule, studio, année) ne doivent pas changer.

const film = (id, title, year, votes, extra = {}) => ({ id, title, original_title: title, release_date: `${year}-06-01`,
  vote_count: votes, popularity: votes / 100, poster_path: `/${id}.jpg`, genre_ids: [18], ...extra });
const serie = (id, name, year, votes, extra = {}) => ({ id, name, original_name: name, first_air_date: `${year}-01-01`,
  vote_count: votes, popularity: votes / 100, poster_path: `/${id}.jpg`, genre_ids: [18], ...extra });
const personne = (id, name, dept, votes) => ({ id, name, known_for_department: dept, popularity: 5,
  known_for: [{ media_type: "movie", id: id * 10, vote_count: votes }] });

const PACINO = personne(1158, "Al Pacino", "Acting", 20000);
const DE_NIRO = personne(380, "Robert De Niro", "Acting", 25000);
const SCORSESE = personne(1032, "Martin Scorsese", "Directing", 25000);
const HANKS = personne(31, "Tom Hanks", "Acting", 30000);
const RYAN = personne(5344, "Meg Ryan", "Acting", 5000);
const FROST = personne(11108, "Nick Frost", "Acting", 8000);
const NIXON = personne(38025, "Cynthia Nixon", "Acting", 6000);
const NOLAN = personne(525, "Christopher Nolan", "Directing", 35000);
// Un acteur presque inconnu (popularité < 1) avec un petit rôle dans un très gros film (Avengers : L'Ère d'Ultron).
const JULIAN_BLEACH = { ...personne(5000, "Julian Bleach", "Acting", 25000), popularity: 0.99 };
// La chanteuse JoJo (popularité 1,67) et Alfred Hitchcock (3,98).
const JOJO = { ...personne(5001, "JoJo", "Acting", 1854), popularity: 1.67 };
const R_MADDEN = { ...personne(1337, "Richard Madden", "Acting", 28238), popularity: 2.65 };
const HITCHCOCK = { ...personne(2636, "Alfred Hitchcock", "Directing", 11367), popularity: 3.98 };
// Katie Holmes (Batman Begins) : son nom est aussi celui des Sherlock Holmes, plus vus qu'elle à eux tous.
const K_HOLMES = personne(18997, "Katie Holmes", "Acting", 21000);

const HEAT = film(949, "Heat", 1995, 8800);
const PARRAIN2 = film(240, "Le Parrain, 2e partie", 1974, 14500);
const IRISHMAN = film(398978, "The Irishman", 2019, 7800);
const SCARFACE = film(111, "Scarface", 1983, 13500);
const CASINO = film(524, "Casino", 1995, 6000);
const SEATTLE = film(858, "Nuits blanches à Seattle", 1993, 2800);
const MESSAGE = film(9489, "Vous avez un mess@ge", 1998, 3400);
const FROST_NIXON = film(11499, "Frost / Nixon, l'heure de vérité", 2009, 2000, { original_title: "Frost/Nixon" });

const CREDITS = {
  // Scarface : De Niro y a une voix non créditée (données TMDB) ; un montage d'archives avec les deux.
  "1158/movie": { cast: [{ ...HEAT, character: "Vincent Hanna", order: 0 }, { ...PARRAIN2, character: "Michael", order: 0 },
    { ...IRISHMAN, character: "Jimmy Hoffa", order: 1 }, { ...SCARFACE, character: "Tony Montana", order: 0 },
    { ...film(126314, "Final Cut", 2012, 92), character: "(archive footage)" }] },
  "380/movie": { cast: [{ ...HEAT, character: "Neil McCauley", order: 1 }, { ...PARRAIN2, character: "Vito", order: 1 },
    { ...IRISHMAN, character: "Frank Sheeran", order: 0 }, { ...SCARFACE, character: "Voice (uncredited)" },
    { ...CASINO, character: "Ace", order: 0 }, { ...film(126314, "Final Cut", 2012, 92), character: "(archive footage)" },
    { ...film(77, "Pacino et De Niro : la conversation", 2005, 50, { genre_ids: [99] }), character: "Self" }] },
  "1032/movie": { crew: [{ ...CASINO, job: "Director" }, { ...IRISHMAN, job: "Director" }, { ...film(500, "Shutter Island", 2010, 25000), job: "Director" },
    { ...HEAT, job: "Producer" }] },
  "31/movie": { cast: [{ ...SEATTLE, order: 0 }, { ...MESSAGE, order: 0 }, { ...film(13, "Forrest Gump", 1994, 28000), order: 0 }] },
  "5344/movie": { cast: [{ ...SEATTLE, order: 1 }, { ...MESSAGE, order: 1 }, { ...film(639, "Quand Harry rencontre Sally", 1989, 4000), order: 1 }] },
  "5000/movie": { cast: [{ ...film(99861, "Avengers : L'Ère d'Ultron", 2015, 25000), order: 30 }, { ...film(14784, "The Fall", 2008, 1600), order: 5 }] },
  "5001/tv": { cast: [{ ...serie(9103, "Une série de JoJo", 2010, 300), episode_count: 10 }] },
  "1337/movie": { cast: [{ ...film(1771, "Les Éternels", 2021, 7000), order: 0 }, { ...film(530915, "1917", 2019, 13000), order: 1 }] },
  "18997/movie": { cast: [{ ...film(272, "Batman Begins", 2005, 21000), order: 1 }] },
  "2636/movie": { crew: [{ ...film(539, "Psychose", 1960, 11367), job: "Director" }, { ...film(426, "Sueurs froides", 1958, 6572), job: "Director" }] },
  "11108/movie": { cast: [{ ...film(4638, "Hot Fuzz", 2007, 7000), order: 1 }, { ...film(9999, "Un film ensemble", 2015, 400), order: 2 }] },
  "38025/movie": { cast: [{ ...film(9999, "Un film ensemble", 2015, 400), order: 0 }] },
  "525/movie": { crew: [{ ...film(27205, "Inception", 2010, 38000), job: "Director" }, { ...film(157336, "Interstellar", 2014, 37000), job: "Director" }] },
  // Séries : le talk-show (« Self ») ne compte pas.
  "1158/tv": { cast: [{ ...serie(70, "Angels in America", 2003, 400), episode_count: 6 }, { ...serie(71, "Talk-show", 1990, 300, { genre_ids: [10767] }), character: "Self" }] },
  "380/tv": { cast: [{ ...serie(70, "Angels in America", 2003, 400), episode_count: 1 }, { ...serie(71, "Talk-show", 1990, 300, { genre_ids: [10767] }), character: "Self" },
    { ...serie(72, "Zero Day", 2025, 300), episode_count: 6 }] },
};

const PEOPLE = {
  pacino: [PACINO], "de niro": [DE_NIRO], scorsese: [SCORSESE], "tom hanks": [HANKS], "meg ryan": [RYAN],
  frost: [FROST], nixon: [NIXON], nolan: [NOLAN], bleach: [JULIAN_BLEACH], jojo: [JOJO], hitchcock: [HITCHCOCK], madden: [R_MADDEN], holmes: [K_HOLMES],
};

// Résultats des recherches de titres (requête sans accents → résultats).
const TITLES = {
  heat: [HEAT], "frost nixon": [FROST_NIXON], "bonnie and clyde": [film(475, "Bonnie et Clyde", 1968, 2000, { original_title: "Bonnie and Clyde" })],
  "dune 2021": [film(438631, "Dune", 2021, 14000)], dune: [film(438631, "Dune", 2021, 14000), film(841, "Dune", 1985, 3000)],
  thriller: [film(9000, "Thriller", 1983, 900)], "annees 80": [film(8000, "Les Années 80", 1983, 120)],
  1917: [film(530915, "1917", 2020, 13000)], "les annees folles": [film(8001, "Les Années folles", 1960, 40)],
  "harry potter": [film(671, "Harry Potter à l'école des sorciers", 2001, 28000, { original_title: "Harry Potter and the Philosopher's Stone" })],
  "tom et jerry": [film(15602, "Tom et Jerry, le film", 1992, 600)],
  bleach: [film(9100, "Bleach", 2018, 599), film(9101, "Bleach : Memories of Nobody", 2006, 239)],
  jojo: [serie(45790, "JoJo's Bizarre Adventure", 2012, 1686)],
  // « madden » : le film du 18 novembre 2026, 62 votes mais très en vue, devant Richard Madden
  madden: [film(1131943, "Madden", 2026, 62, { popularity: 68.3 }), film(1076167, "Madden", 2023, 3, { popularity: 0.6 })],
  holmes: [film(10528, "Sherlock Holmes", 2009, 14000), film(58574, "Sherlock Holmes : Jeu d'ombres", 2011, 10000),
    film(497582, "Enola Holmes", 2020, 6500)],
  hitchcock: [film(112336, "Hitchcock", 2012, 1677), film(9102, "Hitchcock : la face cachée du maître du suspense", 2022, 20)],
  // la suite annoncée pour l'an prochain : 0 vote, mais on en parle
  beekeeper: [film(866398, "The Beekeeper", 2024, 3500), film(1300001, "The Beekeeper 2", 2099, 0, { popularity: 6 }),
    film(1300002, "Beekeeper inconnu", 2099, 0, { popularity: 0.3 })],
};

const HORREUR_80 = [film(4488, "Vendredi 13", 1980, 3500, { genre_ids: [27] }), film(694, "Shining", 1980, 18000, { genre_ids: [27] }),
  film(1091, "The Thing", 1982, 7500, { genre_ids: [27] })];
const WESTERNS = [film(68718, "Django Unchained", 2012, 27000, { genre_ids: [37] }), film(429, "Le Bon, la Brute et le Truand", 1966, 9000, { genre_ids: [37] })];

const norm = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
let calls;
beforeEach(() => { calls = []; });

/** search et api comme runSearch (index.js), budget compris, avec le TMDB simulé ci-dessus. */
function fakeTmdb(budget = 22) {
  let left = budget;
  const search = async (q, page, extra = {}) => {
    calls.push({ path: "search", q, page, extra });
    if (left-- <= 0) return {};
    if (extra.language || page > 1) return { results: [] };
    return { results: (TITLES[norm(q)] || []).map((it) => ({ ...it })), total_pages: 1 };
  };
  const api = async (path, params = {}) => {
    calls.push({ path, params });
    if (left-- <= 0) return {};
    if (path === "/search/person") return { results: PEOPLE[norm(params.query)] || [] };
    const c = /^\/person\/(\d+)\/(movie|tv)_credits$/.exec(path);
    if (c) return CREDITS[`${c[1]}/${c[2]}`] || { cast: [], crew: [] };
    if (path === "/discover/movie" && params.with_genres === "27" && params["primary_release_date.gte"] === "1980-01-01") {
      return { results: Number(params.page) > 1 ? [film(9377, "La Mouche", 1986, 4000)] : HORREUR_80, total_pages: 3 };
    }
    if (path === "/discover/movie" && params.with_genres === "37") return { results: WESTERNS, total_pages: 5 };
    if (path === "/discover/movie" && params.with_genres === "53") return { results: [film(807, "Seven", 1995, 20000, { genre_ids: [53] })], total_pages: 5 };
    if (path === "/discover/tv" && params.with_keywords === "315058") return { results: [serie(1622, "Supernatural", 2005, 8700)], total_pages: 5 };
    return { results: [] };
  };
  return { search, api, left: () => left };
}

const VOCAB = prepareWords({ star: 200, wars: 100, fight: 80, club: 90, pacino: 1, niro: 1, scorsese: 1, dicaprio: 1, winslet: 1,
  frost: 2, nixon: 2, harry: 67, potter: 42, guerre: 91, haine: 10, kramer: 3, contre: 50 });
async function cherche(q, kind = "movie", page = 1, budget = 22) {
  const t = fakeTmdb(budget), trace = {}, stats = {};
  const out = await smartSearch(q, page, t.search, kind, t.api, { words: async () => VOCAB, trace, stats });
  return { out, names: out.map((it) => it.title || it.name), trace, stats, used: budget - t.left() };
}
const personSearches = () => calls.filter((c) => c.path === "/search/person").map((c) => norm(c.params.query));

// ---------- découpage en personnes ----------
test("decoupage_en_plusieurs_personnes", () => {
  assert.deepEqual(personSplits("pacino de niro", VOCAB), [["pacino", "de niro"]]);
  assert.deepEqual(personSplits("De Niro et Pacino", VOCAB), [["de niro", "pacino"]]);
  assert.deepEqual(personSplits("tom hanks meg ryan", VOCAB), [["tom hanks", "meg ryan"]]);
  assert.deepEqual(personSplits("Leonardo DiCaprio Kate Winslet", VOCAB), [["leonardo dicaprio", "kate winslet"]]);
  assert.deepEqual(personSplits("scorsese de niro", VOCAB), [["scorsese", "de niro"]]);
  assert.deepEqual(personSplits("samuel l jackson, john travolta", VOCAB), [["samuel l jackson", "john travolta"]]);
  assert.deepEqual(personSplits("pacino, de niro & pesci", VOCAB), [["pacino", "de niro", "pesci"]]);
  assert.deepEqual(personSplits("jean-paul belmondo alain delon", VOCAB)[0], ["jean paul belmondo", "alain delon"]);
  assert.deepEqual(personSplits("dicaprio winslet", VOCAB), [["dicaprio", "winslet"]]);
  // Jamais plus de 4 noms à chercher.
  for (const q of ["jennifer aniston courteney cox", "tommy lee jones will smith", "keanu reeves laurence fishburne carrie anne moss"]) {
    assert.ok(new Set(personSplits(q, VOCAB).flat()).size <= 4, q);
  }
});

test("titres_qui_ne_sont_pas_des_personnes", () => {
  for (const q of ["harry potter", "tom et jerry", "thelma et louise", "harry et sally", "bonnie and clyde", "jules et jim",
    "romeo et juliette", "la haine", "kramer contre kramer", "star wars", "fight club", "omar sy", "robert de niro", "al pacino",
    "1917", "dune 2", "the boys saison 4", "max et les ferrailleurs", "le diner de cons", "nolan", "la guerre des mondes"]) {
    assert.deepEqual(personSplits(q, VOCAB), [], q);
  }
  // Sans vocabulaire : pas de noms de famille seuls (on ne sait pas si ce sont des mots de titres).
  assert.deepEqual(personSplits("dicaprio winslet", null), []);
});

// ---------- genre et époque ----------
test("genre_et_epoque_reconnus", () => {
  const g = (q, kind = "movie") => {
    const r = genreQuery(q, kind);
    return r && { genres: r.with_genres, kw: r.with_keywords, from: r.from, to: r.to, country: r.country, lang: r.lang, bare: r.bare };
  };
  const base = { kw: "", country: null, lang: null, bare: false };
  assert.deepEqual(g("horreur années 80"), { ...base, genres: "27", from: 1980, to: 1989 });
  assert.deepEqual(g("les films d'horreur des années 80"), { ...base, genres: "27", from: 1980, to: 1989 });
  assert.deepEqual(g("comédie des années 90"), { ...base, genres: "35", from: 1990, to: 1999 });
  assert.deepEqual(g("film de guerre 70s"), { ...base, genres: "10752", from: 1970, to: 1979 });
  assert.deepEqual(g("thriller 80's"), { ...base, genres: "53", from: 1980, to: 1989 });
  assert.deepEqual(g("western 1960"), { ...base, genres: "37", from: 1960, to: 1960 });
  assert.deepEqual(g("science-fiction 2010"), { ...base, genres: "878", from: 2010, to: 2010 });
  assert.deepEqual(g("SF années 2000"), { ...base, genres: "878", from: 2000, to: 2009 });
  assert.deepEqual(g("comédie romantique années 1990"), { ...base, genres: "35,10749", from: 1990, to: 1999 });
  assert.deepEqual(g("polar français"), { ...base, genres: "80", from: null, to: null, country: "FR" });
  assert.deepEqual(g("horreur coréen"), { ...base, genres: "27", from: null, to: null, country: "KR" });
  assert.deepEqual(g("animé années 2000", "series"), { ...base, genres: "16", from: 2000, to: 2009, lang: "ja" });
  assert.deepEqual(g("séries policières années 90", "series"), { ...base, genres: "80", from: 1990, to: 1999 });
  assert.deepEqual(g("dessin animé"), { ...base, genres: "16", from: null, to: null, bare: true });
  // Séries sans genre TMDB « horreur » : le mot-clé horror.
  assert.deepEqual(g("horreur", "series"), { ...base, genres: "", kw: "315058", from: null, to: null, bare: true });
  // Pas des genres : titres, époque seule, décennie bancale, genre sans équivalent pour ce type.
  for (const q of ["1917", "Les Années folles", "Années 80", "la guerre des mondes", "guerre des étoiles", "the boys saison 4",
    "dune 2021", "horreur années 85", "horreur années 80 1990", "nolan", "comédie la haine", "française"]) {
    assert.equal(genreQuery(q, "movie"), null, q);
  }
  assert.equal(genreQuery("enfants", "movie"), null);
});

test("genre_parametres_discover", () => {
  const p = genreParams(genreQuery("horreur années 80", "movie"), "movie");
  assert.equal(p.with_genres, "27");
  assert.equal(p["primary_release_date.gte"], "1980-01-01");
  assert.equal(p["primary_release_date.lte"], "1989-12-31");
  assert.equal(p.sort_by, "popularity.desc");
  assert.ok(p["vote_count.gte"] >= 100);                         // des titres connus
  assert.deepEqual(p.without_genres.split("|").sort(), ["16", "99"]);   // ni documentaires ni dessins animés
  const tv = genreParams(genreQuery("animé années 2000", "series"), "series", 2);
  assert.equal(tv["first_air_date.gte"], "2000-01-01");
  assert.equal(tv.with_original_language, "ja");
  assert.equal(tv.page, 2);
  assert.ok(!tv.without_genres.split("|").includes("16"));
  assert.ok(tv.without_genres.split("|").includes("10767"));
  const doc = genreParams(genreQuery("documentaire", "movie"), "movie");
  assert.ok(!(doc.without_genres || "").split("|").includes("99"));
  // Une seule année, un autre pays : moins de votes exigés.
  assert.ok(genreParams(genreQuery("western 1960", "movie"), "movie")["vote_count.gte"] < p["vote_count.gte"]);
});

// ---------- recherche complète ----------
test("deux_acteurs_ensemble", async () => {
  for (const q of ["pacino de niro", "de niro et pacino", "films avec pacino et de niro"]) {
    calls = [];
    const r = await cherche(q);
    assert.match(r.trace.head, /^ensemble /, q);
    // Les plus connus d'abord ; ni rôle non crédité (Scarface), ni archives, ni documentaire.
    assert.deepEqual(r.names.slice(0, 3), ["Le Parrain, 2e partie", "Heat", "The Irishman"], q);
    assert.ok(!r.names.includes("Scarface") && !r.names.includes("Final Cut") && !r.names.some((n) => /conversation/.test(n)), q);
    assert.ok(r.stats.sure, q);                                   // pas besoin de Gemini
    assert.ok(r.used <= 12, `${q} : ${r.used} appels`);
    assert.ok(calls.every((c) => !String(c.path).startsWith("/discover")), q);
  }
  const r = await cherche("tom hanks meg ryan");
  assert.deepEqual(r.names.slice(0, 2), ["Vous avez un mess@ge", "Nuits blanches à Seattle"]);
});

test("acteur_et_realisateur", async () => {
  const r = await cherche("scorsese de niro");
  assert.equal(r.trace.head, "ensemble Martin Scorsese + Robert De Niro");
  // Réalisés par Scorsese, joués par De Niro : pas Heat (Scorsese n'y est que producteur… dans ce TMDB simulé).
  assert.deepEqual(r.names.slice(0, 2), ["The Irishman", "Casino"]);
  assert.ok(!r.names.includes("Heat") && !r.names.includes("Shutter Island"));
});

test("deux_acteurs_ensemble_series", async () => {
  const r = await cherche("pacino de niro", "series");
  assert.equal(r.names[0], "Angels in America");
  assert.ok(!r.names.includes("Talk-show"));
  assert.ok(calls.some((c) => c.path === "/person/1158/tv_credits"));
});

test("titre_avant_les_personnes", async () => {
  // « frost nixon » : deux personnes connues avec un film en commun, mais le titre Frost/Nixon reste devant.
  const r = await cherche("frost nixon");
  assert.equal(r.names[0], "Frost / Nixon, l'heure de vérité");
  assert.equal(r.names[1], "Un film ensemble");
  // Prénoms seuls : pas même une recherche de personnes.
  for (const q of ["bonnie and clyde", "tom et jerry", "harry potter"]) {
    calls = [];
    const t = await cherche(q);
    assert.equal(t.trace.head, null, q);
    assert.deepEqual(personSearches().filter((n) => n !== norm(q)), [], q);
    assert.equal(t.names[0], TITLES[norm(q)][0].title, q);
  }
});

// « bleach » : l'animé (et ses films), pas la filmographie de Julian Bleach, que seul un petit rôle dans un très gros
// film rendait « connu ». Une personne peu populaire ne passe plus devant un titre exact vu (300 votes et plus).
test("titre_avant_une_personne_peu_connue", async () => {
  const r = await cherche("bleach");
  assert.equal(r.trace.head, null);
  assert.equal(r.names[0], "Bleach");
});

// « jojo » : l'animé (1 686 votes) passe devant la chanteuse JoJo, pas assez populaire pour que ses titres phares
// (1 854 votes) comptent. « hitchcock » : Alfred Hitchcock est bien plus connu que le film Hitchcock (2012), qui reste
// en tête, suivi de ses films (pas des documentaires sur lui).
test("titre_proche_et_personne", async () => {
  assert.equal((await cherche("jojo", "series")).names[0], "JoJo's Bizarre Adventure");
  const h = await cherche("hitchcock");
  assert.deepEqual(h.names.slice(0, 3), ["Hitchcock", "Psychose", "Sueurs froides"]);
  assert.equal(h.trace.head, "titre puis personne Alfred Hitchcock");
});

test("titre_tout_juste_sorti_devant_la_personne", async () => {
  const r = await cherche("madden");
  assert.equal(r.names[0], "Madden");
  assert.ok(r.names.includes("Les Éternels") && r.names.includes("1917"));
  assert.equal(r.trace.head, "titre puis personne Richard Madden");
});

test("une_seule_personne_inchangee", async () => {
  const r = await cherche("nolan");
  assert.equal(r.trace.head, "personne Christopher Nolan");
  assert.deepEqual(r.names, ["Inception", "Interstellar"]);
  assert.deepEqual(personSearches(), ["nolan"]);
  assert.ok(!calls.some((c) => String(c.path).startsWith("/discover")));
});

// « holmes » donnait les films de Katie Holmes ; « marvel » dans Séries, ceux d'Elizabeth Marvel.
test("nom_de_famille_moins_vu_que_les_titres_qui_le_portent", async () => {
  const r = await cherche("holmes");
  assert.equal(r.trace.head, null);
  assert.deepEqual(r.names.slice(0, 3).sort(), ["Enola Holmes", "Sherlock Holmes", "Sherlock Holmes : Jeu d'ombres"]);
  assert.ok(!r.names.includes("Batman Begins"));
});

test("pas_de_noms_ni_de_genre_pour_un_titre", async () => {
  for (const q of ["dune 2021", "dune", "heat", "1917", "les annees folles", "annees 80"]) {
    calls = [];
    const r = await cherche(q);
    assert.equal(r.trace.head, null, q);
    assert.equal(r.names[0], TITLES[norm(q)][0].title, q);
    assert.ok(!calls.some((c) => String(c.path).startsWith("/discover")), q);
    assert.ok(personSearches().every((n) => n === norm(q)), q);
  }
});

test("genre_et_decennie", async () => {
  const r = await cherche("horreur années 80");
  assert.equal(r.trace.head, "genre horreur 1980-1989");
  assert.deepEqual(r.names.slice(0, 3), ["Vendredi 13", "Shining", "The Thing"]);
  assert.ok(r.stats.sure);
  // Pas de recherche de secours ni de personne : un appel discover en plus de la recherche habituelle.
  assert.ok(r.used <= 8, `${r.used} appels`);
  assert.equal(calls.filter((c) => c.path === "/discover/movie").length, 1);
  // Page suivante : la suite de la liste du genre, pas la recherche de titres.
  calls = [];
  const p2 = await cherche("horreur années 80", "movie", 2);
  assert.deepEqual(p2.names, ["La Mouche"]);
  assert.equal(calls.find((c) => c.path === "/discover/movie").params.page, 2);
});

test("genre_seul", async () => {
  // « western » : la liste des westerns (avant : un acteur nommé Western, des titres inconnus).
  const w = await cherche("western");
  assert.equal(w.trace.head, "genre western");
  assert.equal(w.names[0], "Django Unchained");
  // « thriller » : un titre connu porte exactement ce nom, la recherche reste celle d'avant.
  const t = await cherche("thriller");
  assert.equal(t.trace.head, null);
  assert.deepEqual(t.names, ["Thriller"]);
  calls = [];
  const t2 = await cherche("thriller", "movie", 2);
  assert.deepEqual(t2.names, []);
  assert.ok(!calls.some((c) => String(c.path).startsWith("/discover")));
  // Séries d'horreur : le mot-clé TMDB, faute de genre.
  const s = await cherche("horreur", "series");
  assert.equal(s.names[0], "Supernatural");
});

test("budget_des_nouvelles_recherches", async () => {
  // Au pire : 4 noms cherchés, 3 filmographies, la recherche de secours… toujours dans les 22 appels de runSearch.
  for (const [q, kind] of [["pacino, de niro et pesci", "movie"], ["jennifer aniston courteney cox", "series"],
    ["tommy lee jones will smith", "movie"], ["comédie romantique années 90", "movie"], ["animé", "series"]]) {
    calls = [];
    const r = await cherche(q, kind);
    assert.ok(r.used <= 20, `${q} : ${r.used} appels`);
  }
});

// ---------- par l'addon ----------
test("addon_genre_sans_gemini", async () => {
  oublierInfos();
  const store = new Map(), urls = [];
  globalThis.caches = { default: {
    match: async (req) => (store.has(req.url) ? new Response(store.get(req.url)) : undefined),
    put: async (req, res) => { store.set(req.url, await res.text()); },
  } };
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    urls.push(u);
    if (u.pathname === "/3/discover/movie" && u.searchParams.get("with_genres") === "27") return new Response(JSON.stringify({ results: HORREUR_80, total_pages: 1 }));
    const m = /^\/3\/movie\/(\d+)$/.exec(u.pathname);
    if (m) return new Response(JSON.stringify({ id: Number(m[1]), imdb_id: `tt${m[1]}` }));
    return new Response(JSON.stringify({ results: [] }));
  };
  // Avec une clé Gemini dans le lien : « horreur années 80 » ressemble à une description, mais c'est un genre.
  const cfg = Buffer.from(JSON.stringify({ k: "AIzaSyCleDeTest0123456789abcdefghijkl" })).toString("base64url");
  const res = await worker.fetch(new Request(`https://x/${cfg}/catalog/movie/recherche-films/search=${encodeURIComponent("horreur années 80")}.json`),
    { TMDB_API_KEY: "tmdb" }, { waitUntil: () => {} });
  const { metas } = await res.json();
  assert.deepEqual(metas.slice(0, 3).map((m) => [m.id, m.name, m.type]), [["tt4488", "Vendredi 13", "movie"], ["tt694", "Shining", "movie"], ["tt1091", "The Thing", "movie"]]);
  assert.ok(metas[0].poster);
  assert.ok(!urls.some((u) => u.hostname.includes("generativelanguage")), "Gemini appelé pour un genre");
  // 50 appels sortants au plus par requête (Cloudflare) : recherche + fiches.
  assert.ok(urls.length < 50, `${urls.length} appels`);
});

// « ichigo » : seulement des titres obscurs qui contiennent le mot (Ichigo 100%, 17 votes). C'est le héros de Bleach :
// Gemini est consulté, ses titres passent devant.
test("addon_titres_obscurs_gemini_consulte", async () => {
  oublierInfos();
  const store = new Map(), urls = [];
  globalThis.caches = { default: {
    match: async (req) => (store.has(req.url) ? new Response(store.get(req.url)) : undefined),
    put: async (req, res) => { store.set(req.url, await res.text()); },
  } };
  const BLEACH = serie(30984, "Bleach", 2004, 2306, { genre_ids: [16] });
  const ICHIGO = serie(20200, "Ichigo 100%", 2005, 17, { genre_ids: [16] });
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    urls.push(u);
    if (u.hostname.includes("generativelanguage")) return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ titles: [
      { title: "Bleach", title_fr: "Bleach", title_en: "Bleach", year: 2004, type: "serie", saga: false }] }) }] } }] }));
    if (u.pathname === "/3/search/tv") {
      const q = norm(u.searchParams.get("query"));
      return new Response(JSON.stringify({ results: q === "bleach" ? [BLEACH] : q === "ichigo" && u.searchParams.get("page") === "1" ? [ICHIGO] : [], total_pages: 1 }));
    }
    const m = /^\/3\/tv\/(\d+)$/.exec(u.pathname);
    if (m) return new Response(JSON.stringify({ id: Number(m[1]), external_ids: { imdb_id: `tt${m[1]}` } }));
    return new Response(JSON.stringify({ results: [] }));
  };
  const cfg = Buffer.from(JSON.stringify({ k: "AIzaSyCleDeTest0123456789abcdefghijkl" })).toString("base64url");
  const res = await worker.fetch(new Request(`https://x/${cfg}/catalog/series/recherche-series/search=ichigo.json`), { TMDB_API_KEY: "tmdb" }, { waitUntil: () => {} });
  const { metas } = await res.json();
  assert.deepEqual(metas.map((m) => m.name), ["Bleach", "Ichigo 100%"]);
  assert.ok(urls.some((u) => u.hostname.includes("generativelanguage")));
});

// « shingeki no kyojin » sans clé Gemini : TMDB ne connaît pas ce nom, AniList le traduit (Attack on Titan, 2013).
test("addon_anime_par_son_nom_japonais_sans_gemini", async () => {
  oublierInfos();
  const store = new Map(), urls = [];
  globalThis.caches = { default: {
    match: async (req) => (store.has(req.url) ? new Response(store.get(req.url)) : undefined),
    put: async (req, res) => { store.set(req.url, await res.text()); },
  } };
  const AOT = serie(1429, "L'Attaque des Titans", 2013, 7000, { original_name: "進撃の巨人", genre_ids: [16] });
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url));
    urls.push(u);
    // AniList par le relais du service d'affiches (AniList refuse Cloudflare).
    if (u.pathname === "/anilist.json" && u.searchParams.get("q") === "shingeki no kyojin") return new Response(JSON.stringify({ data: {
      a: { media: [{ title: { english: "Attack on Titan", romaji: "Shingeki no Kyojin" }, synonyms: [], format: "TV", startDate: { year: 2013 }, popularity: 1069303 }] },
      c: { characters: [] } } }));
    if (u.pathname === "/3/search/tv") {
      const q = norm(u.searchParams.get("query"));
      return new Response(JSON.stringify({ results: q === "attack on titan" && u.searchParams.get("language") === "en-US" ? [{ ...AOT, name: "Attack on Titan" }]
        : q === "l attaque des titans" || u.searchParams.get("query") === "進撃の巨人" ? [AOT] : [], total_pages: 1 }));
    }
    const m = /^\/3\/tv\/(\d+)$/.exec(u.pathname);
    if (m) return new Response(JSON.stringify({ id: Number(m[1]), external_ids: { imdb_id: `tt${m[1]}` } }));
    return new Response(JSON.stringify({ results: [] }));
  };
  const res = await worker.fetch(new Request(`https://x/catalog/series/recherche-series/search=${encodeURIComponent("shingeki no kyojin")}.json`), { TMDB_API_KEY: "tmdb" }, { waitUntil: () => {} });
  const { metas } = await res.json();
  assert.equal(metas[0] && metas[0].name, "L'Attaque des Titans");
  assert.ok(!urls.some((u) => u.hostname.includes("generativelanguage")));
});

// « walter white » : ni un titre ni une personne pour TMDB. Wikidata : le personnage de Breaking Bad (identifiant TMDB 1396).
test("addon_personnage_par_wikidata", async () => {
  oublierInfos();
  const store = new Map();
  globalThis.caches = { default: {
    match: async (req) => (store.has(req.url) ? new Response(store.get(req.url)) : undefined),
    put: async (req, res) => { store.set(req.url, await res.text()); },
  } };
  const BB = { id: 1396, name: "Breaking Bad", original_name: "Breaking Bad", first_air_date: "2008-01-20", vote_count: 16000, popularity: 300, poster_path: "/bb.jpg", genres: [{ id: 18 }] };
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    if (u.hostname === "www.wikidata.org" && u.searchParams.get("action") === "wbsearchentities")
      return new Response(JSON.stringify({ search: [{ id: "Q23554", label: "Walter White", match: { type: "label", text: "Walter White" } }] }));
    if (u.hostname === "www.wikidata.org") return new Response(JSON.stringify({ query: { search: [] } }));
    if (u.hostname === "query.wikidata.org") return new Response(JSON.stringify({ results: { bindings: [
      { item: { value: "http://www.wikidata.org/entity/Q23554" }, itemLabel: { value: "Walter White" }, isl: { value: "40" },
        w: { value: "http://www.wikidata.org/entity/Q1079" }, wtv: { value: "1396" }, sl: { value: "120" } }] } }));
    if (u.pathname === "/3/tv/1396") return new Response(JSON.stringify({ ...BB, external_ids: { imdb_id: "tt0903747" } }));
    const m = /^\/3\/tv\/(\d+)$/.exec(u.pathname);
    if (m) return new Response(JSON.stringify({ id: Number(m[1]) }));
    return new Response(JSON.stringify({ results: [] }));
  };
  const res = await worker.fetch(new Request(`https://x/catalog/series/recherche-series/search=${encodeURIComponent("walter white")}.json`), { TMDB_API_KEY: "tmdb" }, { waitUntil: () => {} });
  const { metas } = await res.json();
  assert.equal(metas[0] && metas[0].name, "Breaking Bad");
});

test("un_film_a_venir_dont_on_parle_est_trouve", async () => {
  const { names } = await cherche("beekeeper");
  assert.ok(names.includes("The Beekeeper"), names.join(", "));
  assert.ok(names.includes("The Beekeeper 2"), names.join(", "));
  // à venir mais dont personne ne parle : toujours écarté
  assert.ok(!names.includes("Beekeeper inconnu"), names.join(", "));
});

// « l'homme a la hotte » (le 2 décembre 2026) : « homme » la faisait passer pour une description, le film tapé par son
// nom, trop neuf pour avoir 300 votes, était remplacé par les propositions de Gemini.
test("addon_titre_neuf_pris_pour_une_description", async () => {
  oublierInfos();
  const store = new Map(), urls = [];
  globalThis.caches = { default: {
    match: async (req) => (store.has(req.url) ? new Response(store.get(req.url)) : undefined),
    put: async (req, res) => { store.set(req.url, await res.text()); },
  } };
  const HOTTE = film(1000, "L'Homme à la Hotte", 2026, 19, { popularity: 16.6 });
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    urls.push(u);
    if (u.pathname === "/3/search/movie") return new Response(JSON.stringify({ results: norm(u.searchParams.get("query")).includes("hotte") ? [HOTTE] : [], total_pages: 1 }));
    const m = /^\/3\/movie\/(\d+)$/.exec(u.pathname);
    if (m) return new Response(JSON.stringify({ id: Number(m[1]), imdb_id: `tt${m[1]}` }));
    return new Response(JSON.stringify({ results: [] }));
  };
  const cfg = Buffer.from(JSON.stringify({ k: "AIzaSyCleDeTest0123456789abcdefghijkl" })).toString("base64url");
  const res = await worker.fetch(new Request(`https://x/${cfg}/catalog/movie/recherche-films/search=${encodeURIComponent("l'homme a la hotte")}.json`),
    { TMDB_API_KEY: "tmdb" }, { waitUntil: () => {} });
  assert.deepEqual((await res.json()).metas.map((m) => m.name), ["L'Homme à la Hotte"]);
});

// Le titre tapé en entier passe devant : « dans l'ombre » donnait « Dans l'ombre des Tudors » d'abord, « un homme en
// fuite » (peu connu, pris pour une description) disparaissait derrière les propositions de Gemini.
const chercheAvecGemini = async (q, resultats) => {
  oublierInfos();
  const store = new Map();
  globalThis.caches = { default: {
    match: async (req) => (store.has(req.url) ? new Response(store.get(req.url)) : undefined),
    put: async (req, res) => { store.set(req.url, await res.text()); },
  } };
  const FUGITIF = film(5503, "Le Fugitif", 1993, 5000);
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    if (u.hostname.includes("generativelanguage")) return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ titles: [
      { title: "Le Fugitif", title_fr: "Le Fugitif", title_en: "The Fugitive", year: 1993, type: "film", saga: false }] }) }] } }] }));
    if (u.pathname === "/3/search/movie") {
      const s = norm(u.searchParams.get("query"));
      return new Response(JSON.stringify({ results: s.includes("fugitif") || s.includes("fugitive") ? [FUGITIF] : s === norm(q) ? resultats : [], total_pages: 1 }));
    }
    const m = /^\/3\/movie\/(\d+)$/.exec(u.pathname);
    if (m) return new Response(JSON.stringify({ id: Number(m[1]), imdb_id: `tt${m[1]}` }));
    return new Response(JSON.stringify({ results: [] }));
  };
  const cfg = Buffer.from(JSON.stringify({ k: "AIzaSyCleDeTest0123456789abcdefghijkl" })).toString("base64url");
  const res = await worker.fetch(new Request(`https://x/${cfg}/catalog/movie/recherche-films/search=${encodeURIComponent(q)}.json`),
    { TMDB_API_KEY: "tmdb" }, { waitUntil: () => {} });
  return (await res.json()).metas.map((m) => m.name);
};
test("addon_titre_peu_connu_pris_pour_une_description_garde_en_tete", async () => {
  const noms = await chercheAvecGemini("un homme en fuite", [film(2000, "Un homme en fuite", 2024, 40, { popularity: 1 })]);
  assert.deepEqual(noms.slice(0, 2), ["Un homme en fuite", "Le Fugitif"]);
});
test("addon_titre_identique_devant_un_titre_plus_connu", async () => {
  const noms = await chercheAvecGemini("les barbares", [film(2001, "Les Noces barbares", 1987, 900), film(2002, "Les Barbares", 2024, 120, { popularity: 3 })]);
  assert.equal(noms[0], "Les Barbares");
});
// « silver surfer » : le court métrage de 1972 (1 vote), au titre identique, passait devant Les 4 Fantastiques et le
// Surfer d'argent (8 700 votes). Un vieux titre presque sans votes ne passe plus devant un titre connu qui contient les mots.
test("addon_vieux_titre_identique_sans_votes_derriere_un_titre_connu", async () => {
  const noms = await chercheAvecGemini("silver surfer", [film(2003, "Silver Surfer", 1972, 1, { popularity: 0.5 }),
    film(1979, "Les 4 Fantastiques et le Surfer d'argent", 2007, 8700, { original_title: "Fantastic Four: Rise of the Silver Surfer" })]);
  assert.equal(noms[0], "Les 4 Fantastiques et le Surfer d'argent");
});

// « my best friend » : le titre anglais (et le logo) d'Entre amies (Minha Melhor Amiga, 2026). TMDB le classe loin derrière
// les homonymes plus anciens (3e page) ; cherché parmi les titres de l'année et de l'année d'avant, il remonte en tête.
test("recherche_titre_anglais_recent", async () => {
  const VIEUX = film(1244665, "My Best Friend", 2024, 3);
  const AMIES = film(1257147, "Entre amies", 2026, 69, { original_title: "Minha Melhor Amiga", popularity: 4.2 });
  const search = async (q, page, extra = {}) => {
    calls.push({ path: "search", q, page, extra });
    if (norm(q) !== "my best friend" || page > 1) return { results: [] };
    const year = extra.year;
    if (!year) return { results: [{ ...VIEUX }], total_pages: 3 };
    if (String(year) !== "2026") return { results: [] };
    return { results: [extra.language === "en-US" ? { ...AMIES, title: "My Best Friend" } : { ...AMIES }], total_pages: 1 };
  };
  const api = async () => ({ results: [] });
  const out = await smartSearch("my best friend", 1, search, "movie", api, { words: async () => VOCAB, year: 2026 });
  assert.equal(out[0] && out[0].title, "Entre amies");
  assert.ok(out.some((it) => it.id === 1244665));
});

// « Jake Paul vs. Cédric Doumbé » (24 décembre 2026) : diffusé en direct, sa fiche TMDB a une affiche et un numéro IMDb,
// mais 0 vote et 1,98 de popularité. La recherche le jetait et ne montrait que les anciens combats.
const ilYa = (jours) => new Date(Date.now() - jours * 86400000).toISOString().slice(0, 10);
const TYSON = film(1196943, "Jake Paul vs. Mike Tyson", 2024, 150, { popularity: 3 });
const DOUMBE = film(1815572, "Jake Paul vs. Cédric Doumbé", 2026, 0, { popularity: 1.98, release_date: ilYa(6) });
const chercheParmi = async (q, titres, vocab = VOCAB) => {
  const search = async (r, page, extra = {}) => ({ results: extra.language || extra.year ? [] : (titres[norm(r)] || []).map((it) => ({ ...it })), total_pages: 1 });
  return (await smartSearch(q, 1, search, "movie", async () => ({ results: [] }), { words: async () => vocab })).map((it) => it.title);
};
test("recherche_combat_tout_juste_diffuse_sans_vote", async () => {
  const noms = await chercheParmi("jake paul", { "jake paul": [TYSON, DOUMBE] });
  assert.ok(noms.includes("Jake Paul vs. Cédric Doumbé"), noms.join(", "));
  assert.equal((await chercheParmi("jake paul vs cedric doumbe", { "jake paul vs cedric doumbe": [DOUMBE], jake: [TYSON] }))[0], "Jake Paul vs. Cédric Doumbé");
});
test("recherche_nom_rare_devant_sa_correction", async () => {
  // « doumbe », inconnu du vocabulaire, était corrigé en « double » : que des titres sans rapport.
  const vocab = prepareWords({ double: 80 });
  const noms = await chercheParmi("doumbe", { doumbe: [DOUMBE], double: [film(1, "Double Jeu", 2000, 2000), film(2, "Double Impact", 1991, 1500)] }, vocab);
  assert.equal(noms[0], "Jake Paul vs. Cédric Doumbé");
});
test("recherche_sans_vote_seulement_recent_et_qui_porte_les_mots", async () => {
  const noms = await chercheParmi("jake paul", { "jake paul": [TYSON,
    film(3, "Jake Paul vs. Oublié", 2019, 0, { popularity: 1.5 }),
    film(4, "Jake Paul vs. Personne", 2026, 0, { popularity: 0.1, release_date: ilYa(6) }),
    film(5, "Paulette et Jacques", 2026, 0, { popularity: 1.9, release_date: ilYa(6) }),
    film(6, "Jake Paul vs. Sans Affiche", 2026, 0, { popularity: 1.9, release_date: ilYa(6), poster_path: null })] });
  assert.deepEqual(noms, ["Jake Paul vs. Mike Tyson"]);
});
// Le même combat, au premier vote : il ne doit pas redescendre derrière « Double Jeu ».
test("recherche_nom_rare_encore_devant_avec_un_vote", async () => {
  const vocab = prepareWords({ double: 80 });
  const noms = await chercheParmi("doumbe", { doumbe: [{ ...DOUMBE, vote_count: 1 }], double: [film(1, "Double Jeu", 2000, 2000)] }, vocab);
  assert.equal(noms[0], "Jake Paul vs. Cédric Doumbé");
});
// « jake paul doumbe » : le combat, seul titre à porter les trois mots, passait après les titres proposés par l'IA.
test("addon_titre_neuf_qui_porte_tous_les_mots_devant_les_propositions", async () => {
  for (const vote_count of [0, 1]) {
    const noms = await chercheAvecGemini("jake paul doumbe", [{ ...DOUMBE, vote_count }]);
    assert.deepEqual(noms.slice(0, 2), ["Jake Paul vs. Cédric Doumbé", "Le Fugitif"]);
  }
});
// Deux mots connus (un personnage, « jack sparrow ») : un petit film récent qui les porte ne cache pas les vrais titres.
test("addon_titre_neuf_a_deux_mots_connus_derriere_les_propositions", async () => {
  const noms = await chercheAvecGemini("jack sparrow", [film(7, "Le Retour de Jack Sparrow", 2026, 0, { popularity: 1, release_date: ilYa(20) })]);
  assert.equal(noms[0], "Le Fugitif");
  assert.ok(noms.includes("Le Retour de Jack Sparrow"));
});
