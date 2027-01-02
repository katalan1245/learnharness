#!/bin/sh
# Prepare the data volume, then run the server (or the accounts front door).
set -eu

mkdir -p /data/data /data/home /data/users /data/shares
# Hosting platforms often mount a fresh volume owned by root.
if [ "$(id -u)" = "0" ]; then
	for dir in /data /data/data /data/home /data/users /data/shares; do
		if [ "$(stat -c %U "$dir")" != "node" ]; then
			chown -R node:node /data
			break
		fi
	done
fi

# Accounts are on by default (docs/accounts.md); LH_ACCOUNTS=off is the
# single-user server exactly as before.
if [ "${LH_ACCOUNTS:-on}" = "off" ] && [ "$*" = "node frontdoor.mjs" ]; then
	set -- node server.js
fi

# Docker sets HOSTNAME to the container id; the server must listen on all interfaces.
export HOSTNAME=0.0.0.0

# The accounts front door stays root only to start each account's process as
# that account's own system user (src/frontdoor/children.ts); everything else
# runs as "node".
if [ "$(id -u)" = "0" ] && [ "$*" != "node frontdoor.mjs" ]; then
	exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
