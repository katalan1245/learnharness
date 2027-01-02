#!/bin/sh
# Prepare the data volume, then run the server (or the accounts front door).
set -eu

mkdir -p /data/data /data/home /data/users /data/shares
# Hosting platforms often mount a fresh volume owned by root.
if [ "$(id -u)" = "0" ]; then
	# The owner's own folders belong to "node" (friends' folders are the front door's job).
	for dir in /data/data /data/home; do
		if [ "$(stat -c %U "$dir")" != "node" ]; then chown -R node:node "$dir"; fi
	done
	# The top of the volume is root's, and the node group may add files there. The sticky bit
	# means only a file's owner may rename or delete it, so the owner's server can't move
	# root's accounts.json, users/ or backup reports (src/frontdoor/children.ts keeps it so).
	if [ "$(stat -c '%U:%G %a' /data)" != "root:node 1775" ]; then
		chown root:node /data
		chmod 1775 /data
	fi
	# Everyone's shared courses; as the front door sets it.
	chmod 1777 /data/shares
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
