#!/usr/bin/env fish

set -l repo_dir (realpath (dirname (status filename))/..)
set -l notion_token (security find-generic-password -a "$USER" -s pi-agent-queue-notion -w 2>/dev/null)

if test -z "$notion_token"
    echo "Brak tokenu w Keychain." >&2
    echo "Najpierw uruchom: $repo_dir/scripts/save-notion-token.fish" >&2
    exit 1
end

set -lx AGENT_QUEUE_MODE live
set -lx AGENT_QUEUE_NOTION_DATA_SOURCE_ID c574e43a-cef3-4876-b762-9508112c291f
set -lx AGENT_QUEUE_NOTION_API_KEY "$notion_token"
set -e notion_token

cd "$repo_dir"
exec pi -e "$repo_dir/extensions/agent-queue.ts" $argv
