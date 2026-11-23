# Caddy with the Cloudflare DNS plugin, needed for the *.cynatech.in wildcard certificate (DNS-01).
# Another DNS provider: swap the plugin (github.com/caddy-dns/<provider>) and the `dns` line in the Caddyfile.
FROM caddy:2.10-builder AS builder
RUN xcaddy build --with github.com/caddy-dns/cloudflare

FROM caddy:2.10
COPY --from=builder /usr/bin/caddy /usr/bin/caddy
# The product website is not in this image: it has its own server and image (infra/site).
