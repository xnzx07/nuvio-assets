/**
 * La tuile d'une liste MDBList rangée dans une collection (worker : route /couverture) : dessinée comme les tuiles
 * Genres de scripts/tuiles.py (saga_frame), mêmes mesures : fond flou du premier titre assombri à gauche, nom en
 * Bebas Neue dans la zone du titre, éventail de 5 affiches à droite avec leur ombre. Image fixe 1280x720 : pas
 * d'animation (un GIF à chaque demande serait trop lourd), et les listes sont propres à chacun, donc dessinées à la
 * demande et non chaque semaine comme les autres tuiles.
 *
 * GET /tuile-liste.jpg?t=<nom>&f=<fond TMDB>&p=<affiche TMDB>,<affiche>… (chemins TMDB « /abc.jpg » seulement).
 */
import sharp from "sharp";
import satori from "satori";
import { FONTS } from "./polices.js";

const W = 1280, H = 720;
// scripts/tuiles.py
const TEXT_X = 0.050, TEXT_W = 0.336, TITLE_MAX = 0.161, TITLE_MIN = 0.075;
const FAN_CX = 0.722, FAN_TOP = 0.133, POSTER_H = 0.570, FAN_STEP = 0.072, FAN_ANGLE = 6, FAN_DROP = 10 / 360;
// Largeur d'une lettre de Bebas Neue en capitales, en part de la taille (un peu large : le titre ne déborde jamais).
const LETTRE = 0.42, ESPACE = 0.2;

export const CHEMIN_TMDB = /^\/[A-Za-z0-9_-]{5,64}\.(?:jpg|png)$/;
const GARDE_MS = 24 * 3600 * 1000, MAX_MEMO = 300;

/** Le nom coupé en 1 à 3 lignes et sa taille, réduite jusqu'à tenir dans la zone du titre (comme title_layer). */
export function lignesDuTitre(titre) {
  const mots = String(titre).toUpperCase().split(/\s+/).filter(Boolean);
  const large = (t, px) => [...t].reduce((s, c) => s + (c === " " ? ESPACE : LETTRE), 0) * px;
  const maxW = TEXT_W * W;
  let px = Math.round(TITLE_MAX * H), lignes;
  for (;;) {
    lignes = [];
    let cur = "";
    for (const mot of mots) {
      const essai = `${cur} ${mot}`.trim();
      if (cur && large(essai, px) > maxW) { lignes.push(cur); cur = mot; } else cur = essai;
    }
    lignes.push(cur);
    if ((lignes.length <= 3 && lignes.every((l) => large(l, px) <= maxW)) || px <= TITLE_MIN * H) break;
    px -= 2;
  }
  return { lignes, px };
}

async function image(fetchImpl, chemin, taille) {
  const r = await fetchImpl(`https://image.tmdb.org/t/p/${taille}${chemin}`, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`TMDB image ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

/** Fond flou, voile noir puis dégradé sombre à gauche, sous le titre (_backdrop). */
async function fondDe(buf) {
  const voile = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <defs><linearGradient id="g" x1="0" x2="1" y1="0" y2="0">
      <stop offset="0" stop-opacity="${235 / 255}"/><stop offset=".42" stop-opacity="${150 / 255}"/><stop offset=".5" stop-opacity="0"/>
    </linearGradient></defs>
    <rect width="100%" height="100%" fill="#000" fill-opacity="${140 / 255}"/><rect width="100%" height="100%" fill="url(#g)"/></svg>`);
  return sharp(await sharp(buf).resize(W, H, { fit: "cover" }).blur(14 * W / 640).toBuffer())
    .composite([{ input: voile }]).png().toBuffer();
}

/** Une affiche aux coins arrondis, penchée de son angle, avec son ombre floue (_poster, _put). */
async function carteDe(buf, place) {
  const ph = Math.round(POSTER_H * H), pw = Math.round(ph * 2 / 3), r = Math.round(8 * W / 640);
  const coins = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${pw}" height="${ph}"><rect width="${pw}" height="${ph}" rx="${r}" ry="${r}"/></svg>`);
  const arrondie = await sharp(buf).resize(pw, ph, { fit: "cover" }).ensureAlpha().composite([{ input: coins, blend: "dest-in" }]).png().toBuffer();
  const vide = { r: 0, g: 0, b: 0, alpha: 0 };
  const carte = await sharp(arrondie).rotate(place * FAN_ANGLE, { background: vide }).png().toBuffer();
  const { width, height } = await sharp(carte).metadata();
  // Ombre : la forme de la carte en noir à 70 %, floutée, décalée vers le bas à droite.
  const marge = Math.round(24 * W / 640);
  const noire = await sharp(carte).extend({ top: marge, bottom: marge, left: marge, right: marge, background: vide })
    .linear([0, 0, 0, 0.7], [0, 0, 0, 0]).png().toBuffer();
  const ombreRgba = await sharp(noire).blur(8 * W / 640).png().toBuffer();
  const x = FAN_CX * W + place * FAN_STEP * W - width / 2, y = FAN_TOP * H + Math.abs(place) * FAN_DROP * H;
  return [
    { input: ombreRgba, left: Math.round(x + 4 * W / 640 - marge), top: Math.round(y + 8 * W / 640 - marge) },
    { input: carte, left: Math.round(x), top: Math.round(y) },
  ];
}

/** Le nom en blanc, centré en hauteur dans la zone du titre, avec son ombre (title_layer, _titled). */
async function titreDe(titre) {
  const { lignes, px } = lignesDuTitre(titre);
  const racine = { type: "div", props: { style: {
    width: W, height: H, display: "flex", flexDirection: "column", justifyContent: "center", paddingLeft: Math.round(TEXT_X * W),
    color: "#fff", fontFamily: "Bebas Neue", fontWeight: 400, fontSize: px, lineHeight: 0.92, textShadow: `0 0 ${Math.round(12 * W / 640)}px rgba(0,0,0,.8)`,
  }, children: lignes.map((l) => ({ type: "div", props: { style: { display: "flex", whiteSpace: "nowrap" }, children: l } })) } };
  return sharp(Buffer.from(await satori(racine, { width: W, height: H, fonts: FONTS }))).png().toBuffer();
}

/** La tuile en JPEG. Une affiche illisible est sautée ; sans fond lisible, l'erreur remonte. */
export async function dessinerTuileListe({ titre, fond, affiches }, fetchImpl = fetch) {
  const [bg, ...lues] = await Promise.all([image(fetchImpl, fond, "w1280"), ...affiches.map((p) => image(fetchImpl, p, "w780").catch(() => null))]);
  const cartes = lues.filter(Boolean).slice(0, 5);
  const k = cartes.length;
  // Places -2 … 2 (moins s'il y a moins d'affiches), de gauche à droite : la carte de droite passe devant.
  const poses = (await Promise.all(cartes.map((buf, i) => carteDe(buf, i - (k - 1) / 2)))).flat();
  return sharp(await fondDe(bg)).composite([...poses, { input: await titreDe(titre) }]).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
}

/** La route, avec ses tuiles gardées un jour en mémoire (par nom, fond et affiches). */
export function makeTuileListe({ fetchImpl = fetch, horloge = Date.now } = {}) {
  const memo = new Map();
  const refus = () => new Response("introuvable", { status: 404, headers: { "Cache-Control": "public, max-age=3600" } });
  return async function GET(url) {
    const q = url.searchParams;
    const titre = (q.get("t") || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40);
    const fond = q.get("f") || "";
    const affiches = (q.get("p") || "").split(",").filter(Boolean);
    if (!titre || !CHEMIN_TMDB.test(fond) || !affiches.length || affiches.length > 5 || !affiches.every((p) => CHEMIN_TMDB.test(p))) return refus();
    const cle = JSON.stringify([titre, fond, affiches]);
    let hit = memo.get(cle);
    if (!hit || hit.fin < horloge()) {
      hit = { fin: horloge() + GARDE_MS, jpg: dessinerTuileListe({ titre, fond, affiches }, fetchImpl) };
      memo.delete(cle); memo.set(cle, hit);
      while (memo.size > MAX_MEMO) memo.delete(memo.keys().next().value);
      hit.jpg.catch(() => memo.delete(cle));
    }
    try {
      return new Response(await hit.jpg, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400" } });
    } catch (e) {
      console.warn(`tuile de liste : ${e && e.message}`);
      return new Response(null, { status: 502, headers: { "Cache-Control": "no-store" } });
    }
  };
}
