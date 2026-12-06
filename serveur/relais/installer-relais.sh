#!/usr/bin/env bash
# Met en service le relais de fichiers sur le serveur déjà installé par installer.sh. Relançable sans risque.
#   sudo bash /opt/affiches/depot/serveur/relais/installer-relais.sh
# Il crée /etc/relais.env (avec un secret tiré au hasard) s'il n'existe pas, installe le service, ajoute la route
# /relais/ à Caddy (sauvegarde, vérification, retour en arrière si Caddy refuse), puis démarre le tout.
set -euo pipefail
ICI=/opt/affiches/depot/serveur/relais
[ -f "$ICI/relais.mjs" ] || { echo "relais.mjs introuvable : le dépôt du serveur est-il à jour (affiches-mettre-a-jour) ?"; exit 1; }

echo "== réglages"
if [ ! -f /etc/relais.env ]; then
  install -m 640 -o root -g affiches "$ICI/relais.env.exemple" /etc/relais.env
  SECRET=$(head -c 36 /dev/urandom | base64 | tr -d '/+=' | head -c 48)
  sed -i "s|^RELAIS_SECRET=.*|RELAIS_SECRET=$SECRET|" /etc/relais.env
  echo "   /etc/relais.env créé : à compléter (RELAIS_ORIGINES, et RELAIS_HOTES si besoin), puis relancer : systemctl restart relais"
fi

echo "== service"
install -m 644 "$ICI/relais.service" /etc/systemd/system/relais.service
systemctl daemon-reload
systemctl enable --now relais.service
systemctl restart relais.service

echo "== route /relais/ dans Caddy"
printf 'handle_path /relais/* {\n\treverse_proxy 127.0.0.1:8790 {\n\t\tflush_interval -1\n\t}\n}\n' > /etc/caddy/relais.caddy
if ! grep -q 'import relais.caddy' /etc/caddy/Caddyfile; then
  cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.avant-relais
  sed -i '0,/encode gzip/s//encode gzip\n\timport relais.caddy/' /etc/caddy/Caddyfile
fi
if caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1; then
  systemctl reload caddy
else
  echo "   Caddy refuse la configuration : retour à l'ancienne"
  [ -f /etc/caddy/Caddyfile.avant-relais ] && cp /etc/caddy/Caddyfile.avant-relais /etc/caddy/Caddyfile
  systemctl reload caddy || true
  exit 1
fi

HOTE=$(grep -m1 -oE '[0-9-]+\.sslip\.io' /etc/caddy/Caddyfile || true)
echo "== prêt : https://$HOTE/relais/sante doit répondre « ok »"
echo "   Le secret du relais est dans /etc/relais.env (sudo grep RELAIS_SECRET /etc/relais.env) : à donner au service de comptes de Kalyo"
echo "   (wrangler secret put RELAIS_SECRET, et RELAIS_URL = https://$HOTE/relais), jamais dans le dépôt."
