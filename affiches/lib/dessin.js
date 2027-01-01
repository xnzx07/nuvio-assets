/**
 * Le dessin d'une affiche maison. sharp pose les images (fond, flous, dégradés, logo) et fait le JPEG ;
 * satori écrit les textes (police Inter, ou Bebas Neue en style « Cinéma ») sous forme de tracés SVG, donc sans
 * police à installer.
 * Les styles viennent des réglages de la régie (content.styles, voir lib/contenu.js) ; sans réglage, le rendu
 * est celui de la maquette « Gras + léger » validée, en pixels d'une affiche de 400 px de large.
 */
import sharp from "sharp";
import { lignesDeTexte } from "./texte.js";

// Un seul fil de calcul par image : sur une instance Vercel (1 processeur), plusieurs fils se gênent. Mesuré : ~10 %
// de CPU en moins par dessin, pour quelques millisecondes de plus.
sharp.concurrency(1);
import satori from "satori";
import { FONTS } from "./polices.js";
import { calqueSaison } from "./habillage.js";

export const SIZES = { poster: [400, 600], landscape: [800, 450] };
const IMG = "https://image.tmdb.org/t/p/";
// Une image de TMDB arrive en 50 ms ; ce délai couvre surtout l'attente du processeur quand le serveur dessine beaucoup
// à la fois (3 s faisaient échouer 1 à 2 % des dessins aux heures chargées, le 2026-12-20).
const DELAI_MS = 10000;
const OR = "#f5c518", ENCRE = "#120b0e", CREME = "#f3ead7";
// Couleur d'accent (étoile, flèche, ruban, bandeau, barre fine) ; « affiche » : la teinte vive de l'image.
const ACCENTS = { or: OR, blanc: "#ffffff", rouge: "#e5484d", bleu: "#4c9aff" };
// Couleur selon la note (sur 10) : bonne, moyenne, mauvaise.
const couleurNote = (n) => (n >= 7.5 ? "#46c46e" : n >= 6 ? "#f5c518" : "#e5484d");

// Les fichiers des polices sont chargés par lib/polices.js (qui sait aussi quelles lettres chacune écrit).
// Polices : Bebas Neue (« Cinéma ») et Oswald (« Condensée ») sont hautes et serrées, un peu agrandies pour se lire
// aussi bien qu'Inter. lettre : largeur moyenne d'une lettre (pour estimer la largeur de la ligne du bas).
const POLICES = {
  inter: { nom: "Inter", echelle: 1, lettre: 0.6 }, bebas: { nom: "Bebas Neue", echelle: 1.2, lettre: 0.44 },
  elegante: { nom: "Playfair Display", echelle: 1.02, lettre: 0.6 }, arrondie: { nom: "Nunito", echelle: 1.02, lettre: 0.58 },
  condensee: { nom: "Oswald", echelle: 1.08, lettre: 0.48 },
};
// Ombre du texte : aucune, normale (défaut), forte.
const OMBRES = { aucune: "0 0 0 transparent", normale: "0 2px 8px rgba(0,0,0,0.7)", forte: "0 2px 3px rgba(0,0,0,0.95), 0 0 14px rgba(0,0,0,0.85)" };
const ESPACES = { aere: 0.05, tresaere: 0.12 };

// Mesures par forme (en pixels de l'affiche), puis facteurs des réglages.
const MESURES = {
  poster: { texte: 26, marge: 20, haut: 18, ligneBas: 24, logoL: 0.8, logoH: 0.24 },
  // Paysage : logo en bas à gauche, ligne du bas plus petite en bas à droite, alignés sur le même bas.
  landscape: { texte: 29, marge: 22, haut: 20, ligneBas: 26, logoL: 0.45, logoH: 0.34, cote: true, ligne: 0.72 },
};
// Tailles réglées à la main (0,6 à 1,4) : un facteur appliqué à la mesure de base.
const FORCE = { s: 0.7, m: 0.88, l: 0.96 };
const HAUTEUR_FONDU = { court: 0.4, normal: 0.52, long: 0.66 };
const VOILE = { 0: 0, s: 0.25, m: 0.45, l: 0.65 };
const OPACITE = { s: 0.6, m: 0.8, l: 1 };
const SEPARATEURS = { point: "·", barre: "|", puce: "•" };
const STYLES_DEFAUT = { statut: "texte", tendance: "fleche", qualite: "texte", titre: 1, note: "etoile", texte: 1, sep: "point", haut: 1, fondu: { couleur: "noir", force: "m" } };

async function telecharger(url, fetchImpl) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(DELAI_MS) });
  if (!res.ok) throw new Error(`image ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

const h = (type, style, children) => ({ type, props: { style, children } });
const svg = (taille, viewBox, d, fill) => ({
  type: "svg",
  props: { width: taille, height: taille, viewBox, children: { type: "path", props: { d, fill } } },
});
const ETOILE = "M12 2l2.9 6.9 7.1.6-5.4 4.7 1.6 7-6.2-3.8-6.2 3.8 1.6-7L2 9.5l7.1-.6z";
const FLECHE = "M7 17L17 7M9 7h8v8";
const SANS_OMBRE = "0 0 0 transparent";
const BADGES_NOTE = { imdb: { fond: OR, nom: "IMDb" }, tmdb: { fond: "#01b4e4", nom: "TMDB" }, moy: { fond: "#e8e8e8", nom: "MOY." },
  rt: { fond: "#fa320a", nom: "RT", clair: true }, mc: { fond: "#66cc33", nom: "MC" }, lb: { fond: "#40bcf4", nom: "LB" }, mal: { fond: "#2e51a2", nom: "MAL", clair: true } };
const fleche = (t, couleur) => ({
  type: "svg",
  props: { width: t * 0.9, height: t * 0.9, viewBox: "0 0 24 24", style: { marginRight: t * 0.3 },
    children: { type: "path", props: { d: FLECHE, fill: "none", stroke: couleur, strokeWidth: 3, strokeLinecap: "round", strokeLinejoin: "round" } } },
});
const img = (src, taille, style = {}) => ({ type: "img", props: { src, width: taille, height: taille, style: { width: taille, height: taille, ...style } } });

/** Hauteur occupée par la ligne du bas (pour poser le logo juste au-dessus). */
function hauteurLigne(content, m) {
  if (!content.line) return 0;
  const t = m.texte * (Number(content.styles.texte) || 1);
  return content.styles.note === "grand" && content.line.note ? t * 2.45 : t * 1.2;
}

// ---------- Notes ----------

/**
 * Pastille de marque d'une autre note : Rotten Tomatoes (tomate rouge), Metacritic (carré à la couleur du score),
 * Letterboxd (trois points), MyAnimeList (« MAL » sur son bleu).
 */
function sigle(s, n, t) {
  const c = t * 0.82;
  if (s === "lb") {
    const point = (x, couleur) => ({ type: "circle", props: { cx: x, cy: 6, r: 5, fill: couleur } });
    return { type: "svg", props: { width: c * 1.6, height: c * 0.62, viewBox: "0 0 32 12", children: [point(6, "#ff8000"), point(16, "#00e054"), point(26, "#40bcf4")] } };
  }
  if (s === "imdb" || s === "tmdb") {
    return h("div", { display: "flex", alignItems: "center", justifyContent: "center", width: c * 1.95, height: c, borderRadius: c * 0.18,
      background: s === "imdb" ? OR : "#01b4e4", color: ENCRE, fontSize: c * 0.46, fontWeight: 800, textShadow: SANS_OMBRE }, s === "imdb" ? "IMDb" : "TMDB");
  }
  if (s === "mal") {
    return h("div", { display: "flex", alignItems: "center", justifyContent: "center", width: c * 1.75, height: c, borderRadius: c * 0.18,
      background: "#2e51a2", color: "#fff", fontSize: c * 0.48, fontWeight: 800, textShadow: SANS_OMBRE }, "MAL");
  }
  const fond = s === "rt" ? "#fa320a" : n >= 6.1 ? "#66cc33" : n >= 4 ? "#ffcc33" : "#ff0000";
  return h("div", { display: "flex", alignItems: "center", justifyContent: "center", width: c * 1.35, height: c, borderRadius: s === "rt" ? c : c * 0.18,
    background: fond, color: s === "rt" ? "#fff" : ENCRE, fontSize: c * 0.52, fontWeight: 800, textShadow: SANS_OMBRE }, s === "rt" ? "RT" : "MC");
}

/** La note principale (★ 8,4, 8,4 ou badge IMDb/TMDB) puis les autres notes, serrées ensemble. */
function blocNotes(content, t, accent) {
  const st = content.styles, l = content.line, morceaux = [];
  const couleur = st.couleurNote && l.noteN ? couleurNote(l.noteN) : null;
  const halo = (c) => (st.couleurNote === "halo" && c ? { textShadow: `0 0 ${t * 0.45}px ${c}` } : {});
  if (l.note && st.note === "badge") {
    // Façon Posters+ : la source en petit et la note, sur une pastille à ses couleurs.
    const b = BADGES_NOTE[l.source] || BADGES_NOTE.imdb;
    morceaux.push(h("div", { display: "flex", alignItems: "center", background: b.fond, color: b.clair ? "#fff" : ENCRE, borderRadius: t * 0.18, padding: `${t * 0.04}px ${t * 0.25}px`, fontWeight: 800, textShadow: SANS_OMBRE }, [
      h("span", { fontSize: t * 0.6, marginRight: t * 0.22 }, b.nom), h("span", {}, l.note)]));
  } else if (l.note) {
    morceaux.push(h("div", { display: "flex", alignItems: "center", ...(couleur ? { color: couleur } : {}), ...halo(couleur) }, st.note === "etoile"
      ? [h("div", { display: "flex", marginRight: t * 0.25 }, svg(t * 0.8, "0 0 24 24", ETOILE, couleur || accent)), h("span", {}, l.note)]
      : [h("span", {}, l.note)]));
  }
  for (const x of l.notes || []) {
    const c = st.couleurNote ? couleurNote(x.n) : null;
    morceaux.push(h("div", { display: "flex", alignItems: "center", marginLeft: morceaux.length ? t * 0.45 : 0, ...(c ? { color: c } : {}), ...halo(c) },
      [h("div", { display: "flex", marginRight: t * 0.22 }, sigle(x.s, x.n, t)), h("span", {}, x.v)]));
  }
  // Une seule note : posée telle quelle (même dessin qu'avant les notes multiples).
  return morceaux.length > 1 ? h("div", { display: "flex", alignItems: "center" }, morceaux) : morceaux[0] || null;
}

// ---------- La ligne du bas ----------

/**
 * Largeur estimée de la ligne du bas, en multiples de la taille du texte (une lettre ≈ 0,56 ; Bebas ≈ 0,42) :
 * assez juste pour réduire le texte d'une ligne trop chargée avant qu'elle ne déborde ou ne passe à la ligne.
 */
function largeurLigne(l, st, police) {
  const c = (Object.values(POLICES).find((p) => p.nom === police) || POLICES.inter).lettre, mots = (x) => (x ? String(x).length * c : 0);
  if (st.note === "grand" && l.note) return mots(l.genre) * 0.77 + mots(l.note) * 2.45 + mots(l.annee) * 0.77 + mots(l.duree) * 0.77 + 2;
  const parts = [l.genre, l.note || (l.notes && l.notes.length), l.annee, l.duree].filter(Boolean).length;
  let em = mots(l.genre) + mots(l.annee) + mots(l.duree) + Math.max(0, parts - 1) * (0.7 + c);
  if (l.note) em += mots(l.note) + (st.note === "badge" ? 4 * c * 0.6 + 0.75 : st.note === "etoile" ? 1.05 : 0);
  for (const x of l.notes || []) em += (x.s === "mal" ? 1.75 : x.s === "imdb" || x.s === "tmdb" ? 1.95 : 1.35) + 0.22 + mots(x.v) + 0.45;
  if (l.age) em += 0.4 + (String(l.age).length + 1) * c * 0.72 + 0.55;
  if (l.plateforme) em += 1.55;
  return em;
}

/** La ligne du bas : genre · notes · année · durée (dans l'ordre choisi), ou la note en grand chiffre, puis l'âge et la plateforme. */
function ligneDuBas(content, m, accent, images, [w]) {
  const st = content.styles;
  // Ligne trop chargée pour sa place : le texte rapetisse (jusqu'à 55 %) au lieu de déborder ; si elle ne tient
  // toujours pas, le genre, puis la durée, puis l'année laissent la place (un texte plus petit ne se lirait plus).
  const place0 = (m.disposition === "cote" ? w * 0.5 : w - 2 * m.marge) - 4;
  let t = m.texte * (m.ligne || 1) * (Number(st.texte) || 1), l = content.line;
  // Seulement pour une ligne qui porte des éléments v2 (autres notes, durée, plateforme) : une ligne d'avant garde
  // exactement son dessin (même ETag, même image).
  const chargee = !!((l.notes && l.notes.length) || l.duree || l.plateforme);
  for (const k of chargee ? ["genre", "duree", "annee"] : []) {
    if (largeurLigne(l, st, m.police) * t * 0.55 <= place0) break;
    l = { ...l };
    delete l[k];
  }
  if (chargee) t *= Math.max(0.55, Math.min(1, place0 / (largeurLigne(l, st, m.police) * t)));
  const grand = st.note === "grand" && l.note;
  const morceaux = [];
  // L'âge conseillé, dans un petit cadre au bout de la ligne (sans séparateur).
  const age = l.age
    ? h("div", { display: "flex", border: `${Math.max(1.5, t * 0.07)}px solid ${m.encre || "rgba(255,255,255,0.85)"}`, borderRadius: t * 0.15, padding: `0 ${t * 0.2}px`, marginLeft: t * 0.4, fontSize: t * 0.72, fontWeight: 800, lineHeight: 1.3 }, "-" + l.age)
    : null;
  const plateforme = l.plateforme && images[l.plateforme] ? img(images[l.plateforme], t * 1.1, { borderRadius: t * 0.22, marginLeft: t * 0.45 }) : null;
  if (grand) {
    const couleur = st.couleurNote && l.noteN ? couleurNote(l.noteN) : "#fff";
    if (l.genre) morceaux.push(h("span", { fontSize: t * 0.77, opacity: 0.8, marginRight: t * 0.5 }, l.genre));
    morceaux.push(h("span", { fontSize: t * 2.45, fontWeight: 800, color: couleur, lineHeight: 1, ...(st.couleurNote === "halo" ? { textShadow: `0 0 ${t * 0.6}px ${couleur}` } : {}) }, l.note));
    if (l.annee) morceaux.push(h("span", { fontSize: t * 0.77, fontWeight: 500, opacity: 0.8, marginLeft: t * 0.5 }, l.annee));
    if (l.duree) morceaux.push(h("span", { fontSize: t * 0.77, fontWeight: 500, opacity: 0.8, marginLeft: t * 0.5 }, l.duree));
  } else {
    const parts = {
      g: l.genre ? h("span", {}, l.genre) : null,
      n: blocNotes(content, t, accent),
      a: l.annee ? h("span", { fontWeight: 500, opacity: 0.7 }, l.annee) : null,
    };
    const suite = [...(l.ordre || "gna")].map((k) => parts[k]);
    if (l.duree) suite.push(h("span", { fontWeight: 500, opacity: 0.7 }, l.duree));
    suite.filter(Boolean).forEach((p, i) => {
      if (i) morceaux.push(h("span", { margin: `0 ${t * 0.35}px`, opacity: 0.9 }, SEPARATEURS[st.sep]));
      morceaux.push(p);
    });
  }
  if (age) morceaux.push(age);
  if (plateforme) morceaux.push(plateforme);
  const place = {
    cote: { right: m.marge, justifyContent: "flex-end", alignItems: "flex-end" },
    centre: { left: 0, right: 0, justifyContent: "center", alignItems: "center" },
    gauche: { left: m.marge, justifyContent: "flex-start", alignItems: "center" },
  }[m.disposition];
  return h("div", {
    position: "absolute", bottom: m.ligneBas, display: "flex", ...place, whiteSpace: "nowrap",
    fontSize: t, fontWeight: 600, color: st.texteC || m.encre || "rgba(255,255,255,0.9)", textShadow: m.encre ? SANS_OMBRE : m.ombre, ...casseEtEspace(st, t),
  }, morceaux);
}

/** Majuscules et espacement des lettres choisis (rien par défaut). */
const casseEtEspace = (st, t) => ({ ...(st.casse === "maj" ? { textTransform: "uppercase" } : {}), ...(ESPACES[st.espace] ? { letterSpacing: t * ESPACES[st.espace] } : {}) });

/** Petite ligne sous la ligne du bas : réalisateur, accroche ou studio, raccourcie si elle ne tient pas. */
function ligne2(content, m, [w]) {
  const st = content.styles, t = m.texte2;
  const place = m.disposition === "cote" ? { right: m.marge, justifyContent: "flex-end" } : m.disposition === "gauche" ? { left: m.marge } : { left: 0, right: 0, justifyContent: "center" };
  const largeur = (m.disposition === "cote" ? w * 0.5 : w - 2 * m.marge), max = Math.max(8, Math.floor(largeur / (t * 0.56)));
  const texte = content.line2.length > max ? content.line2.slice(0, max - 1).trimEnd() + "…" : content.line2;
  // ligne2Inter : la police choisie n'a pas toutes ses lettres, la ligne entière est écrite en Inter (lib/contenu.js).
  return h("div", { position: "absolute", bottom: m.ligneBas2, display: "flex", ...place, whiteSpace: "nowrap", fontSize: t, fontWeight: 500,
    color: st.texteC || m.encre || "rgba(255,255,255,0.78)", textShadow: m.encre ? SANS_OMBRE : m.ombre, ...casseEtEspace(st, t), ...(content.ligne2Inter ? { fontFamily: "Inter" } : {}) }, texte);
}

/** Badge « Incontournable » : une étoile et le mot, à la couleur d'accent. */
function badgeCulte(t, accent, b) {
  return h("div", b
    ? { ...b, fontSize: t * 0.52, fontWeight: 800, letterSpacing: t * 0.05 }
    : { display: "flex", alignItems: "center", border: `1.5px solid ${accent}`, color: accent, borderRadius: 999, padding: `${t * 0.1}px ${t * 0.35}px`, fontSize: t * 0.52, fontWeight: 800, letterSpacing: t * 0.05, background: "rgba(0,0,0,0.35)" },
  [h("div", { display: "flex", marginRight: t * 0.2 }, svg(t * 0.55, "0 0 24 24", ETOILE, b ? b.color : accent)), h("span", {}, "INCONTOURNABLE")]);
}

/**
 * Petit badge d'information (langue des sources, rang dans la saga, avancement de la saison) : le style commun des badges s'il est choisi
 * (plein, verre, contour), sinon un contour blanc fin sur un léger voile ; avec la qualité en pastille, une pastille.
 */
function badgeInfo(texte, t, b, ombre, pastille = false) {
  const taille = { fontSize: t * 0.52, fontWeight: 800, letterSpacing: t * 0.06 };
  return h("div", b
    ? { ...b, ...taille }
    : pastille
      ? { display: "flex", alignItems: "center", background: "rgba(255,255,255,0.92)", color: ENCRE, borderRadius: 6, padding: `${t * 0.08}px ${t * 0.3}px`, ...taille }
      : { display: "flex", alignItems: "center", border: "1.5px solid rgba(255,255,255,0.85)", color: "#fff", borderRadius: t * 0.18, padding: `${t * 0.06}px ${t * 0.3}px`,
        background: "rgba(0,0,0,0.35)", textShadow: ombre, ...taille }, texte);
}

/** Barre fine : un trait à la couleur d'accent juste au-dessus de la ligne du bas. */
function barreFine(content, m, [w], accent) {
  const t = m.texte * (m.ligne || 1) * (Number(content.styles.texte) || 1), large = Math.round(w * 0.22);
  const bas = m.ligneBas + hauteurLigne(content, m) * (m.ligne || 1) + t * 0.35;
  const place = m.disposition === "cote" ? { right: m.marge } : m.disposition === "gauche" ? { left: m.marge } : { left: Math.round((w - large) / 2) };
  return h("div", { position: "absolute", bottom: bas, width: large, height: 3, borderRadius: 2, background: accent, display: "flex", ...place });
}

// ---------- Le haut ----------

/** Boîte commune des badges du haut quand un style commun est choisi (plein, verre, contour). */
function boite(badges, t, accent, ombre = OMBRES.normale) {
  if (!badges) return null;
  const a = OPACITE[badges.opacite] || 1, rayon = { arrondi: t * 0.25, carre: 2, pilule: 999 }[badges.forme] || t * 0.25;
  const texte = badges.couleur === "or" ? accent : badges.couleur === "noir" ? ENCRE : "#fff";
  // Fond du style plein : la couleur du nuancier choisie, sinon crème (texte noir) ou encre (texte clair).
  const rvb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(",");
  const fond = {
    plein: { background: badges.fond ? `rgba(${rvb(badges.fond)},${a})` : badges.couleur === "noir" ? `rgba(243,234,215,${a})` : `rgba(18,11,14,${0.85 * a})` },
    verre: { background: `rgba(255,255,255,${0.18 * a})`, border: "1px solid rgba(255,255,255,0.35)" },
    contour: { border: `1.5px solid ${badges.couleur === "or" ? accent : "rgba(255,255,255,0.85)"}` },
  }[badges.style] || {};
  return { display: "flex", alignItems: "center", borderRadius: rayon, padding: `${t * 0.14}px ${t * 0.38}px`, color: texte, textShadow: badges.style === "plein" ? SANS_OMBRE : ombre, ...fond };
}

/**
 * Avancement de la saison en cours : une barre fine (épisodes diffusés sur épisodes de la saison) à la couleur
 * d'accent, et « S2 · 5/8 » à côté (du côté de l'image, pour rester aligné sur le bord).
 */

/** Le statut, puis le rang de tendance dessous (en haut à gauche, ou à droite si les côtés sont inversés). */
function blocStatut(content, m, accent, place, descente) {
  const cote = place.cote;
  const st = content.styles, t = m.texte * (Number(st.haut) || 1), pile = [], b = boite(st.badges, t, accent, m.ombre);
  if (content.statut) {
    pile.push(b
      ? h("div", { ...b, fontSize: t * 0.62, fontWeight: 800, letterSpacing: t * 0.05 }, content.statut)
      : st.statut === "etiquette"
        ? h("div", { display: "flex", background: CREME, color: ENCRE, borderRadius: 5, padding: "4px 8px", fontSize: t * 0.62, fontWeight: 800, letterSpacing: t * 0.05 }, content.statut)
        : h("div", { display: "flex", fontSize: t * 0.7, fontWeight: 800, letterSpacing: t * 0.08, color: "#fff", textShadow: m.ombre }, content.statut));
    // Petite ligne sous le statut (« AU CINÉMA », puis « DISPO LE 1 DÉC. »).
    if (content.statut2) pile.push(h("div", { display: "flex", marginTop: -t * 0.12, fontSize: t * 0.5, fontWeight: 700, letterSpacing: t * 0.05, color: "#fff", opacity: 0.85, textShadow: m.ombre }, content.statut2));
  }
  // L'avancement de la saison dans un petit badge, comme la saga : « S28 · ÉP. 2/8 » (en simple texte, il se lisait mal).
  if (content.avance) pile.push(badgeInfo(`S${content.avance.s} · ÉP. ${content.avance.n}/${content.avance.t}`, t, b, m.ombre));
  if (content.rank) {
    if (b) {
      pile.push(h("div", { ...b, fontSize: t * 0.86, fontWeight: 800 }, [fleche(t * 0.86, b.color === ENCRE ? ENCRE : accent), h("span", {}, `N°${content.rank}`)]));
    } else if (st.tendance === "ruban") {
      const ruban = cote === "left"
        ? { marginLeft: -m.marge, borderRadius: "0 6px 6px 0", padding: `4px 12px 4px ${m.marge}px` }
        : { marginRight: -m.marge, borderRadius: "6px 0 0 6px", padding: `4px ${m.marge}px 4px 12px` };
      pile.push(h("div", { display: "flex", background: accent, color: ENCRE, fontSize: t * 0.92, fontWeight: 800, ...ruban }, `N°${content.rank}`));
    } else {
      pile.push(h("div", { display: "flex", alignItems: "center", fontSize: t, fontWeight: 800, color: "#fff", textShadow: m.ombre }, [fleche(t, accent), h("span", {}, `N°${content.rank}`)]));
    }
  }
  if (content.culte) pile.push(badgeCulte(t, accent, b));
  if (content.saga) pile.push(badgeInfo(`SAGA · ${content.saga.n}/${content.saga.t}`, t, b, m.ombre));
  if (!pile.length) return null;
  return h("div", { position: "absolute", ...positionBloc(m, place, descente), display: "flex", flexDirection: "column", alignItems: cote === "left" ? "flex-start" : "flex-end", gap: t * 0.25 }, pile);
}

// Logo Dolby Vision : deux « D » pleins, arrondis face à face au milieu (dessiné ici, en couleur du texte).
export const DOLBY = "M3 2h10a10 10 0 0 1 0 20H3zM45 2H35a10 10 0 0 0 0 20h10z";

/** « 4K » (ou « 1080p »), puis une fine barre et « HDR », « HDR10+ » ou le logo Dolby Vision, puis « ATMOS ». */
export function elementsQualite(extra, t, pastille, label = "4K", atmos = false) {
  const q = [h("span", {}, label)];
  const trait = () => h("div", { display: "flex", width: 3, height: t * 0.92, background: pastille ? "rgba(0,0,0,0.3)" : "rgba(255,255,255,0.55)", margin: `0 ${t * 0.45}px` });
  if (extra) {
    q.push(trait());
    q.push(extra === "DV"
      ? { type: "svg", props: { width: t * 1.6, height: t * 0.8, viewBox: "0 0 48 24", style: { opacity: 0.92 },
          children: { type: "path", props: { d: DOLBY, fill: pastille ? ENCRE : "#fff", fillRule: "evenodd" } } } }
      : h("span", { fontWeight: 500, opacity: 0.85 }, extra));
  }
  if (atmos) {
    q.push(trait());
    q.push(h("span", { fontSize: t * 0.6, fontWeight: 800, letterSpacing: t * 0.06, opacity: 0.9 }, "ATMOS"));
  }
  return q;
}

/** La qualité (« 4K | HDR »…) et, dessous, le logo de plateforme en coin ; en haut à droite (à gauche si inversé). */
function blocQualite(content, m, accent, place, descente, images) {
  const cote = place.cote;
  const st = content.styles, t = m.texte * (Number(st.haut) || 1), b = boite(st.badges, t, accent, m.ombre), pile = [];
  if (content.quality) {
    const pastille = !b && st.qualite === "pastille";
    const q = elementsQualite(content.quality.extra, t, pastille || (b && b.color === ENCRE), content.quality.label || "4K", !!content.quality.atmos);
    pile.push(h("div", b
      ? { ...b, fontSize: t * 0.85, fontWeight: 800 }
      : pastille
        ? { display: "flex", alignItems: "center", background: "rgba(255,255,255,0.92)", color: ENCRE, borderRadius: 6, padding: "3px 9px", fontSize: t * 0.85, fontWeight: 800 }
        : { display: "flex", alignItems: "center", fontSize: t, fontWeight: 800, color: "#fff", textShadow: m.ombre }, q));
  }
  if (content.langue) pile.push(badgeInfo(content.langue, t, b, m.ombre, !b && st.qualite === "pastille"));
  if (content.coin && images[content.coin]) pile.push(img(images[content.coin], Math.round(t * 1.45), { borderRadius: t * 0.3 }));
  if (!pile.length) return null;
  return h("div", { position: "absolute", ...positionBloc(m, place, descente), display: "flex", flexDirection: "column", alignItems: cote === "left" ? "flex-start" : "flex-end", gap: t * 0.3 }, pile);
}

/** Place d'un bloc de badges : un coin du haut (sous le bandeau s'il est de ce côté), ou un coin du bas, juste au-dessus du titre. */
function positionBloc(m, place, descente) {
  // En bas seulement s'il y a la place au-dessus du titre (sinon le bloc sortirait de l'image) : sinon en haut.
  return place.vertical === "bottom" && m.basOk ? { [place.cote]: m.marge, bottom: m.basBlocs } : { [place.cote]: m.marge, top: m.haut + descente };
}

/** Bandeau en coin : une bande à la couleur d'accent, en diagonale, qui porte le statut ou le N° de tendance. */
/**
 * Taille du texte du bandeau : celle des badges, réduite pour qu'un texte long (« PRÉVU VERS LE 12 MARS 2027 »)
 * tienne dans la partie visible de la bande (environ 62 % de sa longueur ; une lettre ≈ 0,62 de la taille).
 */
export function tailleBandeau(texte, t, L) {
  return Math.min(t * 0.58, (L * 0.62) / (String(texte).length * 0.62));
}

function bandeauEnCoin(content, m, [w], accent) {
  const t = m.texte * (Number(content.styles.haut) || 1), L = Math.round(Math.min(w, 600) * 0.5), H = Math.round(t * 1.15), d = Math.round(L * 0.3);
  const taille = tailleBandeau(content.bandeau.texte, t, L);
  const droite = content.bandeau.coin !== "g";
  return h("div", {
    position: "absolute", left: droite ? w - d - L / 2 : d - L / 2, top: d - H / 2, width: L, height: H,
    display: "flex", alignItems: "center", justifyContent: "center", background: accent, color: ENCRE,
    fontSize: taille, fontWeight: 800, letterSpacing: taille * 0.08, transform: `rotate(${droite ? 45 : -45}deg)`, boxShadow: "0 2px 6px rgba(0,0,0,0.45)",
  }, content.bandeau.texte);
}
/** Place que le bandeau prend dans son coin : les badges de ce côté descendent d'autant. */
const descenteBandeau = (content, [w]) => Math.round(Math.min(w, 600) * 0.5 * 0.3 * 1.55);

/** Coins des deux blocs de badges : { pStatut, pQualite }, chacun { cote: "left" | "right", vertical: "top" | "bottom" }. */
function placesDesBlocs(st) {
  // Coins des blocs : « auto » = statut à gauche et qualité à droite (ou l'inverse) en haut ; sinon le coin choisi.
  const [coteStatut, coteQualite] = st.inverse ? ["right", "left"] : ["left", "right"];
  const coins = st.coins || {};
  const placeDe = (coin, cote) => (coin && coin !== "auto" ? { cote: coin[1] === "g" ? "left" : "right", vertical: coin[0] === "b" ? "bottom" : "top" } : { cote, vertical: "top" });
  let pStatut = placeDe(coins.statut, coteStatut), pQualite = placeDe(coins.qualite, coteQualite);
  // Deux blocs dans le même coin : celui laissé sur « Auto » passe en face (la qualité si les deux sont choisis).
  if (pStatut.cote === pQualite.cote && pStatut.vertical === pQualite.vertical) {
    const enFace = (pl) => ({ ...pl, cote: pl.cote === "left" ? "right" : "left" });
    if (coins.statut && coins.statut !== "auto" && (!coins.qualite || coins.qualite === "auto" || coins.qualite === coins.statut)) pQualite = enFace(pQualite);
    else pStatut = enFace(pStatut);
  }
  return { pStatut, pQualite };
}

/**
 * Coins du haut sans rien dessus (ni bloc de badges, ni bandeau), le droit d'abord : pour l'emblème de l'habillage de
 * saison. Un bloc placé en bas mais remonté faute de place (m.basOk) occupe bien son coin du haut.
 */
function coinsHautLibres(content, m) {
  const { pStatut, pQualite } = placesDesBlocs(content.styles);
  const enHaut = (p) => p.vertical === "top" || !m.basOk;
  const pris = new Set();
  if ((content.statut || content.rank || content.culte || content.saga || content.avance) && enHaut(pStatut)) pris.add(pStatut.cote);
  if ((content.quality || content.coin || content.langue) && enHaut(pQualite)) pris.add(pQualite.cote);
  if (content.bandeau) pris.add(content.bandeau.coin === "g" ? "left" : "right");
  return [["hd", "right"], ["hg", "left"]].filter(([, cote]) => !pris.has(cote)).map(([c]) => c);
}

/** Calque des textes et badges, en SVG transparent de la taille de l'affiche. */
async function calqueTexte(content, taille, m, accent, images) {
  const [w, hgt] = taille, st = content.styles, enfants = [];
  if (content.line) enfants.push(ligneDuBas(content, m, m.encre ? OR_SUR_CLAIR : accent, images, taille));
  if (content.line && st.barre === "fine" && content.full) enfants.push(barreFine(content, m, taille, accent));
  if (content.line2) enfants.push(ligne2(content, m, taille));
  const { pStatut, pQualite } = placesDesBlocs(st);
  const coinBandeau = content.bandeau ? (content.bandeau.coin === "g" ? "left" : "right") : null;
  const descente = (p) => (p.vertical === "top" && p.cote === coinBandeau ? descenteBandeau(content, taille) : 0);
  const statut = blocStatut(content, m, accent, pStatut, descente(pStatut));
  if (statut) enfants.push(statut);
  const qualite = blocQualite(content, m, accent, pQualite, descente(pQualite), images);
  if (qualite) enfants.push(qualite);
  if (content.bandeau) enfants.push(bandeauEnCoin(content, m, taille, accent));
  if (!enfants.length) return null;
  const racine = h("div", { width: w, height: hgt, display: "flex", position: "relative", fontFamily: m.police }, enfants);
  return Buffer.from(await satori(racine, { width: w, height: hgt, fonts: FONTS }));
}

// ---------- Couleurs, dégradés, flous ----------

/** L'image avec sa moitié droite en noir et blanc. */
async function moitieEnGris(base, w, h) {
  const moitie = Math.round(w / 2);
  const droite = await sharp(base).extract({ left: moitie, top: 0, width: w - moitie, height: h }).grayscale().toColourspace("srgb").toBuffer();
  return sharp(base).composite([{ input: droite, left: moitie, top: 0 }]).toBuffer();
}

/** Couleur moyenne du bas de l'image, en HSL (teinte 0–6, saturation). */
async function hslDuBas(base, [w, hgt]) {
  const bande = await sharp(base).extract({ left: 0, top: Math.round(hgt * 0.6), width: w, height: Math.round(hgt * 0.4) }).toBuffer();
  const [r, g, b] = (await sharp(bande).stats()).channels.map((c) => c.mean / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  let hue = 0, s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    if (hue < 0) hue += 6;   // rouge dominant avec plus de bleu que de vert (affiches rouges, roses, magenta)
  }
  return { hue, s };
}
const hex = ({ hue, s }, L) => {
  const C = (1 - Math.abs(2 * L - 1)) * s, X = C * (1 - Math.abs((hue % 2) - 1)), M = L - C / 2;
  const [r1, g1, b1] = hue < 1 ? [C, X, 0] : hue < 2 ? [X, C, 0] : hue < 3 ? [0, C, X] : hue < 4 ? [0, X, C] : hue < 5 ? [X, 0, C] : [C, 0, X];
  const x = (v) => Math.round((v + M) * 255).toString(16).padStart(2, "0");
  return `#${x(r1)}${x(g1)}${x(b1)}`;
};
/** Teinte du fondu « couleurs de l'affiche » : la couleur du bas de l'image, sombre (18 %) et saturée. */
const teinteSombre = (hsl) => hex({ hue: hsl.hue, s: Math.min(1, hsl.s * 1.4) }, 0.18);
/** Accent « couleur de l'affiche » : la même teinte, vive (62 %), assez saturée pour se voir. */
const teinteVive = (hsl) => hex({ hue: hsl.hue, s: Math.max(0.55, Math.min(1, hsl.s * 1.6)) }, 0.62);

/** Dégradés : fondu du bas, voile du haut sous les badges, vignette sur les bords. */
function calqueDegrades(content, [w, hgt], teinte) {
  const st = content.styles, fondu = content.full && st.fondu;
  const voile = VOILE[st.voile ?? "m"], haut = voile > 0 && !!(content.statut || content.rank || content.quality || content.bandeau || content.coin || content.culte
    || content.langue || content.avance || content.saga);
  if (!fondu && !haut && !st.vignette && !st.cadre) return null;
  const hb = Math.round(hgt * ((fondu && fondu.taille) || HAUTEUR_FONDU[(fondu && fondu.hauteur) || "normal"])), hh = Math.round(hgt * 0.22);
  // Couleur du fondu : celle du nuancier si elle est choisie, sinon les couleurs de l'affiche ou le noir.
  const couleur = fondu && fondu.teinte ? fondu.teinte : fondu && fondu.couleur === "affiche" && teinte ? teinte : "#000", force = fondu ? fondu.opacite || FORCE[fondu.force] : 0;
  const bords = teinte && fondu && fondu.couleur === "affiche" ? teinte : "#000";
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hgt}">
  <defs>
    <linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${couleur}" stop-opacity="0"/><stop offset="1" stop-color="${couleur}" stop-opacity="${force}"/></linearGradient>
    <linearGradient id="h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="${voile}"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient>
    <radialGradient id="v" cx="0.5" cy="0.5" r="0.7"><stop offset="0.45" stop-color="${bords}" stop-opacity="0"/><stop offset="1" stop-color="${bords}" stop-opacity="0.6"/></radialGradient>
  </defs>
  ${st.vignette ? `<rect x="0" y="0" width="${w}" height="${hgt}" fill="url(#v)"/>` : ""}
  ${fondu ? `<rect x="0" y="${hgt - hb}" width="${w}" height="${hb}" fill="url(#b)"/>` : ""}
  ${haut ? `<rect x="0" y="0" width="${w}" height="${hh}" fill="url(#h)"/>` : ""}
  ${st.cadre ? `<rect x="2" y="2" width="${w - 4}" height="${hgt - 4}" fill="none" stroke="${st.cadre}" stroke-width="4"/>` : ""}
</svg>`);
}

// ---------- Titre lisible sur une image claire ----------

const lineaire = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const enSrgb = (l) => (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055);
const luminance = (r, g, b) => 0.2126 * lineaire(r / 255) + 0.7152 * lineaire(g / 255) + 0.0722 * lineaire(b / 255);
// Contraste voulu entre le titre ou la ligne du bas et ce qu'il y a dessous (règle d'accessibilité : 3 au moins pour un grand
// texte, 4,5 pour un petit). VOILE_MAX, VOILE_TITRE_MAX : l'image se devine toujours. Un titre plus sombre que TITRE_SOMBRE : pas de
// voile pour lui, il le rendrait moins lisible.
const CONTRASTE_TITRE = 3.5, CONTRASTE_LIGNE = 4.5, VOILE_MAX = 0.82, VOILE_TITRE_MAX = 0.6, TITRE_SOMBRE = 0.12, TEINTE_VOILE = 0.12;

/** Luminance d'une zone RGB(A) brute : moyenne et écart-type ; `alpha` : pondérée par l'opacité (un logo). */
function lumiere({ data, info }, { left, top, width, height }, alpha = false) {
  const x1 = Math.min(info.width, left + width), y1 = Math.min(info.height, top + height), k = info.channels;
  let p = 0, s = 0, s2 = 0;
  for (let y = Math.max(0, top); y < y1; y += 2) for (let x = Math.max(0, left); x < x1; x += 2) {
    const i = (y * info.width + x) * k, a = alpha ? data[i + 3] / 255 : 1;
    if (!a) continue;
    const l = luminance(data[i], data[i + 1], data[i + 2]);
    p += a; s += a * l; s2 += a * l * l;
  }
  const moyenne = p ? s / p : 0;
  return { moyenne, ecart: p ? Math.sqrt(Math.max(0, s2 / p - moyenne * moyenne)) : 0 };
}

/** Opacité du voile qui amène un fond de luminance `fond` au contraste voulu sous un texte de luminance `texte`. */
function opaciteVoile(fond, texte, contraste) {
  const but = enSrgb(Math.max(0.02, (texte + 0.05) / contraste - 0.05)), v = enSrgb(Math.min(1, fond));
  return v <= but ? 0 : Math.min(VOILE_MAX, (v - but) / (v - Math.min(TEINTE_VOILE, but * 0.9)));
}

/**
 * Un logo noir ou très foncé (Une merveilleuse histoire du temps, 2001, L'Odyssée) disparaît dans le bas assombri de
 * l'affiche : ses couleurs foncées passent en clair, la teinte gardée (noir : blanc ; bleu nuit : bleu pâle), et le
 * reste ne bouge pas (le rouge du Tout Nouveau Testament). Seulement si la moitié au moins de ses lettres est très
 * foncée, sans clair pour se détacher (un titre noir dans un cadre blanc) ni couleurs vives (un logo rouge ou jaune
 * bordé de noir : My Hero Academia, Jumanji, Spider-Man gardent les leurs). Rend le même logo sinon.
 */
const FONCE = 0.11, FONCE_MAX = 130, PART_FONCEE = 0.5, CLAIR = 0.4, PART_CLAIRE = 0.15, PART_VIVE = 0.25;
async function eclaircirLogo(logo) {
  const { data, info } = await sharp(logo.input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let pleins = 0, fonces = 0, clairs = 0, vifs = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const l = luminance(data[i], data[i + 1], data[i + 2]), max = Math.max(data[i], data[i + 1], data[i + 2]);
    pleins++; if (l < FONCE && max <= FONCE_MAX) fonces++; else if (l > CLAIR) clairs++;
    if (max > 150 && max - Math.min(data[i], data[i + 1], data[i + 2]) > 80) vifs++;
  }
  if (!pleins || fonces < pleins * PART_FONCEE || clairs > pleins * PART_CLAIRE || vifs > pleins * PART_VIVE) return logo;
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    // Clarté TSL retournée (l : 1 - l) : sur le noir et les couleurs foncées ; de moins en moins jusqu'à 45 %.
    const max = Math.max(data[i], data[i + 1], data[i + 2]) / 255, min = Math.min(data[i], data[i + 1], data[i + 2]) / 255, l = (max + min) / 2;
    if (l >= 0.45) continue;
    const force = l <= 0.3 ? 1 : (0.45 - l) / 0.15, ajout = (1 - 2 * l) * force * 255;
    for (let c = 0; c < 3; c++) data[i + c] = Math.min(255, Math.round(data[i + c] + ajout));
  }
  return { ...logo, input: await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png({ compressionLevel: 0 }).toBuffer() };
}

/**
 * Le même secours en haut : « AU CINÉMA » et sa date en blanc sur un ciel blanc (Dune, troisième partie). null si rien
 * n'est écrit en haut, ou si ça se lit déjà.
 */
function calqueHautLisible(fond, content, [w, hgt]) {
  if (coinsBas(content.styles)) return null;
  // Les badges encadrés (saga, « Incontournable », épisodes) ont déjà leur fond sombre.
  const gauche = content.statut || content.rank, droite = content.quality || content.langue;
  const zone = (left) => { const x = lumiere(fond, { left, top: Math.round(hgt * 0.02), width: Math.round(w * 0.5), height: Math.round(hgt * 0.13) }); return x.moyenne + x.ecart / 2; };
  const voile = Math.min(0.5, opaciteVoile(Math.max(gauche ? zone(0) : 0, droite ? zone(Math.round(w * 0.5)) : 0), 1, CONTRASTE_TITRE));
  if (voile < 0.04) return null;
  const H = Math.round(hgt * 0.3);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hgt}"><defs><linearGradient id="t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="${voile.toFixed(3)}"/><stop offset="0.45" stop-color="#000" stop-opacity="${voile.toFixed(3)}"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient></defs><rect width="${w}" height="${H}" fill="url(#t)"/></svg>`);
}

/**
 * Affiche claire (Amour & turbulences, le 21 décembre 2026 : titre blanc sur sol blanc) : un voile sombre de plus sous
 * le titre et la ligne du bas, juste assez opaque pour les lire. null quand ils se lisent déjà : rien ne change alors.
 * fond : l'image avec son fondu, en pixels bruts ; logo : le calque du titre.
 */
async function calqueLisible(fond, logo, content, [w, hgt], m, hsl) {
  const hautLigne = Math.round(hgt - m.ligneBas - hauteurLigne(content, m) - m.texte * 0.2);
  let titre = 0, ligne = 0, hautTitre = hautLigne;
  if (logo) {
    const lu = await sharp(logo.input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const zone = { left: 0, top: 0, width: lu.info.width, height: lu.info.height }, encre = lumiere(lu, zone, true).moyenne;
    if (encre >= TITRE_SOMBRE) {
      const dessous = lumiere(fond, { ...zone, left: logo.left, top: logo.top });
      titre = Math.min(VOILE_TITRE_MAX, opaciteVoile(dessous.moyenne + dessous.ecart / 2, encre, CONTRASTE_TITRE));
      hautTitre = Math.min(hautTitre, logo.top);
    }
  }
  if (content.line) {
    const dessous = lumiere(fond, { left: 0, top: hautLigne, width: w, height: hgt - hautLigne });
    // Couleur choisie dans la régie (texteC) : la sienne ; sombre, pas de voile.
    const c = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(content.styles.texteC || ""), encre = c ? luminance(...c.slice(1).map((x) => parseInt(x, 16))) : 1;
    if (encre >= TITRE_SOMBRE) ligne = opaciteVoile(dessous.moyenne + dessous.ecart / 2, encre, CONTRASTE_LIGNE);
  }
  if (Math.max(titre, ligne) < 0.04) return null;
  // Déjà à son opacité en haut du titre, et adouci au-dessus sur 14 % de la hauteur : pas de bord visible.
  const debut = Math.max(0, hautTitre - Math.round(hgt * 0.14)), H = hgt - debut, part = (y) => Math.min(1, Math.max(0, (y - debut) / H)).toFixed(4);
  const couleur = hsl ? hex({ hue: hsl.hue, s: Math.min(0.6, hsl.s) }, TEINTE_VOILE) : "#000";
  const arret = (o, a) => `<stop offset="${o}" stop-color="${couleur}" stop-opacity="${a.toFixed(3)}"/>`;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hgt}"><defs><linearGradient id="l" x1="0" y1="0" x2="0" y2="1">
${arret(0, 0)}${arret(part(debut + (hautTitre - debut) * 0.5), titre * 0.4)}${arret(part(hautTitre), titre * 0.9)}${arret(part((hautTitre + hautLigne) / 2), titre)}${arret(part(hautLigne), Math.max(titre, ligne))}${arret(1, Math.max(titre, ligne))}
</linearGradient></defs><rect x="0" y="${debut}" width="${w}" height="${H}" fill="url(#l)"/></svg>`);
}

/** Une bande de l'image floutée (de top à bottom), avec un masque SVG facultatif pour l'adoucir. */
async function bandeFloue(flouDe, [w, hgt], top, masque) {
  const haut = hgt - top;
  const floue = await sharp(await flouDe()).extract({ left: 0, top, width: w, height: haut }).toBuffer();
  const input = masque ? await sharp(floue).ensureAlpha().composite([{ input: masque(w, haut), blend: "dest-in" }]).png({ compressionLevel: 0 }).toBuffer() : floue;
  return { input, left: 0, top };
}

/** Le bas de l'image flouté, de plus en plus en descendant (fondu « flou », comme un verre dépoli sous le titre). */
function calqueFlou(flouDe, taille, part) {
  const [w, hgt] = taille, top = hgt - Math.round(hgt * part);
  return bandeFloue(flouDe, taille, top, (lw, lh) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${lw}" height="${lh}"><defs><linearGradient id="m" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.45" stop-color="#fff" stop-opacity="1"/></linearGradient></defs><rect width="${lw}" height="${lh}" fill="url(#m)"/></svg>`));
}

/** Barre d'infos en verre : une bande floutée et assombrie sous la ligne du bas, bordée d'un filet clair. */
async function calquesBarreVerre(flouDe, content, taille, m) {
  const [w, hgt] = taille, t = m.texte * (m.ligne || 1) * (Number(content.styles.texte) || 1);
  const top = Math.max(0, Math.round(hgt - m.ligneBas - hauteurLigne(content, m) * (m.ligne || 1) - t * 0.55));
  const verre = await bandeFloue(flouDe, taille, top);
  const voile = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hgt - top}"><rect width="${w}" height="${hgt - top}" fill="#000" fill-opacity="0.32"/><rect width="${w}" height="1" fill="#fff" fill-opacity="0.22"/></svg>`);
  return [verre, { input: voile, left: 0, top }];
}

// ---------- Images ----------

// Adresses des images d'une affiche : le fond (w780 suffit pour 800 px de large), le logo, la plateforme.
// Image du film recadrée en portrait (fondLarge) : un fond 16:9 dont on ne garde qu'un tiers, demandé en w1280.
// Une image de bande-annonce (lib/fondVideo.js) a déjà son adresse complète.
const urlFond = (content) => /^https:\/\/(?:i\.ytimg\.com|assets\.fanart\.tv)\//.test(content.image) ? content.image : IMG + (content.fondLarge ? "w1280" : content.shape === "landscape" ? "w780" : "w500") + content.image;
const urlLogo = (content) => (content.full && content.logo ? IMG + (/\.svg$/i.test(content.logo) ? "original" : "w500") + content.logo : null);
const cheminsPlateforme = (content) => [content.line && content.line.plateforme, content.coin].filter(Boolean);
const urlPlateforme = (chemin) => IMG + "w92" + chemin;

/** Les images que draw() téléchargera : on peut les demander en avance. */
export const imageUrls = (content) => [content.fondUni ? null : urlFond(content), urlLogo(content), ...cheminsPlateforme(content).map(urlPlateforme)].filter(Boolean);

/** Logos de plateforme en data: URL (satori ne télécharge rien) ; un logo introuvable est simplement omis. */
async function imagesPlateforme(content, fetchImpl) {
  const out = {};
  await Promise.all(cheminsPlateforme(content).map(async (c) => {
    try { out[c] = "data:image/png;base64," + (await sharp(await telecharger(urlPlateforme(c), fetchImpl)).resize(92, 92).png().toBuffer()).toString("base64"); }
    catch { /* pas de logo de plateforme */ }
  }));
  return out;
}

/**
 * Le titre écrit en texte (titre sans aucun logo chez TMDB), en blanc, dans la police choisie : une image comme un
 * logo, qui passe ensuite par le même chemin (taille, place, effet). Plus le titre est long, plus les lettres sont
 * petites (deux ou trois lignes au plus). titreInter : la police choisie n'a pas toutes ses lettres (Ş, cyrillique…),
 * le titre entier est écrit en Inter (lib/contenu.js).
 */
async function titreEnImage(content, aGauche) {
  const police = content.titreInter ? POLICES.inter : POLICES[content.styles.police] || POLICES.inter;
  const poids = { "Bebas Neue": 400, Oswald: 700 }[police.nom] || 800;
  const texte = String(content.titreTexte).toUpperCase();
  const taille = Math.round(150 * police.echelle * Math.sqrt(16 / Math.max(16, texte.length)));
  const [L, H] = [1200, 640];
  const racine = { type: "div", props: { style: {
    width: L, height: H, display: "flex", alignItems: "center", justifyContent: aGauche ? "flex-start" : "center",
    textAlign: aGauche ? "left" : "center", color: "#fff", fontFamily: police.nom, fontWeight: poids, fontSize: taille, lineHeight: 1.02,
  }, children: texte } };
  return sharp(Buffer.from(await satori(racine, { width: L, height: H, fonts: FONTS }))).png({ compressionLevel: 0 }).toBuffer();
}

/** Le logo du titre, réduit dans sa boîte (selon la taille choisie) et centré au-dessus de la ligne. */
async function calqueLogo(content, [w, hgt], m, fetchImpl) {
  const url = urlLogo(content);
  const ecrit = !url && content.full && content.titreTexte;
  if (!url && !ecrit) return null;
  const echelle = Number(content.styles.titre) || 1, large = Number(content.styles.large) || 1;
  // Agrandi à la main, le logo reste dans l'affiche : jamais plus large qu'elle (marges comprises) ni plus haut que sa moitié.
  const boiteL = Math.min(Math.round(w * m.logoL * echelle * large), w - 2 * m.marge), boiteH0 = Math.min(Math.round(hgt * m.logoH * echelle), Math.round(hgt * 0.5));
  // Titre écrit : moins haut qu'un logo (un titre court comme « EB » remplirait sinon toute la boîte).
  const boiteH = ecrit ? Math.round(boiteH0 * 0.5) : boiteH0;
  const svgLogo = !ecrit && /\.svg$/i.test(content.logo);
  const brut = ecrit ? await titreEnImage(content, m.disposition !== "centre") : await telecharger(url, fetchImpl);
  // Marges transparentes retirées : seule la partie visible du logo compte pour sa taille et sa place.
  // Un SVG est dessiné à la taille utile (environ 2 fois sa boîte), pas à sa taille déclarée, qui peut être énorme.
  let options = {};
  if (svgLogo) {
    const { width } = await sharp(brut).metadata();
    options = { density: Math.min(300, Math.max(1, (72 * 2 * boiteL) / (width || 1))) };
  }
  const source = await sharp(brut, options).ensureAlpha().png({ compressionLevel: 0 }).toBuffer();
  const zone = cadreVisible(await sharp(source).raw().toBuffer({ resolveWithObject: true }));
  const { data, info } = await sharp(source).extract(zone)
    .resize({ width: boiteL, height: boiteH, fit: "inside" })
    .png({ compressionLevel: 0 }).toBuffer({ resolveWithObject: true });
  // Placé d'après sa partie pleine (les lettres) : halos et traînées semi-transparents ne le décalent pas.
  const plein = cadreVisible(await sharp(data).raw().toBuffer({ resolveWithObject: true }), 128);
  // Hauteur du titre réglée à la main : le logo remonte d'une part de la hauteur de l'image.
  const monte = Math.round(hgt * (Number(content.styles.monte) || 0));
  if (m.disposition === "cote") {
    // Paysage : les lettres commencent à la marge de gauche, et le logo descend jusqu'au bas de la ligne.
    const left = Math.min(Math.max(Math.round(m.marge - plein.left), 0), w - info.width);
    return avecEffet({ input: data, left, top: Math.max(0, Math.round(hgt - m.ligneBas - info.height - monte)) }, info, content.styles.effet, [w, hgt]);
  }
  // Au centre, ou à gauche (les lettres à la marge), au-dessus de la ligne du bas.
  const voulu = m.disposition === "gauche" ? m.marge - plein.left : w / 2 - (plein.left + plein.width / 2);
  const left = Math.min(Math.max(Math.round(voulu), 0), w - info.width);
  const bas = m.ligneBas + hauteurLigne(content, m) + m.texte * 0.65 + monte;
  return avecEffet({ input: data, left, top: Math.max(0, Math.round(hgt - bas - info.height)) }, info, content.styles.effet, [w, hgt]);
}

/**
 * Ombre ou halo sous le logo : sa silhouette (noire ou blanche) floutée, posée juste dessous. Sans effet : le logo
 * seul (même objet qu'avant). La silhouette est recadrée pour rester dans l'affiche.
 */
async function avecEffet(calque, info, effet, [w, hgt]) {
  if (effet !== "ombre" && effet !== "halo") return calque;
  const pad = 18, couleur = effet === "halo" ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 };
  const etendu = await sharp(calque.input).extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png({ compressionLevel: 0 }).toBuffer();
  const W = info.width + 2 * pad, H = info.height + 2 * pad;
  const forme = await sharp({ create: { width: W, height: H, channels: 4, background: { ...couleur, alpha: effet === "halo" ? 0.8 : 1 } } })
    .composite([{ input: etendu, blend: "dest-in" }]).png({ compressionLevel: 0 }).toBuffer();
  let silhouette = await sharp(forme).blur(effet === "halo" ? 9 : 4).png({ compressionLevel: 0 }).toBuffer();
  let left = calque.left - pad + (effet === "ombre" ? 4 : 0), top = calque.top - pad + (effet === "ombre" ? 6 : 0);
  // Recadrée dans l'affiche (sharp ne pose pas une image qui dépasse).
  const x0 = Math.max(0, -left), y0 = Math.max(0, -top), x1 = Math.min(W, w - left), y1 = Math.min(H, hgt - top);
  if (x1 - x0 < 1 || y1 - y0 < 1) return calque;
  silhouette = await sharp(silhouette).extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }).png({ compressionLevel: 0 }).toBuffer();
  return { ...calque, sous: { input: silhouette, left: left + x0, top: top + y0 } };
}

/**
 * Grain de film : chaque pixel est éclairci ou assombri d'un peu (± 14), selon un tirage toujours le même
 * (même affiche, même image). Ajouté directement aux pixels : rapide et exact.
 */
async function ajouterGrain(base) {
  const { data, info } = await sharp(base).raw().toBuffer({ resolveWithObject: true });
  let x = 12345;
  for (let i = 0; i < info.width * info.height; i++) {
    // Générateur 32 bits exact (Math.imul) : un calcul en nombres flottants perdrait sa précision.
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    const d = Math.round((x / 4294967296 - 0.5) * 28);
    for (let c = 0; c < 3; c++) { const k = i * info.channels + c; data[k] = Math.max(0, Math.min(255, data[k] + d)); }
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } }).png({ compressionLevel: 0 }).toBuffer();
}

/** Retouches de l'image, une étape après l'autre (sharp n'applique qu'un seul « linear » par passage). */
async function retoucher(buf, rt) {
  // Entre deux étapes, l'image passe en PNG (sans perte), pas en JPEG.
  const etape = async (f) => { buf = await f(sharp(buf)).png({ compressionLevel: 0 }).toBuffer(); };
  if (rt.lum !== undefined || rt.satur !== undefined) await etape((x) => x.modulate({ brightness: rt.lum ?? 1, saturation: rt.satur ?? 1 }));
  if (rt.contraste !== undefined) await etape((x) => x.linear(rt.contraste, 128 * (1 - rt.contraste)));
  if (rt.filtre === "nb") await etape((x) => x.grayscale().toColourspace("srgb"));
  if (rt.filtre === "sepia") await etape((x) => x.recomb([[0.393, 0.769, 0.189], [0.349, 0.686, 0.168], [0.272, 0.534, 0.131]]));
  if (rt.filtre === "froid") await etape((x) => x.linear([0.9, 1, 1.12], [0, 4, 12]));
  if (rt.filtre === "chaud") await etape((x) => x.linear([1.1, 1.02, 0.86], [10, 4, 0]));
  return buf;
}

/** Cadre des pixels d'opacité > seuil d'une image RGBA brute ; l'image entière si aucun ne l'est. */
function cadreVisible({ data, info }, seuil = 16) {
  let l = info.width, r = -1, t = info.height, b = -1;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * 4 + 3] > seuil) { if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; }
    }
  }
  return r < 0 ? { left: 0, top: 0, width: info.width, height: info.height } : { left: l, top: t, width: r - l + 1, height: b - t + 1 };
}

/**
 * Mesures d'une affiche selon ses réglages : place du titre (« auto » : au centre en portrait, logo à gauche et
 * ligne à droite en paysage ; ou partout à gauche, ou partout au centre) et police.
 */
function mesures(content) {
  const st = content.styles, m = { ...MESURES[content.shape] }, police = POLICES[st.police] || POLICES.inter;
  m.disposition = !st.place || st.place === "auto" ? (m.cote ? "cote" : "centre") : st.place;
  m.police = police.nom;
  m.texte *= police.echelle;
  m.ombre = OMBRES[st.ombre] || OMBRES.normale;
  // Petite ligne sous la ligne du bas : la ligne (et le logo au-dessus) remontent d'autant.
  m.texte2 = m.texte * (m.ligne || 1) * 0.62 * (Number(st.texte) || 1);
  // Vraie affiche : la barre d'infos est à part, sous l'affiche, plus serrée.
  if (content.vraieAffiche) m.ligneBas = BARRE_BAS;
  if (content.line2) { m.ligneBas2 = m.ligneBas; m.ligneBas += Math.round(m.texte2 * 1.4); }
  if (content.vraieAffiche) {
    const t = m.texte * (Number(st.texte) || 1);
    m.barre = content.line || content.line2 ? Math.round(m.ligneBas + hauteurLigne(content, m) + t * (st.barre === "fine" ? 0.8 : 0.35)) : 0;
  }
  return m;
}
const coinsBas = (st) => !!st.coins && [st.coins.statut, st.coins.qualite].some((c) => c && c[0] === "b");

/** Fond d'une carte « annoncée » (aucune image chez TMDB) : un dégradé sombre, plus clair au centre, sous le titre écrit. */
function fondAnnonce(w, h) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs>`
    + `<radialGradient id="g" cx="50%" cy="38%" r="75%"><stop offset="0" stop-color="#3a3f4f"/><stop offset="0.55" stop-color="#1c1f29"/><stop offset="1" stop-color="#0b0c10"/></radialGradient>`
    + `</defs><rect width="${w}" height="${h}" fill="url(#g)"/></svg>`;
  return sharp(Buffer.from(svg)).png({ compressionLevel: 0 }).toBuffer();
}

/**
 * Paysage fait d'une affiche portrait (aucune image de fond, lib/contenu.js fondAffiche) : l'affiche agrandie,
 * floutée et assombrie en fond, et l'affiche nette sur toute la hauteur, contre le bord droit, détachée par une ombre.
 */
async function fondDeLAffiche(affiche, w, h) {
  const flou = await sharp(affiche).resize(w, h, { fit: "cover", position: "centre" }).blur(w / 32).modulate({ brightness: 0.55, saturation: 1.15 }).toBuffer();
  const pw = Math.round(h * 2 / 3), left = w - pw;
  const nette = await sharp(affiche).resize(pw, h, { fit: "cover" }).toBuffer();
  const ombre = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><filter id="f" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="14"/></filter></defs><rect x="${left - 6}" y="-20" width="${pw + 12}" height="${h + 40}" fill="#000" opacity="0.7" filter="url(#f)"/></svg>`);
  return sharp(flou).composite([{ input: ombre, left: 0, top: 0 }, { input: nette, left, top: 0 }]).toBuffer();
}

// ---------- La vraie affiche et sa barre d'infos ----------

const BARRE_BAS = 14, BARRE_FONDU = 22, OR_SUR_CLAIR = "#8f5600";
/** Un point sur un bord net (lettre, contour) : l'écart de gris avec son voisin de gauche. */
const BORD_NET = 28;
const bordsNets = ({ data, info }, { left, top, width, height }) => {
  let n = 0, total = 0;
  for (let y = Math.max(0, top); y < Math.min(info.height, top + height); y++) for (let x = Math.max(1, left); x < Math.min(info.width, left + width); x++) {
    const i = y * info.width + x;
    total++; if (Math.abs(data[i] - data[i - 1]) > BORD_NET) n++;
  }
  return total ? n / total : 0;
};
const gris = (image) => sharp(image).grayscale().raw().toBuffer({ resolveWithObject: true });

/**
 * L'affiche officielle entière, moins la hauteur de la barre : jamais rien d'écrit sur son titre. On coupe en bas (souvent
 * le générique), ou un peu en haut quand le titre est tout en bas (Les Petits Mouchoirs) : là où la coupe traverse le
 * moins de bords nets, donc pas les lettres. La barre prolonge la couleur du bas ; claire, son texte est foncé.
 */
async function afficheEtBarre(affiche, [w, hgt], m, st) {
  const entiere = await sharp(affiche).resize(w, hgt, { fit: "cover" }).removeAlpha().toColourspace("srgb").png({ compressionLevel: 0 }).toBuffer();
  const B = m.barre;
  if (!B) return entiere;
  const V = hgt - B, g = await gris(entiere);
  // Ce qu'on enlève en haut compte aussi : le titre y est souvent (Rien à déclarer).
  let choix = 0, moins = Infinity, enleve = 0;
  for (let o = 0; o <= B; o += 2) {
    if (o) enleve += 2 * bordsNets(g, { left: 0, top: o - 2, width: w, height: 2 });
    const bas = bordsNets(g, { left: 0, top: o + V - 10, width: w, height: 12 }), haut = o ? bordsNets(g, { left: 0, top: o - 2, width: w, height: 5 }) : 0;
    const cout = bas + haut * 1.2 + enleve * 0.1 + o * 0.0003;
    if (cout < moins) { moins = cout; choix = o; }
  }
  const vue = await sharp(entiere).extract({ left: 0, top: choix, width: w, height: V }).png({ compressionLevel: 0 }).toBuffer();
  const H = B + BARRE_FONDU;
  const bande = await sharp(vue).extract({ left: 0, top: V - 26, width: w, height: 26 }).resize(w, H, { fit: "fill" }).blur(22).png({ compressionLevel: 0 }).toBuffer();
  const c = (await sharp(bande).stats()).channels.map((x) => x.mean), lum = luminance(...c);
  // Une couleur de texte choisie dans la régie est gardée : c'est la barre qui s'adapte à elle.
  const voulu = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(st.texteC || "");
  const foncee = voulu ? luminance(...voulu.slice(1).map((x) => parseInt(x, 16))) < 0.18 : false;
  // Notes en couleur ou en grand, barre teintée : toujours sur du sombre.
  const claire = voulu ? foncee : lum > 0.42 && !st.couleurNote && st.note !== "grand" && !st.teinteBarre;
  if (claire && !voulu) m.encre = ENCRE;
  const [teinte, force] = claire ? ["#fff", voulu ? 0.6 : 0.3] : st.teinteBarre ? [st.teinteBarre, 0.8] : ["#000", 0.5];
  const pente = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${H}"><defs><linearGradient id="p" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="${(BARRE_FONDU / H).toFixed(3)}" stop-color="#fff"/></linearGradient></defs><rect width="${w}" height="${H}" fill="url(#p)"/></svg>`);
  const voile = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${H}"><rect width="${w}" height="${H}" fill="${teinte}" fill-opacity="${force}"/></svg>`);
  const barre = await sharp(await sharp(bande).ensureAlpha().composite([{ input: voile }]).png({ compressionLevel: 0 }).toBuffer())
    .composite([{ input: pente, blend: "dest-in" }]).png({ compressionLevel: 0 }).toBuffer();
  return sharp({ create: { width: w, height: hgt, channels: 3, background: "#000" } })
    .composite([{ input: vue, left: 0, top: 0 }, { input: barre, left: 0, top: hgt - H }]).png({ compressionLevel: 0 }).toBuffer();
}

/**
 * Les badges du haut tomberaient sur le titre de l'affiche (Rien à déclarer) : ils descendent au-dessus de la barre, s'il n'y
 * a pas de texte là non plus. Les coins choisis dans la régie ne bougent pas.
 * En bas, ou sur un haut clair (Le Petit Nicolas) : sur une pastille sombre, sans griser l'affiche. Un style de badge
 * choisi dans la régie est gardé.
 */
async function badgesDeLAffiche(image, content, taille, m) {
  const [w, hgt] = taille;
  let st = content.styles;
  const aGauche = content.statut || content.rank || content.culte || content.saga || content.avance, aDroite = content.quality || content.langue || content.coin;
  if (!aGauche && !aDroite) return st;
  const haute = Math.round(hgt * 0.16);
  // Le texte du côté des badges seulement, l'autre moitié remplie de gris (même échelle pour la détection).
  const moitie = Math.round(w / 2), gauche = placesDesBlocs(st).pStatut.cote === "left";
  const cotes = [...(aGauche ? [gauche ? 0 : moitie] : []), ...(aDroite ? [gauche ? moitie : 0] : [])];
  const ecrit = async (top) => (await Promise.all(cotes.map(async (left) => lignesDeTexte(await sharp(image).extract({ left, top, width: moitie, height: haute })
    .extend({ right: w - moitie, background: "#808080" }).png({ compressionLevel: 0 }).toBuffer())))).reduce((a, b) => a + b, 0);
  if (!st.coins && m.basOk && (await ecrit(0)) > (await ecrit(hgt - m.barre - haute))) {
    st = { ...st, coins: st.inverse ? { statut: "bd", qualite: "bg" } : { statut: "bg", qualite: "bd" } };
  }
  const auto = !st.badges && st.statut === "texte" && st.tendance === "fleche" && st.qualite === "texte";
  const brut = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  if (auto && (coinsBas(st) || calqueHautLisible(brut, { ...content, styles: st }, taille))) {
    st = { ...st, badges: { style: "plein", forme: "arrondi", opacite: "m", couleur: "blanc" }, voile: "0" };
  }
  return st;
}

/** Une photo du film faute d'affiche : carrée en haut (les gens entiers), prolongée par son propre flou sous le titre. */
async function photoEnHaut(photo, [w, hgt]) {
  const masque = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${w}"><defs><linearGradient id="p" x1="0" y1="0" x2="0" y2="1"><stop offset="0.68" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect width="${w}" height="${w}" fill="url(#p)"/></svg>`);
  const nette = await sharp(photo).resize(w, w, { fit: "cover", position: "attention" }).ensureAlpha().composite([{ input: masque, blend: "dest-in" }]).png({ compressionLevel: 0 }).toBuffer();
  const floue = await sharp(photo).resize(w, hgt, { fit: "cover" }).removeAlpha().blur(w / 10).modulate({ brightness: 0.55 }).toBuffer();
  return sharp(floue).composite([{ input: nette, left: 0, top: 0 }]).png({ compressionLevel: 0 }).toBuffer();
}

/**
 * Repère écrit dans chaque affiche (champ « description » de l'EXIF, au tout début du fichier) : où finit la pile de badges de la droite du haut,
 * en part de la hauteur. Nuvio l'ignore ; Kalyo (web/src/ui/badgeCorner.ts) le lit pour poser « Reste 6 min » juste dessous.
 */
export const MARQUE_BADGES = "kalyo-badges=";
/** La zone lue : de 40 % de la largeur au bord droit (la pastille n'est jamais plus large), les 42 % du haut. */
const ZONE_X = 0.4, ZONE_H = 0.42;

/** Lecture pure mémoire du bas de la pile de badges sur un calque RGBA brut (w × hgt × 4). */
function basDesBadgesRaw(data, w, hgt, channels) {
  const x0 = Math.round(w * ZONE_X), zh = Math.round(hgt * ZONE_H);
  const trou = Math.max(2, Math.round(hgt * 0.05));
  let dernier = -1;
  for (let y = 0; y < zh; y++) {
    let plein = 0;
    const row = y * w;
    for (let x = x0; x < w; x++) if (data[(row + x) * channels + 3] >= 128) plein++;
    if (plein >= 2) dernier = y;
    else if (dernier >= 0 && y - dernier > trou) break;
  }
  return dernier < 0 ? 0 : (dernier + 1) / hgt;
}

/**
 * Bas de la pile de badges dans la droite du haut, en part de la hauteur de l'affiche (0 : rien). Lu sur le calque des textes SEUL (transparent) :
 * la photo, claire ou chargée, ne peut pas être prise pour un badge. Un vide de plus de 5 % de la hauteur après des badges : la pile est finie.
 */
export async function basDesBadges(calque, w, hgt) {
  if (!calque) return 0;
  const { data, info } = await sharp(calque).resize(w, hgt).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return basDesBadgesRaw(data, info.width, info.height, info.channels);
}

/** JPEG d'une affiche (400×600 en portrait, 800×450 en paysage). Lève une erreur si l'image de base manque. */
export async function draw(content, fetchImpl = fetch) {
  content = { ...content, styles: { ...STYLES_DEFAUT, ...(content.styles || {}) } };
  let st = content.styles;
  const taille = SIZES[content.shape], m = mesures(content);
  const [w, hgt] = taille;
  const imagesP = imagesPlateforme(content, fetchImpl);
  // Le texte se dessine pendant les téléchargements, sauf avec l'accent « couleur de l'affiche », qui attend l'image,
  // et avec des badges en bas, qui se posent au-dessus du logo (il faut connaître sa place).
  const accentFixe = st.accent !== "affiche" || !!st.accentC, accentHex = st.accentC || ACCENTS[st.accent] || OR;
  // Ni sur une vraie affiche : la couleur du texte et la place des badges dépendent d'elle.
  const enParallele = accentFixe && !coinsBas(st) && !content.vraieAffiche;
  const [fond, logoLu, images, texteFixe] = await Promise.all([
    content.fondUni ? fondAnnonce(w, hgt) : telecharger(urlFond(content), fetchImpl),
    // Pas de repli sans logo : sur l'image sans texte, il porte le titre. Une erreur ici fait répondre
    // une erreur au service, et Nuvio montre l'affiche d'origine.
    calqueLogo(content, taille, m, fetchImpl),
    imagesP,
    enParallele ? imagesP.then((im) => calqueTexte(content, taille, m, accentHex, im)) : null,
  ]);
  const logo = logoLu && content.full && st.fondu ? await eclaircirLogo(logoLu) : logoLu;
  // Badges en bas : juste au-dessus du logo (ou de la ligne du bas sans logo).
  m.basBlocs = Math.round(logo ? hgt - logo.top + m.texte * 0.35 : content.vraieAffiche ? m.barre + m.texte * 0.6 : m.ligneBas + hauteurLigne(content, m) + m.texte * 0.65);
  // Place pour un bloc de trois badges au-dessus du titre ? (sinon les blocs du bas restent en haut)
  m.basOk = hgt - m.basBlocs - m.haut >= 3.6 * m.texte * (Number(st.haut) || 1);
  // Pas encore sorti : l'image en noir et blanc ; les badges, posés ensuite, gardent leurs couleurs.
  let image = content.fondAffiche ? sharp(await fondDeLAffiche(fond, w, hgt)) : content.vraieAffiche ? sharp(await afficheEtBarre(fond, taille, m, st))
    : content.photoHaute ? sharp(await photoEnHaut(fond, taille)) : sharp(fond).resize(w, hgt, { fit: "cover", position: "attention" });
  if (content.vraieAffiche) { st = await badgesDeLAffiche(await image.clone().toBuffer(), content, taille, m); content = { ...content, styles: st }; }
  if (content.gris) image = image.grayscale().toColourspace("srgb");
  const fondu = content.full && st.fondu;
  const besoinHsl = (fondu && fondu.couleur === "affiche") || (st.accent === "affiche" && !st.accentC);
  const besoinFlou = (fondu && fondu.flou) || (content.line && content.full && st.barre === "verre" && !content.vraieAffiche);
  const besoinBase = !!(content.vraieAffiche || content.moitie || st.retouche || besoinHsl || besoinFlou);
  let base = besoinBase ? await image.toBuffer() : null;
  // Le doute (VFQ possible) : une moitié de l'image en noir et blanc ; les badges, posés ensuite, gardent leurs couleurs.
  if (content.moitie) base = await moitieEnGris(base, w, hgt);
  // Retouches choisies (luminosité, contraste, saturation, filtre), puis grain de film.
  if (st.retouche) base = await retoucher(base, st.retouche);
  if (st.retouche && st.retouche.grain) base = await ajouterGrain(base);
  const hsl = besoinHsl ? await hslDuBas(base, taille) : null;
  const texte = enParallele ? texteFixe : await calqueTexte(content, taille, m, accentFixe ? accentHex : hsl ? teinteVive(hsl) : OR, images);
  // Un seul flou de l'image, calculé au premier besoin (fondu flou, barre de verre).
  let floue = null;
  const flouDe = () => (floue = floue || sharp(base).blur(Math.max(1, w / 40)).toBuffer());
  const calques = [];
  if (fondu && fondu.flou) calques.push(await calqueFlou(flouDe, taille, fondu.taille || HAUTEUR_FONDU[fondu.hauteur || "normal"]));
  const degrades = calqueDegrades(content, taille, fondu && fondu.couleur === "affiche" && hsl ? teinteSombre(hsl) : null);
  if (degrades) calques.push({ input: degrades, left: 0, top: 0 });
  if (content.line && content.full && st.barre === "verre" && !content.vraieAffiche) calques.push(...(await calquesBarreVerre(flouDe, content, taille, m)));
  // Un fondu choisi (le réglage par défaut) mais trop léger pour cette image : renforcé sous le titre.
  if (fondu && base) {
    const vue = await sharp(base).composite(calques).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const lisible = await calqueLisible(vue, logo, content, taille, m, hsl);
    if (lisible) calques.push({ input: lisible, left: 0, top: 0 });
    const haut = calqueHautLisible(vue, content, taille);
    if (haut) calques.push({ input: haut, left: 0, top: 0 });
  }
  if (content.vraieAffiche && !st.badges) {
    const haut = calqueHautLisible(await sharp(base).composite(calques).removeAlpha().raw().toBuffer({ resolveWithObject: true }), content, taille);
    if (haut) calques.push({ input: haut, left: 0, top: 0 });
  }
  // Habillage de la saison (film de la rangée « Spécial … ») : sur l'image, sous le logo et les textes.
  const habillage = content.saison ? calqueSaison(content.saison, taille, coinsHautLibres(content, m)) : null;
  if (habillage) calques.push({ input: habillage, left: 0, top: 0 });
  if (logo && logo.sous) calques.push(logo.sous);
  if (logo) calques.push({ input: logo.input, left: logo.left, top: logo.top });
  // Le calque des textes (SVG satori) est rastérisé une seule fois : on y lit la hauteur des badges (Kalyo)
  // puis on pose directement ce tampon RGBA sur l'image, sans second passage librsvg.
  let bas = 0;
  if (texte) {
    const { data, info } = await sharp(texte).resize(w, hgt).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    bas = basDesBadgesRaw(data, info.width, info.height, info.channels);
    calques.push({ input: data, raw: { width: info.width, height: info.height, channels: info.channels }, left: 0, top: 0 });
  }
  // JPEG standard plutôt que mozjpeg : 3 fois moins de calcul pour des fichiers à peine plus lourds.
  const cible = base ? sharp(base) : image;
  return cible.composite(calques).jpeg({ quality: 82 }).withExif({ IFD0: { ImageDescription: `${MARQUE_BADGES}${bas.toFixed(4)}` } }).toBuffer();
}
