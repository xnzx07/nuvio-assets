// Essai du relais de bout en bout, sans réseau : un faux serveur de fichiers local, le relais lancé avec RELAIS_ESSAI_LOCAL.
//   node --test serveur/relais/relais.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const CLE = 'cle-de-test-0123456789';
const FICHIER = Buffer.from(Array.from({ length: 3 * 1024 * 1024 }, (_, i) => i % 251));
const ORIGINE = 'http://page.test';
const SECRET = 'secret-du-relais-assez-long';
/** le laissez-passer que fait le service de comptes (server/comptes/src/relais.ts) */
const passe = (compte, fin = Date.now() + 3600e3, secret = SECRET) => `${fin}.${compte}.${createHmac('sha256', secret).update(`${fin}.${compte}`).digest('base64url')}`;

function fauxDebrideur() {
  return new Promise((ok) => {
    const s = http.createServer((req, res) => {
      if (req.url === '/saut') { res.writeHead(302, { Location: '/fichier.mkv' }); return res.end(); }
      if (req.url !== '/fichier.mkv') { res.writeHead(404); return res.end(); }
      const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
      if (!m) { res.writeHead(200, { 'Content-Length': FICHIER.length }); return res.end(FICHIER); }
      const a = Number(m[1] || 0), b = Math.min(Number(m[2] || FICHIER.length - 1), FICHIER.length - 1);
      res.writeHead(206, { 'Content-Range': `bytes ${a}-${b}/${FICHIER.length}`, 'Content-Length': b - a + 1 });
      res.end(FICHIER.subarray(a, b + 1));
    }).listen(0, '127.0.0.1', () => ok(s));
  });
}
function lancerRelais(port, extra = {}) {
  const p = spawn(process.execPath, [fileURLToPath(new URL('./relais.mjs', import.meta.url))], {
    env: { ...process.env, RELAIS_CLE: CLE, RELAIS_SECRET: SECRET, RELAIS_PORT: String(port), RELAIS_ORIGINES: ORIGINE, RELAIS_ESSAI_LOCAL: '1', RELAIS_HOTES: 'localhost,127.0.0.1', ...extra },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return new Promise((ok) => p.stdout.once('data', () => ok(p)));
}
const ouvrir = (port, lien, cle = CLE) => fetch(`http://127.0.0.1:${port}/ouvrir`, { method: 'POST', headers: { 'X-Cle': cle, Origin: ORIGINE }, body: JSON.stringify({ u: lien }) });

test('le relais', async (t) => {
  const amont = await fauxDebrideur();
  const lien = `http://127.0.0.1:${amont.address().port}/fichier.mkv`;
  const relais = await lancerRelais(18791);
  t.after(() => { relais.kill(); amont.close(); });

  await t.test('refuse sans la bonne clé', async () => {
    assert.equal((await ouvrir(18791, lien, 'mauvaise')).status, 401);
    assert.equal((await ouvrir(18791, lien, '')).status, 401);
  });
  await t.test('refuse un serveur hors liste', async () => {
    const r = await ouvrir(18791, 'https://example.com/film.mkv');
    assert.equal(r.status, 403);
  });
  await t.test('lit un morceau, suit une redirection, répond avec CORS', async () => {
    const r = await ouvrir(18791, lien.replace('/fichier.mkv', '/saut'));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('access-control-allow-origin'), ORIGINE);
    const { id, octets } = await r.json();
    assert.equal(octets, FICHIER.length);
    const f = await fetch(`http://127.0.0.1:18791/f/${id}`, { headers: { Range: 'bytes=1000-1999', Origin: ORIGINE } });
    assert.equal(f.status, 206);
    assert.equal(f.headers.get('content-range'), `bytes 1000-1999/${FICHIER.length}`);
    assert.equal(f.headers.get('access-control-allow-origin'), ORIGINE);
    assert.deepEqual(Buffer.from(await f.arrayBuffer()), FICHIER.subarray(1000, 2000));
    const fin = await fetch(`http://127.0.0.1:18791/f/${id}`, { headers: { Range: `bytes=${FICHIER.length - 10}-` } });
    assert.deepEqual(Buffer.from(await fin.arrayBuffer()), FICHIER.subarray(FICHIER.length - 10));
  });
  await t.test('pas de CORS pour un site non autorisé', async () => {
    const { id } = await (await ouvrir(18791, lien)).json();
    const f = await fetch(`http://127.0.0.1:18791/f/${id}`, { headers: { Range: 'bytes=0-9', Origin: 'http://autre.test' } });
    assert.equal(f.headers.get('access-control-allow-origin'), null);
    await f.arrayBuffer();
  });
  await t.test('un laissez-passer inconnu est refusé', async () => {
    assert.equal((await fetch('http://127.0.0.1:18791/f/' + '0'.repeat(32))).status, 404);
  });
  await t.test('un lien du proxy vidéo du serveur est lu en local, le reste du proxy reste fermé', async () => {
    const vus = [];
    const proxy = await new Promise((ok) => {
      const s = http.createServer((req, res) => {
        vus.push(req.url);
        res.writeHead(206, { 'Content-Range': `bytes 0-1/${FICHIER.length}`, 'Content-Length': 2 });
        res.end(FICHIER.subarray(0, 2));
      }).listen(0, '127.0.0.1', () => ok(s));
    });
    const r = await lancerRelais(18796, { RELAIS_PROXY_VIDEO: 'https://proxy.test/mf', RELAIS_PROXY_VIDEO_LOCAL: `http://127.0.0.1:${proxy.address().port}` });
    try {
      const q = '?d=https%3A%2F%2Faddon.test%2Ffilm&api_password=x';
      const a = await ouvrir(18796, `https://proxy.test/mf/proxy/stream/Film.mkv${q}`);
      assert.equal(a.status, 200);
      assert.equal((await a.json()).octets, FICHIER.length);
      assert.deepEqual(vus, [`/proxy/stream/Film.mkv${q}`]);
      assert.equal((await ouvrir(18796, 'https://proxy.test/mf/proxy/ip')).status, 403);
      assert.equal((await ouvrir(18796, 'https://proxy.test/mf/proxy/stream/%2e%2e/ip')).status, 403);
      assert.equal((await ouvrir(18796, `https://autre.test/mf/proxy/stream/x${q}`)).status, 403);
      assert.equal(vus.length, 1);
    } finally { r.kill(); proxy.close(); }
  });
  await t.test('refuse un fichier au-delà du plafond', async () => {
    const petit = await lancerRelais(18792, { RELAIS_MAX_GO: '0.001' }); // ~1 Mo pour 3 Mo
    try {
      const r = await ouvrir(18792, lien);
      assert.equal(r.status, 413);
      assert.equal((await r.json()).erreur, 'trop gros');
    } finally { petit.kill(); }
  });
  await t.test('le plafond du jour coupe la lecture', async () => {
    const court = await lancerRelais(18793, { RELAIS_JOUR_GO: '0.0000001' }); // ~100 octets
    try {
      const { id } = await (await ouvrir(18793, lien)).json();
      const a = await fetch(`http://127.0.0.1:18793/f/${id}`, { headers: { Range: 'bytes=0-1999' } });
      await a.arrayBuffer();
      assert.equal((await fetch(`http://127.0.0.1:18793/f/${id}`, { headers: { Range: 'bytes=0-9' } })).status, 429);
    } finally { court.kill(); }
  });
  await t.test('accepte un laissez-passer signé, refuse un faux, un périmé, un autre secret, un compte coupé', async () => {
    assert.equal((await ouvrir(18791, lien, passe('7'))).status, 200);
    assert.equal((await ouvrir(18791, lien, passe('7', Date.now() - 1000))).status, 401);
    assert.equal((await ouvrir(18791, lien, passe('7', undefined, 'un-autre-secret-assez-long'))).status, 401);
    assert.equal((await ouvrir(18791, lien, passe('7').replace('.7.', '.8.'))).status, 401);
    const coupe = await lancerRelais(18794, { RELAIS_REFUSES: '9,12' });
    try {
      assert.equal((await ouvrir(18794, lien, passe('9'))).status, 401);
      assert.equal((await ouvrir(18794, lien, passe('10'))).status, 200);
    } finally { coupe.kill(); }
  });
  await t.test('un compte a son plafond, les autres gardent le leur', async () => {
    const r = await lancerRelais(18795, { RELAIS_COMPTE_GO: '0.0000001' });
    try {
      const a = await (await ouvrir(18795, lien, passe('1'))).json();
      await (await fetch(`http://127.0.0.1:18795/f/${a.id}`, { headers: { Range: 'bytes=0-1999' } })).arrayBuffer();
      assert.equal((await fetch(`http://127.0.0.1:18795/f/${a.id}`, { headers: { Range: 'bytes=0-9' } })).status, 429);
      const b = await (await ouvrir(18795, lien, passe('2'))).json();
      assert.equal((await fetch(`http://127.0.0.1:18795/f/${b.id}`, { headers: { Range: 'bytes=0-9' } })).status, 206);
    } finally { r.kill(); }
  });
});
