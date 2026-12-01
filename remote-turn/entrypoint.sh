#!/bin/sh
set -eu

TURN_PORT="${TURN_PORT:-3478}"
TURN_REALM="${TURN_REALM:-naveasy.remote}"
TURN_USERNAME="${TURN_USERNAME:-naveasy}"
TURN_CREDENTIAL="${TURN_CREDENTIAL:-change-me-in-railway}"

# Detect container primary non-loopback IPv4 address for local TURN-to-TURN relay
LOCAL_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") {print $(i+1); exit}}')"
if [ -z "$LOCAL_IP" ]; then
  LOCAL_IP="$(hostname -i | awk '{print $1}')"
fi

echo "[NavEasy TURN] Starting coturn on TCP 0.0.0.0:${TURN_PORT} (relay-ip=${LOCAL_IP}, realm=${TURN_REALM})"

exec turnserver \
  --listening-ip=0.0.0.0 \
  --listening-port="${TURN_PORT}" \
  --relay-ip="${LOCAL_IP}" \
  --denied-peer-ip=10.0.0.0-10.255.255.255 \
  --denied-peer-ip=172.16.0.0-172.31.255.255 \
  --denied-peer-ip=192.168.0.0-192.168.255.255 \
  --denied-peer-ip=100.64.0.0-100.127.255.255 \
  --allowed-peer-ip="${LOCAL_IP}" \
  --min-port=49152 \
  --max-port=65535 \
  --fingerprint \
  --lt-cred-mech \
  --user="${TURN_USERNAME}:${TURN_CREDENTIAL}" \
  --realm="${TURN_REALM}" \
  --allow-loopback-peers \
  --no-udp \
  --no-tls \
  --no-dtls \
  --no-cli \
  --no-multicast-peers \
  --stale-nonce=600 \
  --total-quota=100 \
  --bps-capacity=0 \
  --log-file=stdout
