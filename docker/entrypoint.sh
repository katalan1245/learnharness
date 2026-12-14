#!/bin/sh
# Prepare the data volume, then run the server as the unprivileged "node" user.
set -eu

mkdir -p /data/data /data/home
# Hosting platforms often mount a fresh volume owned by root.
if [ "$(id -u)" = "0" ]; then
	if [ "$(stat -c %U /data)" != "node" ] || [ "$(stat -c %U /data/data)" != "node" ] || [ "$(stat -c %U /data/home)" != "node" ]; then
		chown -R node:node /data
	fi
fi

# Docker sets HOSTNAME to the container id; the server must listen on all interfaces.
export HOSTNAME=0.0.0.0

if [ "$(id -u)" = "0" ]; then
	exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
