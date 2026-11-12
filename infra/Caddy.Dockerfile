# Caddy with the Cloudflare DNS plugin, needed for the *.cynatech.in wildcard certificate (DNS-01).
# Another DNS provider: swap the plugin (github.com/caddy-dns/<provider>) and the `dns` line in the Caddyfile.
# Also carries the product site for pahuna.cynatech.in (built from the repo root, see docker-compose.yml).
FROM caddy:2.10-builder AS builder
RUN xcaddy build --with github.com/caddy-dns/cloudflare

FROM caddy:2.10
COPY --from=builder /usr/bin/caddy /usr/bin/caddy
# Every page of the site (index, terms, privacy, ...), its styles, script and screenshots
COPY apps/site/*.html apps/site/site.css apps/site/site.js /srv/site/
COPY apps/site/img /srv/site/img
COPY design/prototypes/v2 /srv/demo
COPY design/brand /srv/brand
