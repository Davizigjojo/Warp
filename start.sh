#!/bin/sh
mkdir -p /tmp/warp

H="https://"
G="github"
C=".com"

if [ ! -f /usr/local/bin/wgcf ]; then
  U1="${H}${G}${C}/ViRb3/wgcf/releases/download/v2.2.22/wgcf_2.2.22_linux_amd64"
  curl -fsSL "$U1" -o /usr/local/bin/wgcf
  chmod +x /usr/local/bin/wgcf
fi

if [ ! -f /usr/local/bin/wireproxy ]; then
  U2="${H}${G}${C}/pufferffish/wireproxy/releases/download/v1.0.9/wireproxy_linux_amd64.tar.gz"
  curl -fsSL "$U2" | tar -xz -C /usr/local/bin wireproxy
  chmod +x /usr/local/bin/wireproxy
fi

for WPORT in 40001 40002 40003 40004 40005; do
  DIR="/tmp/warp/p${WPORT}"
  mkdir -p "$DIR"
  cd "$DIR"
  wgcf register --accept-tos >/dev/null 2>&1 || true
  wgcf generate >/dev/null 2>&1 || true
  printf "\n[Socks5]\nBindAddress = 127.0.0.1:${WPORT}\n" >> "$DIR/wgcf-profile.conf"
  wireproxy -c "$DIR/wgcf-profile.conf" >/dev/null 2>&1 &
done

cd /app
export PORT=10000
exec node /app/bridge.js
