// Relais de fichiers de débrideur pour le lecteur de Kalyo dans la page (téléphone, iPad).
// Pourquoi : les serveurs de débrideur envoient le fichier mais pas l'autorisation CORS, donc une page web ne peut pas le
// lire (essai du 2026-12-06 : StreamFusion répond avec CORS, puis redirige vers debrid.it qui n'en met aucun). Le relais
// va chercher le fichier à la place de la page et le renvoie avec l'autorisation.
//
// Discret et fermé :
//  - pour ouvrir un lien : un laissez-passer signé par le service de comptes de Kalyo (RELAIS_SECRET : « fin.compte.signature »,
//    6 h), ou une clé fixe (RELAIS_CLE, pour les essais) ; ensuite un identifiant aléatoire, valable quelques heures ;
//  - un plafond par compte et par jour, et RELAIS_REFUSES pour couper un compte sans toucher aux autres ;
//  - seuls les serveurs de la liste RELAIS_HOTES, jamais une adresse privée (même après une redirection ni par le DNS) ;
//  - un fichier au-delà de RELAIS_MAX_GO est refusé, un plafond par jour (RELAIS_JOUR_GO), un nombre de lectures à la fois ;
//  - le lien n'est jamais dans une adresse (donc jamais dans un journal de Caddy) et rien n'est écrit : ni lien, ni adresse IP.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import { creerSousTitres, titreDe } from './sous-titres.mjs';

const env = process.env;
const PORT = Number(env.RELAIS_PORT ?? 8790);
const CLE = env.RELAIS_CLE ?? '';
const SECRET = env.RELAIS_SECRET ?? '';
const REFUSES = new Set((env.RELAIS_REFUSES ?? '').split(',').map((x) => x.trim()).filter(Boolean));
const MAX_OCTETS = Number(env.RELAIS_MAX_GO ?? 25) * 1024 ** 3;
const JOUR_OCTETS = Number(env.RELAIS_JOUR_GO ?? 200) * 1024 ** 3;
const COMPTE_OCTETS = Number(env.RELAIS_COMPTE_GO ?? 100) * 1024 ** 3;
const FLUX_MAX = Number(env.RELAIS_FLUX ?? 3);
const HOTES = (env.RELAIS_HOTES ?? 'debrid.it,alldebrid.com,alldebrid.fr,real-debrid.com,download.real-debrid.com')
  .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const ORIGINES = (env.RELAIS_ORIGINES ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const EN_LOCAL = env.RELAIS_ESSAI_LOCAL === '1'; // essais seulement : accepte http et localhost
// Sortie par un proxy HTTP local (RELAIS_PROXY=http://127.0.0.1:40001) : AllDebrid (debrid.it) refuse les adresses de serveurs
// d'hébergement (503 « unavailable », essai du 2026-12-07 depuis Oracle), donc les fichiers sortent par Cloudflare WARP (wireproxy).
const PROXY = env.RELAIS_PROXY ? new URL(env.RELAIS_PROXY) : null;
// Le proxy vidéo du compte (MediaFlow, sur ce même serveur) : RELAIS_PROXY_VIDEO est son adresse publique, avec son préfixe
// (https://…/mf). Ses liens de lecture, et eux seuls, sont joints en local : le fichier sort alors par la même adresse (son VPN)
// que sur la télé et le PC, sans passer par WARP. Il demande son propre mot de passe.
const PROXY_VIDEO = env.RELAIS_PROXY_VIDEO ? new URL(env.RELAIS_PROXY_VIDEO.replace(/\/+$/, '')) : null;
const PROXY_VIDEO_LOCAL = env.RELAIS_PROXY_VIDEO_LOCAL ?? 'http://127.0.0.1:8888';
const VIE_SESSION = 6 * 3600e3;
const SAUTS_MAX = 5;

if (CLE.length < 16 && SECRET.length < 16) { console.error('RELAIS_SECRET (ou RELAIS_CLE) manquant ou trop court (16 caractères minimum)'); process.exit(1); }

// ---- adresses permises
const privee = (ip) => {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return privee(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb');
};
const hoteOk = (h) => HOTES.some((s) => h === s || h.endsWith('.' + s)) || (EN_LOCAL && (h === 'localhost' || h === '127.0.0.1'));
/** la résolution DNS elle-même est contrôlée : un nom permis qui pointerait vers une adresse privée est refusé */
const lookupSur = (host, opts, cb) => {
  dns.lookup(host, { ...opts, all: true }, (err, list) => {
    if (err) return cb(err);
    const ok = list.filter((a) => EN_LOCAL || !privee(a.address));
    if (!ok.length) return cb(Object.assign(new Error('adresse refusée'), { code: 'EREFUSE' }));
    if (opts && opts.all) return cb(null, ok);
    cb(null, ok[0].address, ok[0].family);
  });
};

// Connexion à un serveur permis à travers le proxy : le DNS est résolu ICI (donc contrôlé par lookupSur, jamais d'adresse privée),
// puis CONNECT vers l'adresse IP, puis TLS avec le nom du serveur.
class AgentProxy extends https.Agent {
  createConnection(opts, cb) {
    const host = String(opts.servername || opts.host || opts.hostname), port = Number(opts.port) || 443;
    lookupSur(host, {}, (err, ip) => {
      if (err) return cb(err);
      const s = net.connect(Number(PROXY.port), PROXY.hostname);
      s.setTimeout(30000, () => s.destroy(new Error('délai du proxy')));
      s.once('error', cb);
      s.once('connect', () => { const cible = `${net.isIPv6(ip) ? `[${ip}]` : ip}:${port}`; s.write(`CONNECT ${cible} HTTP/1.1\r\nHost: ${cible}\r\n\r\n`); });
      let tete = Buffer.alloc(0);
      const onData = (c) => {
        tete = Buffer.concat([tete, c]);
        const i = tete.indexOf('\r\n\r\n');
        if (i < 0) { if (tete.length > 4096) s.destroy(new Error('proxy illisible')); return; }
        s.off('data', onData); s.off('error', cb); s.setTimeout(0);
        if (!/^HTTP\/1\.[01] 200/.test(tete.toString('latin1', 0, 16))) { s.destroy(); return cb(new Error('proxy refuse')); }
        const t = tls.connect({ socket: s, servername: host });
        t.once('secureConnect', () => cb(null, t));
        t.once('error', cb);
      };
      s.on('data', onData);
    });
  }
}
const agentProxy = PROXY ? new AgentProxy() : undefined;

/** L'adresse locale d'un lien de lecture du proxy vidéo, ou null pour tout autre lien. */
function versProxyVideo(u) {
  if (!PROXY_VIDEO || u.origin !== PROXY_VIDEO.origin) return null;
  const prefixe = PROXY_VIDEO.pathname.replace(/\/$/, '');
  const chemin = u.pathname.slice(prefixe.length); // pathname déjà normalisé : pas de « .. » qui remonte
  if (!u.pathname.startsWith(`${prefixe}/`) || !/^\/proxy\/stream(\/|$)/.test(chemin)) return null;
  return new URL(PROXY_VIDEO_LOCAL + chemin + u.search);
}

// ---- lecture amont, redirections suivies à la main (chaque saut revérifié)
function amont(url, range, signal) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const local = versProxyVideo(u);
    if (!local && (!(u.protocol === 'https:' || (EN_LOCAL && u.protocol === 'http:')) || !hoteOk(u.hostname))) return reject(Object.assign(new Error('hôte refusé'), { code: 'EREFUSE' }));
    const cible = local ?? u;
    const lib = cible.protocol === 'https:' ? https : http;
    const route = local ? {} : { lookup: lookupSur, ...(agentProxy && u.protocol === 'https:' ? { agent: agentProxy } : {}) };
    const req = lib.request(cible, { method: 'GET', ...route, signal, timeout: 30000, headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*', ...(range ? { Range: range } : {}) } }, resolve);
    req.on('timeout', () => req.destroy(new Error('délai')));
    req.on('error', reject);
    req.end();
  });
}
async function ouvrirAmont(depart, range, signal) {
  let url = depart;
  for (let i = 0; i <= SAUTS_MAX; i++) {
    const r = await amont(url, range, signal);
    if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
      r.resume();
      url = new URL(r.headers.location, url).href;
      continue;
    }
    return { r, final: url };
  }
  throw Object.assign(new Error('trop de redirections'), { code: 'EREFUSE' });
}

// ---- qui demande
/** Le compte derrière le X-Cle de la demande, ou null : un laissez-passer valable signé par le service de comptes, ou la clé fixe. */
function qui(req) {
  const k = String(req.headers['x-cle'] ?? '');
  if (CLE.length >= 16 && egal(k, CLE)) return 'cle';
  const m = SECRET.length >= 16 ? /^(\d{10,15})\.([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{20,64})$/.exec(k) : null;
  if (!m || Number(m[1]) < Date.now() || REFUSES.has(m[2])) return null;
  const mac = crypto.createHmac('sha256', SECRET).update(`${m[1]}.${m[2]}`).digest('base64url');
  return egal(m[3], mac) ? m[2] : null;
}

// ---- laissez-passer
const sessions = new Map(); // id → { depart, final, octets, type, fin }
const menage = setInterval(() => { const t = Date.now(); for (const [k, s] of sessions) if (s.fin < t) sessions.delete(k); }, 600e3); menage.unref();
let jour = new Date().toISOString().slice(0, 10), octetsJour = 0, flux = 0;
const parCompte = new Map(); // compte → octets du jour
const verifierJour = () => { const j = new Date().toISOString().slice(0, 10); if (j !== jour) { jour = j; octetsJour = 0; parCompte.clear(); } };
const compter = (compte, n) => { verifierJour(); octetsJour += n; parCompte.set(compte, (parCompte.get(compte) ?? 0) + n); };

// ---- réponses
const cors = (req, res) => {
  const o = req.headers.origin;
  if (o && (ORIGINES.includes(o))) {
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type, X-Cle');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length, Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }
};
const json = (req, res, code, obj) => { cors(req, res); res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const lireCorps = (req) => new Promise((ok, ko) => { let s = ''; req.on('data', (c) => { s += c; if (s.length > 8192) { req.destroy(); ko(new Error('trop long')); } }); req.on('end', () => ok(s)); req.on('error', ko); });
const egal = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const total = (h) => { const m = /\/(\d+)\s*$/.exec(h['content-range'] ?? ''); return m ? Number(m[1]) : Number(h['content-length'] ?? 0); };

// ---- sous-titres fran�ais (sous-titres.mjs) : SubSense, sur ce m�me serveur ; sans RELAIS_SOUS_TITRES, la liste est vide
const sousTitres = creerSousTitres({ base: env.RELAIS_SOUS_TITRES ?? '', cleSubdl: env.RELAIS_SUBDL ?? '' });

async function listerSousTitres(req, res) {
  const compte = qui(req);
  if (!compte) return json(req, res, 401, { erreur: 'laissez-passer refus�' });
  const q = new URL(req.url, 'http://relais').searchParams;
  const titre = titreDe(q.get('type') ?? '', q.get('id') ?? '');
  if (!titre) return json(req, res, 400, { erreur: 'titre illisible' });
  try {
    const liste = await sousTitres.liste(titre, compte);
    return liste ? json(req, res, 200, { liste }) : json(req, res, 429, { erreur: 'plafond du jour atteint' });
  } catch {
    return json(req, res, 502, { erreur: 'injoignable' });
  }
}

async function lireSousTitre(req, res, id) {
  const texte = await sousTitres.fichier(id).catch(() => null);
  if (!texte) return json(req, res, 404, { erreur: 'sous-titre illisible' });
  cors(req, res);
  res.writeHead(200, { 'Content-Type': 'application/x-subrip; charset=utf-8', 'Cache-Control': 'private, max-age=3600' });
  res.end(texte);
}

async function ouvrir(req, res) {
  const compte = qui(req);
  if (!compte) return json(req, res, 401, { erreur: 'laissez-passer refusé' });
  let depart;
  try { depart = JSON.parse(await lireCorps(req)).u; new URL(depart); } catch { return json(req, res, 400, { erreur: 'lien illisible' }); }
  const ac = new AbortController();
  req.on('close', () => ac.abort());
  try {
    const { r, final } = await ouvrirAmont(depart, 'bytes=0-1', ac.signal);
    r.resume();
    if (r.statusCode !== 206 && r.statusCode !== 200) return json(req, res, 502, { erreur: 'fichier introuvable', statut: r.statusCode });
    const octets = total(r.headers);
    if (r.statusCode === 200 && !octets) return json(req, res, 502, { erreur: 'taille inconnue' });
    if (octets > MAX_OCTETS) return json(req, res, 413, { erreur: 'trop gros', octets, max: MAX_OCTETS });
    const id = crypto.randomBytes(16).toString('hex');
    sessions.set(id, { compte, depart, final, octets, type: String(r.headers['content-type'] ?? ''), accepte: r.statusCode === 206, fin: Date.now() + VIE_SESSION });
    return json(req, res, 200, { id, octets, ranges: r.statusCode === 206 });
  } catch (e) {
    return json(req, res, e.code === 'EREFUSE' ? 403 : 502, { erreur: e.code === 'EREFUSE' ? 'serveur non permis' : 'injoignable' });
  }
}

async function lire(req, res, id) {
  const s = sessions.get(id);
  if (!s || s.fin < Date.now()) return json(req, res, 404, { erreur: 'laissez-passer expiré' });
  verifierJour();
  if (octetsJour >= JOUR_OCTETS || (parCompte.get(s.compte) ?? 0) >= COMPTE_OCTETS || REFUSES.has(s.compte)) return json(req, res, 429, { erreur: 'plafond du jour atteint' });
  if (flux >= FLUX_MAX) return json(req, res, 429, { erreur: 'trop de lectures en même temps' });
  const range = req.headers.range;
  const ac = new AbortController();
  res.on('close', () => ac.abort());
  flux++;
  let fini = false; const rendre = () => { if (!fini) { fini = true; flux--; } };
  res.on('close', rendre);
  try {
    let { r } = await ouvrirAmont(s.final, range, ac.signal);
    if (r.statusCode === 403 || r.statusCode === 404 || r.statusCode === 410) { // le lien direct a expiré : on repart du lien de départ, une fois
      r.resume();
      const n = await ouvrirAmont(s.depart, range, ac.signal);
      r = n.r; s.final = n.final;
    }
    const h = { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' };
    if (r.headers['content-length']) h['Content-Length'] = r.headers['content-length'];
    if (r.headers['content-range']) h['Content-Range'] = r.headers['content-range'];
    cors(req, res);
    res.writeHead(r.statusCode, h);
    r.on('data', (c) => compter(s.compte, c.length));
    r.pipe(res);
    r.on('error', () => res.destroy());
    res.on('close', () => r.destroy());
  } catch (e) {
    rendre();
    if (!res.headersSent) json(req, res, e.code === 'EREFUSE' ? 403 : 502, { erreur: 'injoignable' });
    else res.destroy();
  }
}

http.createServer((req, res) => {
  const chemin = (req.url ?? '/').split('?')[0];
  if (req.method === 'OPTIONS') { cors(req, res); res.writeHead(204); return res.end(); }
  if (req.method === 'POST' && chemin === '/ouvrir') return void ouvrir(req, res);
  const m = /^\/f\/([0-9a-f]{32})$/.exec(chemin);
  if (req.method === 'GET' && m) return void lire(req, res, m[1]);
  if (req.method === 'GET' && chemin === '/sous-titres') return void listerSousTitres(req, res);
  const st = /^\/st\/([0-9a-f]{32})\.srt$/.exec(chemin);
  if (req.method === 'GET' && st) return void lireSousTitre(req, res, st[1]);
  if (chemin === '/sante') { res.writeHead(200); return res.end('ok'); }
  res.writeHead(404); res.end();
}).listen(PORT, env.RELAIS_ECOUTE ?? '127.0.0.1', () => console.log(`relais prêt sur ${PORT} (max ${MAX_OCTETS / 1024 ** 3} Go, ${HOTES.length} serveurs permis)`));
