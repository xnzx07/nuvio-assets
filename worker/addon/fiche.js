/** La fiche d'un titre. */
import { langOf } from "../config.js";
import { douteStudio } from "../studios-vff.js";
import {
  videosCinemeta, decoupageCinemeta, decoupageParDates, comptesDifferents, ficheRecomptee,
} from "../episodes.js";
import { imdbRating } from "../ratings.js";
import { aiRecap, aiProfile } from "../ai.js";
import { IMG } from "./constantes.js";
import { addDays } from "./saisons.js";
import { tmdb } from "./tmdb.js";
import { episodeOf, noteSerie, betweenSeasons } from "./notes-series.js";
import { sansVfListe, estimationsVod, estimationDe, besoinEstimation, estimationsVff, delaiVffStudio } from "./vod.js";
import {
  releaseDates, dispoChezSoi, vffApresVo, vffAbonnement, plateformeFrance, vfSurPlateforme, abonnementVf, seulementAuCinema,
  avecAbonnement, sansVf, sansNumeroImdb, sansPreuve,
} from "./sorties.js";
import { sourcesVf, avisDuJour, demanderSansVf } from "./avis.js";
import { demanderTrackers } from "./tournees.js";
import { releaseNote, filmRecent } from "./notes-films.js";
import { GENRE_NAMES, SCENES } from "./cartes.js";
import {
  bestImage, langueLogoOrigine, logoOrigine, afficheDeFrance, isVf, trailersDispo, vfTrailer, editDe, withEdit, withFileTrailer, premiereOfficielle,
  person,
} from "./images-videos.js";
import {
  STATUS_FR, EPISODE_ATTENTE_MS, episodeEnAvance, FICHE_AI_WAIT_MS, dot, sagaFollow, seriesFollow, renewalOf,
  renewalNote, creditsScene, sourceNote, seriesTime, sagaTime, bestEpisodes, fillerEpisodes, profilePrompt,
  previousWork,
} from "./fiche-textes.js";


// ---------- fiches (meta) ----------
// Les fiches détaillées (résumé, casting, saisons, épisodes, bande-annonce) en français,
// directement depuis TMDB : plus besoin de TMDB Discover Plus.
const CACHE_META_S = 12 * 3600;    // une fiche reste 12 h dans le cache Cloudflare
// Sauf une fiche qui attend sa VF (« VFQ possible », « Dispo le », « Dispo vers le », « Aucune date ») : une heure. Sa VF
// peut arriver dans la journée (avis de Lumio, tournée de nuit) ; gardée 12 h, la fiche de Resident Evil disait encore
// « VFQ possible » le 11 novembre 2026, des heures après que la VFF a été vue.
const CACHE_META_ATTENTE_S = 3600;
const ATTEND_SA_VF = /^📅 (VFQ possible|Dispo le |Dispo vers le |Aucune date)/u;
export const dureeFiche = (meta) => (ATTEND_SA_VF.test((meta && meta.description) || "") ? CACHE_META_ATTENTE_S : CACHE_META_S);
export const CACHE_META_CLIENT_S = 3600;  // et 1 h dans Nuvio

/** Identifiant TMDB d'un titre demandé en « tt… » ou « tmdb:… ». */
async function tmdbIdOf(env, kind, id) {
  // Des chiffres seulement, jusqu'au « : » ou à la fin : « tmdb:1/../../tv/1396 » ouvrait une autre fiche
  // (le reste de l'identifiant allait tel quel dans l'adresse TMDB).
  const t = /^tmdb:(\d{1,10})(?::|$)/.exec(id);
  if (t) return t[1];
  if (!/^tt\d{1,10}$/.test(id)) return null;
  const found = await tmdb(env, `/find/${id}`, { external_source: "imdb_id" });
  const hits = (kind === "series" ? found.tv_results : found.movie_results) || [];
  // Fiches TMDB en double pour un même IMDb : on garde la plus connue.
  hits.sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0) || (b.popularity || 0) - (a.popularity || 0));
  return hits[0] ? String(hits[0].id) : null;
}

export async function meta(env, kind, id, cfg, today, ctx, opts = {}) {
  // Fiche « légère » (survol dans l'aperçu du site) : sans clé Gemini, l'IA ne fait que relire son cache
  // (« pour qui », rappel déjà écrits), pour ne pas dépenser le quota à chaque affiche survolée.
  if (opts.leger) env = { ...env, GEMINI_API_KEY: "" };
  const tmdbId = await tmdbIdOf(env, kind, id);
  if (!tmdbId) return null;
  const lang = langOf(cfg);
  const short = lang.slice(0, 2);
  const movie = kind === "movie";
  const brut = await tmdb(env, `/${movie ? "movie" : "tv"}/${tmdbId}`, {
    append_to_response: movie ? "credits,videos,images,release_dates,external_ids,keywords,watch/providers" : "aggregate_credits,credits,videos,images,external_ids,content_ratings,keywords,watch/providers",
    include_image_language: `${short},en,null`, include_video_language: `${short},en`,
  }, lang);
  if (!brut || !brut.id) return null;

  const imdb = (movie ? brut.imdb_id : brut.external_ids && brut.external_ids.imdb_id) || null;
  // Ce qui ne demande que la fiche TMDB part tout de suite, et chaque partie l'attend là où elle sert. Avant, chacun
  // attendait le précédent : Cinemeta, la VF des sources, la table des estimations, la saga, les épisodes, et seulement
  // ensuite la bande-annonce VF (jusqu'à 2 s) et l'IA. Les saisons recomptées (Cinemeta) ne changent ni le titre, ni
  // les vidéos, ni les mots-clés, ni les classifications : tout ça se lit dans la fiche brute.
  // Série : saisons comptées comme Cinemeta quand TMDB les découpe autrement (anime en une saison), pour les
  // épisodes, leurs identifiants (les sources) et les lignes « Saison… » de la fiche. Voir episodes.js.
  const cineJob = !movie && imdb ? videosCinemeta(imdb) : [];
  const date = (movie ? brut.release_date : brut.first_air_date) || "";
  const releases = movie ? (brut.release_dates && brut.release_dates.results) || [] : null;
  const cert = movie
    ? ((releases.find((r) => r.iso_3166_1 === cfg.g) || {}).release_dates || []).map((r) => r.certification).find(Boolean)
    : ((brut.content_ratings && brut.content_ratings.results || []).find((r) => r.iso_3166_1 === cfg.g) || {}).rating;
  const trailers = await trailersDispo(brut.videos && brut.videos.results);
  // Pas de VF sur TMDB : celle préparée la nuit (data/bandes-annonces-vf.json, une VF ou à défaut une VOSTFR), attendue
  // en fin de fiche.
  const vfJob = short === "fr" && imdb && !trailers.some((t) => isVf(t.lang, t.name)) ? vfTrailer(kind, imdb).catch(() => null) : null;
  const editJob = short === "fr" && imdb ? editDe(kind, imdb).catch(() => null) : null;
  const keywords = ((movie ? brut.keywords && brut.keywords.keywords : brut.keywords && brut.keywords.results) || []).map((k) => k.name);
  // Lignes écrites par l'IA, lancées dès que possible, pendant que le reste de la fiche se construit :
  // « pour qui » n'a besoin que de la fiche TMDB ; la saison commandée part dès que les saisons sont recomptées, le
  // rappel dès que la saga ou les épisodes sont connus. L'attente maximale compte à partir d'ici.
  // Sans clé Gemini (ou fiche légère), « pour qui » et le rappel sont seulement relus dans le cache.
  const ai = !!env.GEMINI_API_KEY;
  const aiWait = new Promise((res) => setTimeout(() => res("attente"), FICHE_AI_WAIT_MS));
  const ask = (job) => (job ? Promise.race([job, aiWait]) : null);
  const profileJob = ask(aiProfile(env, ctx, `${movie ? "movie" : "tv"}-${brut.id}`, profilePrompt(brut, movie, keywords, cert)));
  // Film d'une saga : sa collection TMDB (suite annoncée, rappel du film d'avant), et le temps pour tout voir, dès
  // qu'elle est lue.
  const colJob = movie && brut.belongs_to_collection ? tmdb(env, `/collection/${brut.belongs_to_collection.id}`, {}, lang).then(async (col) => {
    const parts = col.parts || [];
    const sortis = parts.filter((p) => p.release_date && p.release_date <= today).sort((a, b) => a.release_date.localeCompare(b.release_date));
    return { parts, sortis, temps: sortis.length >= 2 ? await sagaTime(env, sortis, brut, lang) : "" };
  }) : null;
  // Série : les épisodes, ajoutés par lots de 20 saisons à un seul appel TMDB. Saisons de TMDB (pas celles
  // recomptées) : ce sont elles qu'on lui demande.
  const numbers = movie ? [] : (brut.seasons || []).map((s) => s.season_number).filter((n) => Number.isInteger(n));
  const episodesJob = movie ? null : (() => {
    const batches = [];
    for (let i = 0; i < numbers.length; i += 20) batches.push(numbers.slice(i, i + 20));
    const anime = brut.original_language === "ja" && (brut.genres || []).some((g) => g.id === 16) && (brut.number_of_episodes || 0) >= 40;
    return Promise.all([
      Promise.all(batches.slice(0, 10).map((b) =>
        tmdb(env, `/tv/${tmdbId}`, { append_to_response: b.map((n) => `season/${n}`).join(",") }, lang))),
      anime ? fillerEpisodes(brut).catch(() => null) : null,
    ]);
  })();

  const cine = await cineJob;
  let decoupage = cine && decoupageCinemeta(brut.seasons, cine);
  // Saisons comptées autrement : les épisodes TMDB (leurs dates) d'abord, pour les placer par date de diffusion
  // (Koh-Lanta, chaque émission coupée en deux chez TMDB). Voir decoupageParDates.
  if (cine && cine.length && (decoupage || comptesDifferents(brut.seasons, cine))) {
    const [parts] = await episodesJob;
    const eps = [];
    for (const part of parts) for (const n of numbers) for (const e of (part[`season/${n}`] || {}).episodes || []) eps.push({ ...e, season_number: n });
    decoupage = decoupageParDates(brut.seasons, cine, eps, decoupage) || decoupage;
  }
  const d = decoupage ? ficheRecomptee(brut, decoupage) : brut;
  const metaId = id.startsWith("tt") ? id : imdb || `tmdb:${tmdbId}`;
  const wp = d["watch/providers"] || null;
  // Film récent (sorti il y a moins d'un an) : la VF lue dans les sources, comme les affiches ; sinon les plateformes.
  const recent = movie && imdb && releaseDates(releases, [2, 3, 4, 5, 6]).some((x) => x >= addDays(today, -365) && x <= today);
  // Sans date numérique américaine : l'estimation d'après son distributeur (table lue seulement dans ce cas). Lues
  // ensemble.
  const societes = (d.production_companies || []).map((c) => c.name);
  const [luBrut, vod, tableVff] = await Promise.all([
    recent ? sourcesVf(env, [imdb]).then((m) => m.get(imdb)) : null,
    movie && besoinEstimation(releases) ? estimationsVod().then((table) => estimationDe(table, imdb)) : null,
    recent ? estimationsVff() : null,
  ]);
  const lu = recent ? douteStudio(avecAbonnement(sansPreuve(luBrut, d.original_language, vfSurPlateforme(wp, d.original_language, d.keywords)), abonnementVf(wp, d.original_language, d.keywords), d.original_language,
    movie && seulementAuCinema(releases, d.original_language, today, vfSurPlateforme(wp, d.original_language, d.keywords))),
    vffApresVo(releases || [], today, delaiVffStudio(tableVff, societes)),
    { langue: d.original_language, abonnement: abonnementVf(wp, d.original_language, d.keywords), societes, tableVff }) : null;
  // En VO seulement (comme pas sorti : seule la VF compte) : d'après les sources seulement (voir releaseNote).
  const introuvable = movie && filmRecent(releases, today) && !!sansNumeroImdb(metaId.startsWith("tt"), vfSurPlateforme(wp, d.original_language, d.keywords) || abonnementVf(wp, d.original_language, d.keywords));
  const etat = introuvable ? { vf: false, vo: true } : lu ? { vf: lu.vf, vo: sansVf(lu), vfq: !!lu.vfqPossible, vffLe: lu.vffLe, vffVers: !!lu.vffVers, vff: !!(lu.vf && lu.vff && !abonnementVf(wp, d.original_language, d.keywords)), ...(abonnementVf(wp, d.original_language, d.keywords) && d.original_language !== "fr" ? { abonnement: true, vffDepuis: vffAbonnement(releases, lu, today) } : { vffDepuis: lu.vffDepuis }), vfDepuis: lu.vfDepuis, torDepuis: lu.torDepuis, vffVu: lu.vffVu, incruste: !!(lu.vf && lu.incruste) } : { vf: movie && vfSurPlateforme(wp, d.original_language, d.keywords), surPlateforme: plateformeFrance(wp) };
  const note = (await sansVfListe()).has(imdb) ? "Sans VF"
    : movie ? releaseNote(releases, d.original_language, today, etat, vod) : await noteSerie(env, d, imdb, wp, today);
  // sans VF d'après les sources : relu sur les trackers à la prochaine tournée (demanderTrackers)
  if (recent && etat.vo && !etat.vf) {
    const demande = demanderTrackers(env, [[imdb, date]]).catch((e) => console.warn(`demande trackers : ${e && e.message}`));
    if (ctx && ctx.waitUntil) ctx.waitUntil(demande);
  }
  // Un vieux film sans aucune plateforme en France : examiné la nuit prochaine pour la liste « SANS VF » (demanderSansVf)
  if (movie && imdb && !recent && date && date < addDays(today, -365) && d.original_language !== "fr" && note !== "Sans VF" && !plateformeFrance(wp)) {
    const demande = demanderSansVf(env, imdb, tmdbId).catch((e) => console.warn(`demande sans VF : ${e && e.message}`));
    if (ctx && ctx.waitUntil) ctx.waitUntil(demande);
  }
  // La même date que l'affiche et les rangées : la sortie numérique américaine (dispoChezSoi), ou son estimation.
  const dispo = movie ? dispoChezSoi(releases, d.original_language, vod).date : "";
  const shownDate = dispo && dispo > today ? dispo : date;
  const credits = d.credits || {};
  const castList = movie ? credits.cast || [] : (d.aggregate_credits && d.aggregate_credits.cast || []).map((c) => ({ ...c, character: (c.roles || [])[0] && c.roles[0].character }));
  const crew = credits.crew || [];
  const directors = movie ? crew.filter((c) => c.job === "Director") : (d.created_by || []);
  const writers = crew.filter((c, i, all) => c.department === "Writing" && all.findIndex((o) => o.id === c.id && o.department === "Writing") === i).slice(0, 4);
  const logo = bestImage(d.images && d.images.logos, short);
  const langueLogo = langueLogoOrigine(d, logo);
  const logoVo = langueLogo ? await logoOrigine(env, kind, tmdbId, langueLogo) : undefined;
  const backdrop = bestImage((d.images && d.images.backdrops || []).filter((b) => !b.iso_639_1), short);
  const runtime = movie ? d.runtime : (d.episode_run_time || [])[0];
  // Affiche du Québec remplacée en français de France (afficheDeFrance) ; la région Québec garde la sienne
  const affiche = (lang === "fr-FR" && afficheDeFrance(d.images && d.images.posters, d.poster_path)) || d.poster_path;
  const endYear = !movie && d.status !== "Returning Series" && d.last_air_date ? d.last_air_date.slice(0, 4) : "";

  const m = {
    id: metaId,
    imdb_id: imdb || undefined,
    type: kind,
    name: (d.title || d.name || "").trim(),
    poster: affiche ? `${IMG}w500${affiche}` : undefined,
    background: backdrop ? `${IMG}w1920${backdrop.file_path}` : d.backdrop_path ? `${IMG}w1920${d.backdrop_path}` : undefined,
    logo: logo ? `${IMG}w500${logo.file_path.replace(/\.svg$/, ".png")}` : logoVo,
    description: [note ? `${movie ? "📅" : "📺"} ${dot(note)}` : "", d.overview || ""].filter(Boolean).join("\n") || undefined,
    // Films : l'année seule, comme les cartes (la dispo est dans le résumé).
    releaseInfo: movie ? date.slice(0, 4) || undefined
      : date ? `${date.slice(0, 4)}-${endYear}` : undefined,
    released: shownDate ? `${shownDate}T00:00:00.000Z` : undefined,
    // « En cours » entre deux saisons trompait (Crystal Lake, saison 1 finie) : « Entre deux saisons ».
    status: !movie && d.status === "Returning Series" && betweenSeasons(episodeOf(d), today)
      ? "Entre deux saisons" : STATUS_FR[d.status] || d.status || undefined,
    imdbRating: imdbRating(imdb),
    genres: (d.genres || []).map((g) => GENRE_NAMES[g.id] || g.name),
    runtime: runtime ? `${runtime} min` : undefined,
    director: directors.map((p) => p.name),
    writer: writers.map((p) => p.name),
    cast: castList.slice(0, 15).map((p) => p.name),
    country: (d.production_countries || []).map((c) => c.iso_3166_1).join(", ") || undefined,
    language: d.original_language || undefined,
    trailers,
    trailerStreams: trailers.map((t) => ({ ytId: t.ytId })),
    links: imdb ? [{ name: "IMDb", category: "imdb", url: `https://www.imdb.com/title/${imdb}` }] : [],
    app_extras: {
      cast: castList.slice(0, 20).map(person),
      directors: directors.map(person),
      writers: writers.map(person),
      certification: cert || undefined,
    },
    behaviorHints: movie ? { defaultVideoId: metaId } : { hasScheduledVideos: d.status === "Returning Series" },
  };

  // Infos en plus, après le résumé : scène après le générique, œuvre adaptée, temps pour tout voir,
  // « pour qui » et « à savoir » (IA), puis le rappel de l'œuvre précédente (IA).
  // En premier : y aura-t-il une suite ? (série terminée, saison annoncée, film suivant de la saga)
  const follow = movie ? null : seriesFollow(d, today);
  // Scène du générique : aftercredits.com d'abord (data/scenes-generique.json), sinon les mots-clés TMDB.
  const scenes = movie ? await SCENES.lire() : null;
  const extras = [follow ? follow.text : "", movie ? creditsScene(keywords, scenes && scenes[brut.id]) : "", sourceNote(keywords, crew)];

  // TMDB dit « pas terminée » sans saison annoncée : Wikipédia tranche (renouvelée ou non).
  const renewalJob = ai && follow && follow.unsure ? ask(renewalOf(env, ctx, d, follow.season, today)) : null;

  let saga = null;
  if (colJob) {
    const col = await colJob;
    extras[0] = sagaFollow(col.parts, d, today);
    saga = col.sortis;
    if (saga.length >= 2) extras.push(col.temps);
  }

  if (!movie) {
    const base = imdb || `tmdb:${tmdbId}`;
    const [parts, fillers] = await episodesJob;
    const videos = [];
    for (const part of parts) {
      for (const n of numbers) {
        const s = part[`season/${n}`];
        if (!s || !s.episodes) continue;
        for (const e of s.episodes) {
          const { season, episode } = decoupage ? decoupage.place(n, e.episode_number) : { season: n, episode: e.episode_number };
          videos.push({
            id: `${base}:${season}:${episode}`,
            title: e.name || `Épisode ${episode}`,
            season,
            episode,
            number: episode,
            released: e.air_date ? `${e.air_date}T00:00:00.000Z` : undefined,
            overview: e.overview || undefined,
            thumbnail: e.still_path ? `${IMG}w500${e.still_path}` : undefined,
            runtime: e.runtime ? `${e.runtime} min` : undefined,
            _minutes: e.runtime || 0,
            _aired: !!e.air_date && e.air_date <= today,
            _note: { air_date: e.air_date, vote_count: e.vote_count, vote_average: e.vote_average, episode_number: episode },
          });
        }
      }
    }
    // Épisodes que seul Cinemeta connaît (saison annoncée) : ses titres anglais, « Episode 1 » traduit.
    for (const v of decoupage ? decoupage.restants : []) {
      videos.push({
        id: `${base}:${v.season}:${v.episode}`,
        title: !v.name || /^Episode \d+$/i.test(v.name) ? `Épisode ${v.episode}` : v.name,
        season: v.season,
        episode: v.episode,
        number: v.episode,
        released: v.released || undefined,
        overview: v.overview || undefined,
        thumbnail: v.released && v.thumbnail ? v.thumbnail : undefined,
        _aired: !!v.released && v.released.slice(0, 10) <= today,
      });
    }
    videos.sort((a, b) => a.season - b.season || a.episode - b.episode);
    // Parties d'un même épisode (placées par date sur le même, « Émission 8 (1) » et « (2) ») : un seul épisode.
    for (let i = videos.length - 1; i > 0; i--) {
      const a = videos[i - 1], b = videos[i];
      if (a.id !== b.id) continue;
      const sans = (t) => (t || "").replace(/\s*(?:[-–:]\s*)?(?:\((?:partie |part )?\d\)|(?:partie|part) \d)$/i, "").trim();
      a.title = sans(a.title) === sans(b.title) ? sans(a.title) || a.title : `${a.title} / ${b.title}`;
      if (b.overview && b.overview !== a.overview) a.overview = a.overview ? `${a.overview}\n${b.overview}` : b.overview;
      a.thumbnail = a.thumbnail || b.thumbnail;
      if (a._minutes || b._minutes) {
        a._minutes = (a._minutes || 0) + (b._minutes || 0);
        a.runtime = `${a._minutes} min`;
      }
      a._aired = a._aired || b._aired;
      videos.splice(i, 1);
    }
    // Les 3 meilleurs épisodes de chaque saison (une fois les saisons recomptées) : l'étoile.
    for (const n of new Set(videos.map((v) => v.season))) {
      const saison = videos.filter((v) => v.season === n && v._note);
      const best = n > 0 ? bestEpisodes(saison.map((v) => v._note), today) : new Set();
      for (const v of saison) if (best.has(v.episode)) v.title = `⭐ ${v.title}`;
    }
    for (const v of videos) v.name = v.title;
    // Anime : épisodes de remplissage, comptés à la suite d'une saison à l'autre (hors spéciaux).
    if (fillers && fillers.size) {
      let k = 0;
      for (const v of videos) {
        if (v.season > 0 && fillers.has(++k)) v.title = v.name = `${v.title} (remplissage)`;
      }
    }
    // Un épisode qui sort dans les 3 jours mais déjà en VFF chez soi : sorti (TMDB date la diffusion américaine).
    if (imdb && short === "fr") {
      const vite = await episodeEnAvance(videos, imdb, today, async (cle) => {
        const job = avisDuJour(env, [cle], "episodes", { budget: "episodes", sansSf: true });
        if (ctx && ctx.waitUntil) ctx.waitUntil(job.catch(() => {}));
        const r = await Promise.race([job, new Promise((res) => setTimeout(() => res(null), EPISODE_ATTENTE_MS))]);
        if (!r) m._partial = true;
        return r && r.avis.get(cle);
      }).catch(() => null);
      if (vite === null) m._partial = true;
    }
    extras.push(seriesTime(videos, d));
    m.videos = videos.map(({ _minutes, _aired, _note, ...v }) => v);
    // Cinemeta en panne : saisons de TMDB pour cette fois, la fiche n'est pas gardée.
    if (cine === null) m._partial = true;
  }

  let recapLine = "";
  const prev = previousWork(d, movie, saga, m.videos);
  const [recap, profile, renewal] = await Promise.all([ask(prev && aiRecap(env, ctx, prev.id, prev.prompt)), profileJob, renewalJob]);
  // Pas encore prêt, ou Gemini indisponible : la fiche n'est pas gardée, pour l'avoir plus tard.
  if ([recap, profile, renewal].some((r) => r === "attente" || (r && r.error))) m._partial = true;
  if (renewal && renewal !== "attente" && renewal.status) extras[0] = renewalNote(renewal, follow.season, follow, today);
  if (profile && profile !== "attente") {
    if (profile.pourQui) extras.push(`🎯 ${profile.pourQui}`);
    if (profile.aSavoir) extras.push(`⚠️ À savoir : ${profile.aSavoir}`);
  }
  if (recap && recap !== "attente" && recap.recap) recapLine = `🔁 ${prev.label}, attention ça raconte la fin : ${recap.recap}`;
  m.description = [m.description, extras.filter(Boolean).join("\n"), recapLine].filter(Boolean).join("\n\n") || undefined;
  if (vfJob || editJob) {
    const vf = vfJob ? await vfJob : null;
    const list = withEdit(vfJob ? withFileTrailer(trailers, vf) : trailers, editJob ? await editJob : null);
    if (list !== trailers) {
      m.trailers = list;
      m.trailerStreams = list.map((t) => ({ ytId: t.ytId }));
    }
  }
  m.trailers = premiereOfficielle(m.trailers);
  return m;
}
