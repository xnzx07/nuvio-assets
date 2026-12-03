/**
 * /transfert : le navigateur range réglages, clés des liens fixes et profils par adresse. Sur l'ancienne, la page les
 * met après le « # » (jamais envoyé au serveur) et ouvre la nouvelle, qui le reprend. Elle
 * n'accepte que ce qui vient de l'ancienne : un lien fabriqué ailleurs ne peut rien écrire.
 */
import { SOURCE_HOST, COURTE } from "./hote.js";

export function transferer(ancienne, nouvelle, w) {
  if (w.location.origin === ancienne) {
    const tout = {};
    for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); tout[k] = w.localStorage.getItem(k); }
    w.location.replace(nouvelle + "/transfert#" + encodeURIComponent(JSON.stringify(tout)));
    return;
  }
  if (w.location.origin === nouvelle && w.location.hash.length > 1 && w.document.referrer.indexOf(ancienne + "/") === 0) {
    const tout = JSON.parse(decodeURIComponent(w.location.hash.slice(1)));
    for (const k of Object.keys(tout)) {
      let v = tout[k];
      // Les clés des liens fixes s'ajoutent à celles d'ici ; le reste de l'ancienne adresse remplace (c'est ce qu'on récupère).
      if (k === "liens-fixes") { try { v = JSON.stringify(Object.assign(JSON.parse(w.localStorage.getItem(k) || "{}"), JSON.parse(v))); } catch (e) {} }
      w.localStorage.setItem(k, v);
    }
  }
  w.location.replace(nouvelle + "/configure");
}

export const transfertPage = () => {
  const envers = (h) => JSON.stringify([..."https://" + h].reverse().join("")) + '.split("").reverse().join("")';
  return `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="referrer" content="origin"><title>Tes réglages</title><p>Récupération de tes réglages…</p><script>var __name = function (f) { return f; };
(${transferer.toString()})(${envers(SOURCE_HOST)}, ${envers(COURTE)}, window);</script></html>`;
};
