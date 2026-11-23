#!/bin/sh
# Reads secrets from files (Docker secrets under /run/secrets) so they never sit in .env or `docker inspect`.
#   LICENCE_PRIVATE_KEY_FILE  Ed25519 PEM that signs offline licences (cloud only; never on the demo)
#   ID_KEY_FILE               read by the API itself (guest ID master key)
#   AADHAAR_QR_CERT_FILE      read by the API itself (UIDAI certificate, D-57)
set -eu
# Compose passes optional settings as empty strings when .env leaves them blank; the API treats a set-but-empty
# value as given (an empty SMTP_URL is "not a URL" and stops it), so drop the empty ones.
for v in SMTP_URL SMTP_FROM WHATSAPP_TOKEN WHATSAPP_PHONE_ID WHATSAPP_TEMPLATE WHATSAPP_TEMPLATE_LANG CYNATECH_WHATSAPP AADHAAR_QR_CERT_FILE ID_KEY ID_KEY_FILE \
         LICENCE_PRIVATE_KEY LICENCE_PRIVATE_KEY_FILE FIXED_SITE; do
  eval "val=\${$v-}"
  if [ -z "$val" ]; then unset "$v"; fi
done
if [ -n "${LICENCE_PRIVATE_KEY_FILE:-}" ] && [ -z "${LICENCE_PRIVATE_KEY:-}" ]; then
  if [ ! -r "$LICENCE_PRIVATE_KEY_FILE" ]; then echo "pahuna: cannot read $LICENCE_PRIVATE_KEY_FILE" >&2; exit 1; fi
  LICENCE_PRIVATE_KEY="$(cat "$LICENCE_PRIVATE_KEY_FILE")"
  export LICENCE_PRIVATE_KEY
fi
# A secret file that is set but missing is a deploy mistake: stop loudly instead of running without it.
for f in "${ID_KEY_FILE:-}" "${AADHAAR_QR_CERT_FILE:-}"; do
  if [ -z "$f" ]; then continue; fi
  old_ifs=$IFS; IFS=';'
  for one in $f; do
    if [ ! -r "$one" ]; then echo "pahuna: cannot read $one" >&2; exit 1; fi
  done
  IFS=$old_ifs
done
exec "$@"
