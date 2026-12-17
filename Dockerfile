# One image runs both: the router serves the dashboard.
FROM node:24-slim AS base
RUN npm install --global pnpm@10.33.2
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY dashboard/package.json dashboard/
COPY packages/lrclaude/package.json packages/lrclaude/

FROM base AS build
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM base
ENV NODE_ENV=production HOST=0.0.0.0 PORT=28799 DATA_DIR=/app/data LOG_FORMAT=json
RUN pnpm install --frozen-lockfile --prod --filter physar
COPY drizzle drizzle
COPY --from=build /app/dist dist
COPY --from=build /app/dashboard/dist dashboard/dist
RUN mkdir data && chown node:node data
USER node
EXPOSE 28799
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT, { headers: { accept: 'text/html' } }).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "dist/index.js"]
