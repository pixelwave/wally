FROM node:22-bookworm AS web
WORKDIR /src
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/package.json
COPY packages packages
RUN npm ci
COPY apps/web apps/web
COPY versions/releases.json versions/releases.json
COPY scripts/convert-portal/vendor/palettes.js scripts/convert-portal/vendor/palettes.js
COPY scripts/convert-portal/vendor/presets.js scripts/convert-portal/vendor/presets.js
COPY scripts/convert-portal/vendor/processor.js scripts/convert-portal/vendor/processor.js
COPY scripts/convert-portal/vendor/webgl/pipeline.js scripts/convert-portal/vendor/webgl/pipeline.js
RUN npm run build -w @wally/web

FROM python:3.12-bookworm
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    chromium \
    fonts-dejavu-core \
    gcc \
    libjpeg62-turbo-dev \
    zlib1g-dev \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --create-home --uid 1000 wally
RUN pip install --no-cache-dir pillow
WORKDIR /opt/wally
COPY server /opt/wally/server
COPY apps/web/src/overlay.ts /opt/wally/apps/web/src/overlay.ts
RUN gcc -shared -fPIC -O3 -I/usr/local/include/python3.12 -o /opt/wally/server/_epaper_dither.so /opt/wally/server/epaper_dither.c -lm
COPY --from=web /src/apps/web/dist /opt/wally/web
COPY seed /opt/wally/seed
COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod 755 /entrypoint.sh
ENV PYTHONUNBUFFERED=1 \
    WALLY_DATA=/data \
    WALLY_WEB=/opt/wally/web \
    WALLY_WEEK=/opt/wally/seed/pictures \
    WALLY_DEFAULT=/opt/wally/web/templates/default-template.jpg \
    WALLY_PORTAL=1 \
    WALLY_SCHEDULE=1 \
    WALLY_HOST=0.0.0.0 \
    WALLY_PORT=8080
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["/entrypoint.sh"]
