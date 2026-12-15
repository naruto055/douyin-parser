FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PUPPETEER_SKIP_DOWNLOAD=true

RUN apt-get update \
    && apt-get install -y --no-install-recommends chromium fonts-wqy-microhei \
    && rm -rf /var/lib/apt/lists/*

RUN npm install --global pnpm@10.32.1 \
    --fetch-retries=5 \
    --fetch-retry-mintimeout=20000 \
    --fetch-retry-maxtimeout=120000

WORKDIR /app/backend

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# 构建重试时复用已经下载的依赖
RUN --mount=type=cache,id=douyin-parser-pnpm,target=/var/cache/pnpm \
    pnpm install --prod --frozen-lockfile --store-dir /var/cache/pnpm \
    --network-concurrency=8 --fetch-retries=5

COPY . .
RUN mkdir -p temp /data/douyin-browser \
    && chown -R node:node /app/backend /data/douyin-browser

USER node

EXPOSE 13000

CMD ["pnpm", "start"]
