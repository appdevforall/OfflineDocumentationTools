#!/bin/sh
# Starts the phone bridge on Linux or macOS. Ctrl+C stops it.
cd "$(dirname "$0")" || exit 1
# A double-clicked script on macOS does not get Homebrew's folder on PATH.
PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
export PATH
exec node phone_bridge.js
