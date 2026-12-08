#!/usr/bin/env bash
# Donne au relais une sortie Cloudflare WARP (gratuite) : AllDebrid (debrid.it) répond 503 aux adresses de serveurs d'hébergement.
# wireproxy ne fait que du proxy local (127.0.0.1:40001) : rien ne change dans le réseau ni dans le pare-feu du serveur. Relançable.
#   sudo bash /opt/affiches/depot/serveur/relais/installer-warp.sh
set -euo pipefail
ICI=/opt/affiches/depot/serveur/relais
ARCH=$(uname -m)
# Versions et empreintes figées : ces programmes viennent d'ailleurs et wgcf est lancé en root.
case "$ARCH" in
  aarch64) A=arm64; WGCF=710ab2d8ac145d81a4cf0c11bdb0e05914f77ae2a45f67b87e718d84b4cb7301; WIREPROXY=370e00bd2167960d1ecd1c3c1439715bbaa94a0a110a2040468670c9af6021b6;;
  x86_64) A=amd64; WGCF=4fb7a136aa470ece11d17949c7db07b040ec9c604742dc8680bcf1889f85d0c8; WIREPROXY=e88c1d090740373fc606c1bafd81d9a5eadc642cce5667616e20e9d7a444f51c;;
  *) echo "architecture $ARCH non prévue"; exit 1;;
esac
mkdir -p /opt/warp
cd /opt/warp
if [ ! -x wgcf ]; then
  curl -sSfL "https://github.com/ViRb3/wgcf/releases/download/v2.3.1/wgcf_2.3.1_linux_$A" -o wgcf.neuf
  echo "$WGCF  wgcf.neuf" | sha256sum -c -
  mv wgcf.neuf wgcf && chmod +x wgcf
fi
if [ ! -x wireproxy ]; then
  curl -sSfL "https://github.com/windtf/wireproxy/releases/download/v1.1.3/wireproxy_linux_$A.tar.gz" -o wireproxy.tar.gz
  echo "$WIREPROXY  wireproxy.tar.gz" | sha256sum -c -
  tar xzf wireproxy.tar.gz wireproxy && rm wireproxy.tar.gz
fi
[ -f wgcf-account.toml ] || ./wgcf register --accept-tos
[ -f wgcf-profile.conf ] || ./wgcf generate
printf 'WGConfig = /opt/warp/wgcf-profile.conf\n\n[http]\nBindAddress = 127.0.0.1:40001\n' > wireproxy.conf
chown -R root:affiches /opt/warp; chmod 750 /opt/warp; chmod 640 wgcf-account.toml wgcf-profile.conf wireproxy.conf
install -m 644 "$ICI/wireproxy.service" /etc/systemd/system/wireproxy.service
systemctl daemon-reload
systemctl enable --now wireproxy.service
sleep 3
if ! grep -q '^RELAIS_PROXY=http' /etc/relais.env; then
  sed -i 's|^RELAIS_PROXY=.*|RELAIS_PROXY=http://127.0.0.1:40001|' /etc/relais.env
  grep -q '^RELAIS_PROXY=' /etc/relais.env || echo 'RELAIS_PROXY=http://127.0.0.1:40001' >> /etc/relais.env
fi
systemctl restart relais.service
echo "== prêt : le relais sort par WARP ($(curl -s -m 15 -x http://127.0.0.1:40001 https://api.ipify.org))"
