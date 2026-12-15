#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SSL_DIR="$ROOT/infra/ssl"
mkdir -p "$SSL_DIR"
if [[ ! -s "$SSL_DIR/local-key.pem" || ! -s "$SSL_DIR/local-cert.pem" ]]; then
  command -v openssl >/dev/null
  umask 077
  openssl req -x509 -nodes -newkey rsa:3072 -days 365 \
    -keyout "$SSL_DIR/local-key.pem" -out "$SSL_DIR/local-cert.pem" \
    -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1'
  chmod 600 "$SSL_DIR/local-key.pem"
fi
