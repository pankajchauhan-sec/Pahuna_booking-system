# Pahuna cloud image: the API and the web app (screens) in one container.
#   docker build -f infra/Dockerfile .        (from the monorepo root)
# The API serves the web build from /app/web (WEB_ROOT): /api/... is the API, every other path is the app.
FROM node:22.14-bookworm-slim AS build
WORKDIR /repo
RUN npm i -g pnpm@10.34.9
# The whole workspace (minus .dockerignore), so the lockfile matches; only the API, the web app and their
# workspace dependencies are installed and built.
COPY . .
RUN pnpm install --frozen-lockfile --filter "@pahuna/api..." --filter "@pahuna/web..." \
 && pnpm --filter "@pahuna/api..." --filter "@pahuna/web" run build
# migrations ship inside @pahuna/db (package.json "files"), so the image can migrate itself (and seed the demo)
RUN pnpm --filter @pahuna/api deploy --prod /out --legacy && cp -r apps/web/dist /out/web

FROM node:22.14-bookworm-slim
ENV NODE_ENV=production WEB_ROOT=/app/web PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /out /app
COPY --chmod=755 infra/docker-entrypoint.sh /usr/local/bin/pahuna-entrypoint
USER node
EXPOSE 3000
# With WEB_ROOT set, /health would be answered by the web app (index.html, always 200); the API's own check is /api/health.
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["pahuna-entrypoint"]
CMD ["node", "--enable-source-maps", "dist/main.js"]
