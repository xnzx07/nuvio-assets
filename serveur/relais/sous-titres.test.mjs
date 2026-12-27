//   node --test serveur/relais/sous-titres.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { nettoyer, autreEpisode, creerSousTitres, decoder, enSrt, ligne, repliques, titreDe, vraiForce } from './sous-titres.mjs';

const srt = (n) => Array.from({ length: n }, (_, i) => `${i + 1}\n00:00:${String(i % 60).padStart(2, '0')},000 --> 00:00:${String(i % 60).padStart(2, '0')},900\nRéplique ${i}\n`).join('\n');
const BASE = 'http://127.0.0.1:9';

test('le titre demandé', () => {
  assert.deepEqual(titreDe('series', 'tt0944947:1:2'), { type: 'series', id: 'tt0944947:1:2', saison: 1, episode: 2 });
  assert.deepEqual(titreDe('movie', 'tt1375666'), { type: 'movie', id: 'tt1375666' });
  for (const [t, i] of [['movie', '../etc'], ['movie', 'tt1:1:1'], ['series', 'tt0944947'], ['other', 'tt1375666']]) assert.equal(titreDe(t, i), null);
});

test('un autre épisode est écarté, pas le bon ni un nom muet', () => {
  const t = titreDe('series', 'tt22248376:1:20');
  assert.equal(autreEpisode('Frieren.S01E36.CR.WEB-DL', t), true);
  assert.equal(autreEpisode('Frieren.S01E20.1080p', t), false);
  assert.equal(autreEpisode('Frieren.1x20.FR', t), false);
  assert.equal(autreEpisode('Frieren 1920x1080', t), false);
  assert.equal(autreEpisode('Frieren', t), false);
});

test('ce que dit une ligne', () => {
  const t = titreDe('movie', 'tt0499549');
  const f = (releaseName, source = 'subdl') => ligne({ url: 'https://x', lang: 'fre', releaseName, source }, t);
  assert.equal(f('Avatar sous titres fr forcé').force, true);
  assert.equal(f('Inglourious.Basterds.1080p.MULTi.x264-ForceBleue').force, false);
  assert.equal(f('Film non forcé').force, false);
  assert.equal(f('Inception', 'ai').machine, true);
  assert.equal(ligne({ url: 'https://x', lang: 'eng' }, t), null);
});

test('ASS et WebVTT deviennent du SRT', () => {
  const ass = '[Script Info]\r\nTitle: x\r\n[Events]\r\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\r\nDialogue: 0,0:01:02.50,0:01:04.00,D,,0,0,0,,{\\i1}Bonjour, toi{\\i0}\\Nça va\r\nDialogue: 0,0:01:02.50,0:01:04.00,D,,0,0,0,,{\\p1}m 0 0 l 1 1\r\n';
  assert.equal(enSrt(ass), '1\n00:01:02,500 --> 00:01:04,000\nBonjour, toi\nça va\n');
  assert.equal(enSrt('WEBVTT\n\n1\n01:02.500 --> 01:04.000 line:80%\nSalut'), '1\n00:01:02,500 --> 00:01:04,000\nSalut\n');
  assert.equal(repliques(enSrt(srt(3))), 3);
  assert.equal(enSrt('PG\u0000\u0000'), null);
  assert.equal(enSrt('<html>erreur</html>'), null);
  assert.equal(decoder(Buffer.from([0xe9, 0x74, 0xe9])), 'été');
});

test('un vrai forcé a bien moins de répliques que le complet', () => {
  assert.equal(vraiForce(83, 1467), true);
  assert.equal(vraiForce(1377, 1384), false);
  assert.equal(vraiForce(83, 0), true);
  assert.equal(vraiForce(900, 0), false);
});

test('la liste ne montre aucune adresse, est gardée, comptée par compte, et le fichier sort en SRT', async () => {
  const appels = [];
  const s = creerSousTitres({
    base: BASE, cleSubdl: 'cle-privee', parJour: 1,
    demander: async (u) => {
      appels.push(u);
      if (u.includes('/subtitles/')) return Response.json({ subtitles: [
        { url: `${BASE}/a`, lang: 'fre', releaseName: 'Film.BluRay', source: 'subdl' },
        { url: `${BASE}/b`, lang: 'fre', releaseName: 'Film.Forced', source: 'subdl' },
        { url: `${BASE}/c`, lang: 'fre', releaseName: 'Film.Forced.2', source: 'subdl' },
        { url: 'http://169.254.169.254/x', lang: 'fre', releaseName: 'piège' },
        { url: 'https://dl.opensubtitles.org/vers-le-dedans', lang: 'fre', releaseName: 'Film.Saut', source: 'opensubtitles' },
      ] });
      if (u.endsWith('/vers-le-dedans')) return new Response(null, { status: 302, headers: { Location: 'http://169.254.169.254/' } });
      return new Response(srt(u.endsWith('/b') ? 40 : 1000));
    },
  });
  const t = titreDe('movie', 'tt1375666');
  const [a, b] = await Promise.all([s.liste(t, '1'), s.liste(t, '2')]);
  assert.equal(a, b);
  assert.equal(a.length, 4);
  assert.equal(/http|cle-privee/.test(JSON.stringify(a)), false);
  await s.liste(t, '1');
  assert.equal(appels.length, 1);
  assert.equal(await s.liste(titreDe('movie', 'tt0000001'), '1'), null);
  assert.equal(repliques(await s.fichier(a[0].id)), 1000);
  const avant = appels.length;
  await s.fichier(a[0].id);
  assert.equal(appels.length, avant);
  assert.equal(repliques(await s.fichier(a[1].id)), 40);
  assert.equal(await s.fichier(a[2].id), null);
  assert.equal(await s.fichier(a[3].id), null);
  assert.equal(appels.some((u) => u.includes('169.254')), false);
  assert.equal(await s.fichier('0'.repeat(32)), null);
});

test('sans SubSense installé : aucune liste, aucun appel', async () => {
  const s = creerSousTitres({ base: '', demander: () => assert.fail('appel') });
  assert.deepEqual(await s.liste(titreDe('movie', 'tt1375666'), '1'), []);
});

test('publicités et codes de mise en forme retirés, une adresse dite au milieu du film gardée', () => {
  const bloc = (n, h, t) => `${n}\n00:${h}:00,000 --> 00:${h}:02,000\n${t}\n`;
  const srt = [
    bloc(1, '00', 'Watch Online Movies and Series for FREE\nwww.osdb.link/lm'), bloc(2, '01', '<i>{\\pos(97,275)}Puisse la Toute-Mère</i>'),
    bloc(3, '02', '{\\an8}En haut'), bloc(4, '03', 'Va sur\n\nmonsite.com !'), bloc(5, '04', 'a'), bloc(6, '05', 'b'), bloc(7, '06', 'Sous-titres : www.exemple.fr'),
  ].join('\n');
  const propre = nettoyer(srt);
  assert.equal((propre.match(/-->/g) ?? []).length, 5);
  assert.match(propre, /^1\n00:01:00,000 --> 00:01:02,000\n<i>Puisse la Toute-Mère<\/i>\n/);
  assert.match(propre, /\nEn haut\n/);
  assert.match(propre, /monsite\.com/);
  assert.doesNotMatch(propre, /osdb|exemple|pos\(/);
  assert.equal(nettoyer(bloc(1, '00', 'Fatigué de chercher des sous-titres ?\nRay les génère instantanément:  getray.app')), '');
  assert.equal(nettoyer('1\n00:10:41,254 --> 00:10:43,324  X1:238 X2:496\nOui\n'), '1\n00:10:41,254 --> 00:10:43,324\nOui\n');
  // un fichier fait seulement de publicité n'en est plus un
  assert.equal(nettoyer(bloc(1, '00', 'www.osdb.link')), '');
});
