/**
 * Les GIF des tuiles de collections : ceux de la télé, ou les légers pour Nuvio sur iPhone et iPad, qui anime toutes les
 * tuiles de l'écran à la fois, garde leurs images ouvertes en mémoire et se ferme (scripts/tuiles_iphone.py).
 * Même adresse pour tous (cataloguefr.pages.dev/img/<branche>/….gif, renvoyée ici par relais/construire.mjs) : les
 * collections déjà importées en profitent, et le compte Nuvio reste le même sur la télé et le téléphone.
 * Ici, seulement un renvoi : le fichier vient de GitHub, comme avant.
 */
const DEPOT = "https://raw.githubusercontent.com/xnzx07/nuvio-assets/";
const LISTE = `${DEPOT}tuiles-iphone/liste.json`;
const RELUE_MS = 30 * 60000, ESSAI_MS = 60000;
export const TUILE = /^\/img\/((?:main|tuiles-vivantes|tuiles-optionnelles)\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.gif)$/;

/**
 * Nuvio sur iPhone télécharge ces GIF par Ktor, qui s'annonce « ktor-client » ; la télé par OkHttp (« okhttp/… »). Sur
 * Android et ordinateur, Ktor passe par OkHttp, qui ne demande que « gzip » et ne dit jamais la langue ; l'iPhone dit
 * toujours sa langue. Dans le doute, le léger : il va partout, le gros ferme l'appli.
 */
export function estIphone(headers = {}) {
  const ua = String(headers["user-agent"] || "");
  if (/CFNetwork|Darwin|iPhone|iPad/i.test(ua)) return true;
  if (!/^ktor/i.test(ua)) return false;
  return !(!headers["accept-language"] && String(headers["accept-encoding"] || "").trim() === "gzip");
}

export function creerTuiles({ fetch: fetchImpl, horloge = Date.now }) {
  let legeres = new Set(), prochaine = 0, enCours = null;
  const compte = { legeres: 0, entieres: 0, sansLegere: 0 };
  async function lire() {
    try {
      const r = await fetchImpl(LISTE, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      legeres = new Set(Object.keys((await r.json()).tuiles || {}));
      prochaine = horloge() + RELUE_MS;
    } catch (e) {
      // GitHub ne répond pas : la liste d'avant reste bonne.
      prochaine = horloge() + ESSAI_MS;
      console.warn(`tuiles iPhone : ${e.message}`);
    }
  }
  return {
    compte,
    /** La réponse à /img/<branche>/<tuile>.gif : un renvoi vers le bon fichier. */
    async repondre(chemin, recherche, headers) {
      const iphone = estIphone(headers);
      if (iphone && horloge() >= prochaine) {
        enCours = enCours || lire().finally(() => { enCours = null; });
        if (!legeres.size) await enCours;   // premier passage : sans la liste, on enverrait le gros
      }
      const legere = iphone && legeres.has(chemin);
      compte[legere ? "legeres" : iphone ? "sansLegere" : "entieres"]++;
      return new Response(null, { status: 302, headers: {
        Location: `${DEPOT}${legere ? "tuiles-iphone/" : ""}${chemin}${recherche}`,
        "Access-Control-Allow-Origin": "*", "Cache-Control": "private, max-age=3600", Vary: "User-Agent, Accept-Language, Accept-Encoding",
      } });
    },
  };
}
