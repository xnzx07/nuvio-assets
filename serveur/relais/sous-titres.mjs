// Sous-titres français pour Kalyo : quand le fichier lu n'en a pas, la page en demande la liste ici.
// SubSense (service local, jamais ouvert à internet) les cherche ; ce module en rend une liste propre, sans aucune adresse ni
// clé, puis sert le fichier demandé, toujours en SRT et en UTF-8.
//
//  - la liste demande un laissez-passer (le même que le relais de fichiers) et compte ses recherches par compte et par jour :
//    les clés gratuites des sites ont un plafond pour tout le monde ;
//  - un fichier se lit par un identifiant tiré au hasard, valable quelques heures : la télé le télécharge sans en-tête ;
//  - un « forcé » est vérifié avant d'être servi : beaucoup de fichiers ainsi nommés sont des sous-titres complets, qui
//    n'ont rien à faire sur une VF (Inglourious Basterds, 2026-12-27 : 1 377 répliques sur 1 384).
import crypto from 'node:crypto';

const VIE_LISTE = 6 * 3600e3;
const VIE_VIDE = 15 * 60e3;
const VIE_FICHIER = 12 * 3600e3;
const LISTES_MAX = 300;
const FICHIERS_MAX = 20_000;
/** textes gardés : la page ouvre un sous-titre pour le vérifier, puis le lecteur le relit */
const TEXTES_MAX = 60;
const OCTETS_MAX = 2 * 1024 * 1024;
const DELAI_LISTE = 15_000;
const DELAI_FICHIER = 12_000;
/** un vrai forcé a bien moins de répliques que le complet (Avatar : 83 sur 1 467) */
const PART_FORCE = 0.75;
const FORCE_SANS_REPERE = 400;

/** Les seuls hôtes d'où un fichier peut venir, en plus de SubSense lui-même. */
const HOTES = ['dl.opensubtitles.org', 'sub.wyzie.io', 'www.betaseries.com', 'subtitles.betaseries.com'];

const FORCE = /(?<!\p{L})(forc(é|ée|és|ées|e|es|ed)|foreign parts)(?!\p{L})/iu;
const PAS_FORCE = /(?<!\p{L})(non|not|un)[ ._-]?forc/iu;
const SOURDS = /(?<!\p{L})(sdh|cc|hi|malentendants?|sourds)(?!\p{L})/iu;
/** traduits par une machine */
const MACHINE = new Set(['ai', 'subtitlecat']);
const NOMS = { opensubtitles: 'OpenSubtitles', 'yts-subs': 'YTS', subtitlecat: 'SubtitleCat', xray: 'Prime Video', ai: 'Traduction', subdl: 'SubDL', betaseries: 'BetaSeries' };

/** « movie », « tt1375666 » ou « series », « tt0944947:1:1 » ; tout le reste est refusé. */
export function titreDe(type, id) {
  if (type === 'movie' && /^tt\d{5,10}$/.test(id)) return { type, id };
  const m = type === 'series' ? /^tt\d{5,10}:(\d{1,3}):(\d{1,4})$/.exec(id) : null;
  return m ? { type, id, saison: Number(m[1]), episode: Number(m[2]) } : null;
}

/** Le nom dit un autre épisode que celui demandé (« S01E36 » pour le 20). */
export function autreEpisode(nom, titre) {
  if (titre.type !== 'series') return false;
  const m = /(?<![a-z0-9])s(\d{1,2})[ ._-]?e(\d{1,4})(?!\d)|(?<![\da-z])(\d{1,2})x(\d{1,3})(?!\d)/i.exec(nom);
  return !!m && (Number(m[1] ?? m[3]) !== titre.saison || Number(m[2] ?? m[4]) !== titre.episode);
}

/** Une réponse de SubSense devient une ligne ; `null` : à laisser de côté. */
export function ligne(x, titre) {
  if (!x || typeof x.url !== 'string' || !/^fr/i.test(String(x.lang ?? ''))) return null;
  const nom = String(x.releaseName ?? x.fileName ?? '').replace(/\s+/g, ' ').trim().slice(0, 140);
  if (autreEpisode(nom, titre)) return null;
  const tout = `${nom} ${x.fileName ?? ''} ${x.label ?? ''}`;
  const source = String(x.source ?? '');
  return {
    adresse: x.url,
    nom,
    source: NOMS[source] ?? (source.startsWith('animetosho') ? 'AnimeTosho' : source),
    force: FORCE.test(tout) && !PAS_FORCE.test(tout),
    sourds: SOURDS.test(tout),
    machine: MACHINE.has(source),
  };
}

/** Texte lu, quel que soit l'encodage d'origine. */
export function decoder(octets) {
  if (octets[0] === 0xff && octets[1] === 0xfe) return new TextDecoder('utf-16le').decode(octets);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(octets); } catch { return new TextDecoder('windows-1252').decode(octets); }
}

const temps = (h, m, s, ms) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padEnd(3, '0').slice(0, 3)}`;

/** ASS ou WebVTT vers SRT ; un SRT ressort tel quel. `null` : ce n'est pas un sous-titre en texte. */
export function enSrt(texte) {
  const t = texte.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (/^\[script info\]/i.test(t)) {
    const format = /\[events\][\s\S]*?\nformat:(.*)/i.exec(t)?.[1].split(',').map((c) => c.trim().toLowerCase()) ?? [];
    const [debut, fin, texteCol] = [format.indexOf('start'), format.indexOf('end'), format.indexOf('text')];
    if (debut < 0 || fin < 0 || texteCol < 0) return null;
    const heure = (v) => { const m = /(\d+):(\d+):(\d+)[.:](\d+)/.exec(v ?? ''); return m ? temps(m[1], m[2], m[3], m[4]) : null; };
    const repliques = [];
    for (const l of t.split('\n')) {
      if (!/^dialogue:/i.test(l)) continue;
      const c = l.slice(9).split(',');
      const mots = c.slice(texteCol).join(',');
      // un dessin (\p1) n'est pas du texte
      if (/\{[^}]*\\p[1-9]/.test(mots)) continue;
      const propre = mots.replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').replace(/\\h/g, ' ').trim();
      const a = heure(c[debut]), b = heure(c[fin]);
      if (propre && a && b) repliques.push([a, b, propre]);
    }
    repliques.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
    return repliques.length ? repliques.map(([a, b, p], i) => `${i + 1}\n${a} --> ${b}\n${p}\n`).join('\n') : null;
  }
  if (/^webvtt/i.test(t)) {
    const blocs = [];
    for (const bloc of t.split(/\n{2,}/)) {
      const l = bloc.split('\n');
      const i = l.findIndex((x) => x.includes('-->'));
      if (i < 0) continue;
      const m = /(?:(\d+):)?(\d+):(\d+)[.,](\d+)\s*-->\s*(?:(\d+):)?(\d+):(\d+)[.,](\d+)/.exec(l[i]);
      const mots = l.slice(i + 1).join('\n').trim();
      if (m && mots) blocs.push(`${blocs.length + 1}\n${temps(m[1] ?? 0, m[2], m[3], m[4])} --> ${temps(m[5] ?? 0, m[6], m[7], m[8])}\n${mots}\n`);
    }
    return blocs.length ? blocs.join('\n') : null;
  }
  return /\d:\d\d:\d\d[,.]\d+\s*-->/.test(t) ? `${t}\n` : null;
}

/** Les publicités que les sites collent dans les fichiers (OpenSubtitles : 6 s au début, une minute à la fin). */
const PUB = /osdb\.link|opensubtitles|yts\.|yify|subscene|subdl\.|addic7ed|advertise your product|watch online movies|become (a )?vip|remove all ads/i;
const ADRESSE = /\bwww\.|https?:\/\/|\b[a-z0-9-]+\.(com|org|net|link|info|tv|app|io|ai|co|me|fr|eu|to|cc|xyz|online|site)\b/i;

/**
 * Le SRT sans publicité ni code de mise en forme ({\pos…}, {\an8} s'affichaient tels quels dans un navigateur).
 * Les coordonnées après l'heure (« X1:238 X2:496 ») partent aussi : le lecteur de la télé sautait la réplique.
 * Une adresse de site n'est retirée qu'au début et à la fin : au milieu, c'est peut-être une réplique.
 */
export function nettoyer(srt) {
  const blocs = srt.split(/\n[ \t]*\n+(?=\s*\d+[ \t]*\n[^\n]*-->)/).map((b) => {
    const l = b.trim().split('\n');
    const i = l.findIndex((x) => x.includes('-->'));
    return i < 0 ? null : { heure: l[i].replace(/(-->\s*[\d:.,]+).*/, '$1').trim(), mots: l.slice(i + 1).join('\n').replace(/\{\\[^}]*\}/g, '').trim() };
  }).filter(Boolean);
  const gardes = blocs.filter(({ mots }, i) => mots.replace(/<[^>]*>|\{[^}]*\}/g, '').trim() && !PUB.test(mots) && !((i < 3 || i >= blocs.length - 3) && ADRESSE.test(mots)));
  return gardes.map(({ heure, mots }, i) => `${i + 1}\n${heure}\n${mots}\n`).join('\n');
}

export const repliques = (srt) => (srt.match(/-->/g) ?? []).length;

/** Un fichier nommé « forcé » en est-il un ? `complet` : le nombre de répliques d'un complet, 0 si aucun n'a pu être lu. */
export const vraiForce = (n, complet) => n > 0 && (complet ? n < complet * PART_FORCE : n <= FORCE_SANS_REPERE);

/**
 * `base` : l'adresse locale de SubSense, vide : rien d'installé, toutes les listes sont vides. `cleSubdl` : la clé SubDL, que
 * SubSense attend dans l'adresse. `parJour` : les recherches nouvelles d'un compte en un jour.
 */
export function creerSousTitres({ base, cleSubdl = '', parJour = 150, demander = fetch, maintenant = Date.now }) {
  const racine = base.replace(/\/+$/, '');
  const config = encodeURIComponent(JSON.stringify({ languages: ['fra'], ...(cleSubdl ? { subdlApiKey: cleSubdl } : {}) }));
  /** titre → { fin, lignes } ; une recherche en route est partagée */
  const listes = new Map();
  const enRoute = new Map();
  /** identifiant → { adresse, force, titre, fin } */
  const fichiers = new Map();
  const textes = new Map();
  let jour = '';
  const comptes = new Map();

  const permise = (adresse) => {
    let u;
    try { u = new URL(adresse); } catch { return false; }
    return adresse.startsWith(`${racine}/`) || (u.protocol === 'https:' && !u.port && !u.username && HOTES.includes(u.hostname));
  };

  function compter(compte) {
    const j = new Date(maintenant()).toISOString().slice(0, 10);
    if (j !== jour) { jour = j; comptes.clear(); }
    const n = comptes.get(compte) ?? 0;
    if (n >= parJour) return false;
    comptes.set(compte, n + 1);
    return true;
  }

  async function chercher(titre) {
    const r = await demander(`${racine}/${config}/subtitles/${titre.type}/${titre.id}.json`, { signal: AbortSignal.timeout(DELAI_LISTE) });
    if (!r.ok) throw new Error(`SubSense ${r.status}`);
    const recu = (await r.json())?.subtitles;
    const fin = maintenant() + VIE_FICHIER;
    const lignes = [];
    for (const x of Array.isArray(recu) ? recu : []) {
      const l = ligne(x, titre);
      if (!l || !permise(l.adresse)) continue;
      const id = crypto.randomBytes(16).toString('hex');
      fichiers.set(id, { adresse: l.adresse, force: l.force, titre: titre.id, fin });
      const { adresse: _, ...reste } = l;
      lignes.push({ id, ...reste });
    }
    while (fichiers.size > FICHIERS_MAX) fichiers.delete(fichiers.keys().next().value);
    listes.set(titre.id, { fin: maintenant() + (lignes.length ? VIE_LISTE : VIE_VIDE), lignes });
    while (listes.size > LISTES_MAX) listes.delete(listes.keys().next().value);
    return lignes;
  }

  /** `null` : plafond du jour atteint pour ce compte. */
  async function liste(titre, compte) {
    if (!racine) return [];
    const gardee = listes.get(titre.id);
    if (gardee && gardee.fin > maintenant()) return gardee.lignes;
    let p = enRoute.get(titre.id);
    if (!p) {
      if (!compter(compte)) return null;
      p = chercher(titre).finally(() => enRoute.delete(titre.id));
      enRoute.set(titre.id, p);
    }
    return p;
  }

  async function lire(adresse) {
    // les sites redirigent : chaque saut est revérifié
    let url = adresse;
    for (let i = 0; i < 4; i++) {
      if (!permise(url)) return null;
      const r = await demander(url, { redirect: 'manual', signal: AbortSignal.timeout(DELAI_FICHIER), headers: { 'User-Agent': 'Mozilla/5.0' } });
      const vers = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null;
      if (vers) { await r.body?.cancel(); url = new URL(vers, url).href; continue; }
      if (!r.ok || !r.body) return null;
      const morceaux = [];
      let n = 0;
      for await (const c of r.body) {
        n += c.length;
        if (n > OCTETS_MAX) return null; // des images (PGS), pas du texte
        morceaux.push(c);
      }
      const srt = enSrt(decoder(Buffer.concat(morceaux)));
      return srt && nettoyer(srt);
    }
    return null;
  }

  /** Le nombre de répliques d'un sous-titre complet du même titre, pour juger un « forcé ». */
  async function repere(titre) {
    const complets = (listes.get(titre)?.lignes ?? []).filter((l) => !l.force && !l.machine).slice(0, 2);
    let max = 0;
    for (const l of complets) {
      const f = fichiers.get(l.id);
      const srt = f ? await lire(f.adresse).catch(() => null) : null;
      if (srt) max = Math.max(max, repliques(srt));
    }
    return max;
  }

  /** Le texte du sous-titre en SRT ; `null` : inconnu, expiré, illisible, ou un « forcé » qui n'en est pas un. */
  async function fichier(id) {
    const f = fichiers.get(id);
    if (!f || f.fin < maintenant()) return null;
    const garde = textes.get(id);
    if (garde) return garde;
    const srt = await lire(f.adresse);
    if (!srt) return null;
    if (f.force && !vraiForce(repliques(srt), await repere(f.titre))) return null;
    textes.set(id, srt);
    while (textes.size > TEXTES_MAX) textes.delete(textes.keys().next().value);
    return srt;
  }

  return { liste, fichier };
}
