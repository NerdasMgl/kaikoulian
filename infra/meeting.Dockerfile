FROM node:24.13.0-bookworm-slim AS base
RUN corepack enable
WORKDIR /meeting
COPY . .
RUN corepack pnpm install --frozen-lockfile
FROM base AS compiled
RUN corepack pnpm run build:server
FROM python:3.12-slim-bookworm AS service
WORKDIR /meeting
COPY --from=base /usr/local/bin/node /usr/local/bin/node
COPY --from=compiled /meeting /meeting
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libgomp1 libstdc++6 && rm -rf /var/lib/apt/lists/*
RUN python -m venv /opt/processing && /opt/processing/bin/pip install --no-cache-dir -r services/processing-python/requirements.txt
ENV MEETING_PYTHON=/opt/processing/bin/python
FROM base AS web
ENV MEETING_API_ORIGIN=http://api:4720
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack pnpm --filter @kaikoulian/web build
EXPOSE 4721
CMD ["corepack","pnpm","--filter","@kaikoulian/web","exec","next","start","-H","0.0.0.0","-p","4721"]
