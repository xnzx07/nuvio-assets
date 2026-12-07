#!/usr/bin/env bash
# Donne au relais une sortie Cloudflare WARP (gratuite) : AllDebrid (debrid.it) répond 503 aux adresses de serveurs d'hébergement.
# wireproxy ne fait que du proxy local (127.0.0.1:40001) : rien ne change dans le réseau ni dans le pare-feu du serveur. Relançable.
#   sudo bash /opt/affiches/depot/serveur/relais/installer-warp.sh
set -euo pipefail
ICI=/opt/affiches/depot/serveur/relais
ARCH=$(uname -m); case "$ARCH" in aarch64) A=arm64;; x86_64) A=amd64;; *) echo "architecture $ARCH non prévue"; exit 1;; esac
mkdir -p /opt/warp
cd /opt/warp
if [ ! -x wgcf ]; then
  URL=$(curl -sL https://api.github.com/repos/ViRb3/wgcf/releases/latest | grep -o "https://[^\"]*linux_$A\"" | tr -d '"' | head -1)
  curl -sL "$URL" -o wgcf && chmod +x wgcf
fi
if [ ! -x wireproxy ]; then
  curl -sL "https://github.com/windtf/wireproxy/releases/download/v1.1.3/wireproxy_linux_$A.tar.gz" | tar xz wireproxy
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
