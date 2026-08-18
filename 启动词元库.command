#!/bin/zsh
set -e

script_dir="${0:A:h}"
cd "$script_dir"

node server.mjs &
server_pid=$!

shutdown() {
  kill "$server_pid" 2>/dev/null || true
}

trap shutdown INT TERM EXIT
sleep 1
open "http://127.0.0.1:4173"
wait "$server_pid"
