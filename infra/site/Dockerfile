# The product website's own image: plain Caddy with the site, the clickable demo and the brand files baked in.
# Built from the repository root:  docker compose -f infra/site/docker-compose.yml build
FROM caddy:2.10
COPY infra/site/Caddyfile /etc/caddy/Caddyfile
# Every page of the site (index, terms, privacy, ...), its styles, script, photos and screenshots
COPY apps/site/*.html apps/site/site.css apps/site/site.js /srv/site/
COPY apps/site/img /srv/site/img
# The clickable demo (/demo/?tour): made-up data only, runs entirely in the visitor's browser
COPY design/prototypes/v2 /srv/demo
COPY design/brand /srv/brand
