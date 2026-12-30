"""Les GIF des tuiles pour Nuvio sur iPhone et iPad : les mêmes, plus légers.

Sur la télé, Nuvio n'anime que la tuile choisie. Sur iPhone, il anime toutes celles de l'écran et garde en mémoire les
images ouvertes de 12 GIF, sans regarder leur poids : 640x360 sur 115 à 235 images, c'est 105 à 215 Mo par tuile, et
l'appli se ferme (signalé le 30 décembre 2026). Il recopie aussi chaque image autant de fois que le plus grand diviseur
commun des délais tient dans le sien : la dernière image des arrivées, tenue 655 s, faisait une liste de 65 657 images.

Ici, chaque GIF est refait en 480x270, 48 images au plus (25 Mo), avec des délais tous multiples du même pas, et une
dernière image d'arrivée tenue une minute. Le serveur des affiches envoie l'un ou l'autre (affiches/lib/tuiles-iphone.js).

Usage : python scripts/tuiles_iphone.py <dossier> [chemin…]   (GIFSKI=chemin de gifski sinon PATH)
  <dossier> : la branche « tuiles-iphone » d'avant (vide la première fois), mise à jour sur place. Une tuile dont le GIF
  de la télé n'a pas changé garde le sien. liste.json dit au serveur lesquelles existent.
Codes : 0 = tout est fait ; 3 = au moins une tuile gardée d'avant ou absente (celle-là reste sur le GIF de la télé).
"""
import hashlib
import io
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.request
from functools import reduce
from pathlib import Path

from PIL import Image, ImageChops, ImageStat

ROOT = Path(__file__).resolve().parent.parent
DEPOT = "https://github.com/xnzx07/nuvio-assets"
RAW = "https://raw.githubusercontent.com/xnzx07/nuvio-assets/"
TAILLE = (480, 270)
IMAGES_MAX = 48                          # 48 x 480 x 270 x 4 octets = 25 Mo une fois ouvert
PAS_MS = (60, 80, 100, 120, 160, 200)    # le plus court qui tient sous IMAGES_MAX
ARRET_MS = 60_000                        # l'iPhone rejoue tous les GIF : l'arrivée revient une fois par minute
VERSION = 1                              # à changer avec les réglages ci-dessus : toutes les tuiles sont refaites
PAREILLES = 1.0                          # écart moyen (sur 255) sous lequel deux images n'en font qu'une


def chemins(collections: list) -> list[str]:
    """« <branche>/<chemin>.gif » de chaque tuile animée du fichier des collections."""
    vus = {}
    for c in collections:
        for f in c.get("folders") or []:
            url = f.get("focusGifUrl") or ""
            if url.startswith(RAW):
                vus[url[len(RAW):].split("?")[0]] = True
    return list(vus)


def une_fois(chemin: str) -> bool:
    """Arrivée des plateformes, studios et chaînes : jouée une fois, puis la tuile reste."""
    return re.search(r"/(studios|plateformes|chaines)/", chemin) is not None


def _pareilles(a: Image.Image, b: Image.Image) -> bool:
    return max(ImageStat.Stat(ImageChops.difference(a, b)).mean) < PAREILLES


def alleger(images: list, once: bool) -> tuple[list[tuple[int, int]], int]:
    """images : [(image, ms)]. Renvoie ([(place de l'image, nombre de pas)], durée du pas en ms)."""
    petites = [im.convert("RGB").resize((160, 90), Image.BOX) for im, _ in images]
    jouees = images[:-1] if once else images
    fins, t = [], 0
    for _, ms in jouees:
        t += ms
        fins.append(t)
    for pas in PAS_MS:
        choix, k = [], 0
        for i in range(max(1, round(t / pas))):
            while k < len(fins) - 1 and fins[k] <= (i + 0.5) * pas:
                k += 1
            if choix and (choix[-1][0] == k or _pareilles(petites[choix[-1][0]], petites[k])):
                choix[-1][1] += 1
            else:
                choix.append([k, 1])
        if once:
            fin = len(images) - 1
            if _pareilles(petites[choix[-1][0]], petites[fin]):
                choix.pop()
            choix.append([fin, ARRET_MS // pas])
        if len(choix) <= IMAGES_MAX:
            break
    else:
        raise ValueError(f"{len(choix)} images même au pas de {pas} ms")
    return [(a, n) for a, n in choix], pas


def _places_des_delais(data: bytes) -> list[int]:
    """Où est écrit le délai de chaque image (bloc par bloc : « 21 F9 04 » peut aussi tomber dans une image)."""
    if data[:4] != b"GIF8":
        raise ValueError("pas un GIF")
    i, places = 13, []
    if data[10] & 0x80:
        i += 3 << ((data[10] & 7) + 1)

    def sauter(i: int) -> int:
        while data[i]:
            i += data[i] + 1
        return i + 1

    while data[i] != 0x3B:
        if data[i] == 0x21:
            if data[i + 1] == 0xF9:
                places.append(i + 4)
            i = sauter(i + 2)
        elif data[i] == 0x2C:
            drapeaux = data[i + 9]
            i += 10 + ((3 << ((drapeaux & 7) + 1)) if drapeaux & 0x80 else 0)
            i = sauter(i + 1)
        else:
            raise ValueError("GIF illisible")
    return places


def delais(data: bytes) -> list[int]:
    """Délai de chaque image, en centièmes de seconde."""
    return [int.from_bytes(data[p:p + 2], "little") for p in _places_des_delais(data)]


def avec_delais(data: bytes, voulus: list[int]) -> bytes:
    places = _places_des_delais(data)
    if len(places) != len(voulus):
        raise ValueError(f"{len(places)} images dans le GIF, {len(voulus)} attendues")
    out = bytearray(data)
    for p, d in zip(places, voulus):
        out[p:p + 2] = d.to_bytes(2, "little")
    return bytes(out)


def liste_iphone(d: list[int]) -> int:
    """Longueur de la liste d'images que Nuvio construit sur iPhone (CollectionCardRemoteImage.ios.kt)."""
    return sum(d) // reduce(math.gcd, d)


def lire(data: bytes) -> list:
    im, images = Image.open(io.BytesIO(data)), []
    for i in range(im.n_frames):
        im.seek(i)
        images.append((im.convert("RGB"), im.info.get("duration") or 100))
    return images


def refaire(data: bytes, once: bool) -> bytes:
    images = lire(data)
    choix, pas = alleger(images, once)
    with tempfile.TemporaryDirectory() as tmp:
        noms = []
        for n, (k, _) in enumerate(choix):
            noms.append(f"{n:03d}.png")
            images[k][0].resize(TAILLE, Image.LANCZOS).save(Path(tmp) / noms[-1], compress_level=1)
        sortie = Path(tmp) / "leger.gif"
        subprocess.run([os.environ.get("GIFSKI", "gifski"), "-q", "--quality", "90", "--fps", "20",
                        *(["--repeat", "-1"] if once else []), "-o", str(sortie.resolve()), *noms], check=True, cwd=tmp)
        # Cadence de gifski remplacée : chaque image tenue un nombre entier de pas.
        return avec_delais(sortie.read_bytes(), [n * pas // 10 for _, n in choix])


def versions() -> dict[str, str]:
    """Le dernier commit de chaque branche : par le nom de la branche, GitHub sert encore 5 minutes le GIF d'avant."""
    out = subprocess.run(["git", "ls-remote", "--heads", DEPOT], check=True, capture_output=True, text=True).stdout
    return {ref.removeprefix("refs/heads/"): sha for sha, ref in (ligne.split() for ligne in out.splitlines())}


def telecharger(chemin: str, commits: dict[str, str]) -> bytes:
    branche, reste = chemin.split("/", 1)
    for essai in range(3):
        try:
            with urllib.request.urlopen(f"{RAW}{commits[branche]}/{reste}", timeout=60) as r:
                return r.read()
        except OSError:
            if essai == 2:
                raise
            time.sleep(5 * (essai + 1))
    raise AssertionError


def build(out: Path, voulus: list[str]) -> int:
    out.mkdir(parents=True, exist_ok=True)
    liste = out / "liste.json"
    avant = json.loads(liste.read_text(encoding="utf-8")).get("tuiles", {}) if liste.exists() else {}
    tuiles, code, commits = {}, 0, versions()
    for chemin in voulus:
        cible = out / chemin
        try:
            data = telecharger(chemin, commits)
            marque = f"{VERSION}-{hashlib.sha256(data).hexdigest()[:16]}"
            if avant.get(chemin) != marque or not cible.exists():
                leger = refaire(data, une_fois(chemin))
                cible.parent.mkdir(parents=True, exist_ok=True)
                cible.write_bytes(leger)
                d = delais(leger)
                print(f"ok {chemin} : {len(d)} images, {len(leger) / 1e6:.1f} Mo au lieu de {len(data) / 1e6:.1f}, "
                      f"liste de {liste_iphone(d)}", flush=True)
            tuiles[chemin] = marque
        except Exception as e:   # réseau, gifski, GIF illisible : seulement cette tuile
            print(f"{chemin} : {type(e).__name__} : {e}", flush=True)
            code = 3
            if chemin in avant and cible.exists():
                tuiles[chemin] = avant[chemin]
    for f in out.rglob("*.gif"):   # tuile retirée des collections
        if f.relative_to(out).as_posix() not in tuiles:
            f.unlink()
    liste.write_text(json.dumps({"tuiles": tuiles}, indent=1), encoding="utf-8", newline="\n")
    return code


def main(argv: list[str]) -> int:
    if not argv:
        print("Usage : python scripts/tuiles_iphone.py <dossier> [chemin…]", file=sys.stderr)
        return 2
    voulus = chemins(json.loads((ROOT / "collections" / "collections.json").read_text(encoding="utf-8")))
    return build(Path(argv[0]), [c for c in voulus if not argv[1:] or c in argv[1:]])


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
