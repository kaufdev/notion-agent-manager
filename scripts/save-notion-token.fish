#!/usr/bin/env fish

if not type -q security
    echo "Błąd: program macOS 'security' nie jest dostępny." >&2
    exit 1
end

echo "Wklej token Notion w ukrytym polu i zatwierdź Enterem:"
security add-generic-password -U -a "$USER" -s pi-agent-queue-notion -w
or exit 1

if security find-generic-password -a "$USER" -s pi-agent-queue-notion -w >/dev/null 2>&1
    echo "Token zapisany w macOS Keychain."
else
    echo "Błąd: nie udało się odczytać zapisanego tokenu." >&2
    exit 1
end
