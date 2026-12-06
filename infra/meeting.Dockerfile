FROM node:24.13.0-bookworm-slim AS base
RUN corepack enable
WORKDIR /meeting
COPY . .
RUN corepack pnpm install --frozen-lockfile
FROM base AS service
RUN apt-get update && apt-get install -y --no-install-recommends python3-venv ffmpeg && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /opt/processing && /opt/processing/bin/pip install -r services/processing-python/requirements.txt
ENV MEETING_PYTHON=/opt/processing/bin/python
RUN corepack pnpm run build:server
FROM base AS web
ENV MEETING_API_ORIGIN=http://api:4720
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack pnpm --filter @kaikoulian/web build
EXPOSE 4721
CMD ["corepack","pnpm","--filter","@kaikoulian/web","exec","next","start","-H","0.0.0.0","-p","4721"]
