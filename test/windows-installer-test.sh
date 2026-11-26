#!/usr/bin/env bash
# Runs test/windows-installer-test.ps1 under PowerShell 7 in a throw-away Docker container
# (mcr.microsoft.com/powershell). Windows PowerShell 5.1 is NOT run: there is no Windows here.
#   bash test/windows-installer-test.sh
set -u
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NAME="office-kit-test-ps-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')"
trap 'docker rm -f "$NAME" >/dev/null 2>&1' EXIT
docker image inspect mcr.microsoft.com/powershell:latest >/dev/null 2>&1 || docker pull -q mcr.microsoft.com/powershell:latest >/dev/null || { echo "FAIL could not get the powershell image"; exit 1; }
docker create --name "$NAME" mcr.microsoft.com/powershell:latest pwsh -NoProfile -File /kit/test/windows-installer-test.ps1 /kit/install.ps1 >/dev/null || exit 1
docker cp "$KIT" "$NAME:/kit" || exit 1
RAW="$(mktemp)"; docker start -a "$NAME" >"$RAW" 2>&1; RC=$?; OUT="$(tr -d '\000' <"$RAW")"; rm -f "$RAW"
printf '%s\n' "$OUT"
if [ "$RC" = 0 ] && ! printf '%s\n' "$OUT" | grep -q '^FAIL'; then echo "PASS windows installer tests (pwsh; PowerShell 5.1 not run)"; exit 0; fi
echo "FAIL windows installer tests (exit $RC)"; exit 1
