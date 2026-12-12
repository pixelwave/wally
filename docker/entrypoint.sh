#!/bin/sh
set -e
mkdir -p /data/raw /data/thumbs /data/previews /data/assembled /data/uploads /data/prepared /data/firmware
if [ ! -f /data/catalog.sqlite ]; then
  cp /opt/wally/seed/library.json /data/library.json
  cp /opt/wally/seed/pictures/*.jpg /data/raw/
fi
if [ ! -f /data/frame.json ]; then
  cp /opt/wally/seed/frame.json /data/frame.json
fi
if [ ! -s /data/portal.password ]; then
  printf '%s\n' "${WALLY_PORTAL_PASSWORD:-wally}" > /data/portal.password
  chmod 600 /data/portal.password
fi
chown -R wally:wally /data
exec runuser --preserve-environment -u wally -- python -u /opt/wally/server/device-image.py
