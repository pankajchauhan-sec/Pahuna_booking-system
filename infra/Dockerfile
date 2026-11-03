# Pahuna API image: built from the monorepo root with  docker build -f infra/Dockerfile .
FROM node:22.14-bookworm-slim AS build
WORKDIR /repo
RUN npm i -g pnpm@10.34.9
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json .npmrc ./
COPY packages ./packages
COPY apps/api ./apps/api
RUN pnpm install --frozen-lockfile && pnpm -r build
# migrations ship inside @pahuna/db (package.json "files"), so the image can migrate itself
RUN pnpm --filter @pahuna/api deploy --prod /out --legacy

FROM node:22.14-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/main.js"]
