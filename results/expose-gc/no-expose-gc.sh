#!/bin/bash
# Exec wrapper: starts the runtime without --expose-gc, which makes Node recompile its built-in modules.
args=()
for arg in "$@"; do
  if [ "$arg" != "--expose-gc" ]; then args+=("$arg"); fi
done
exec "${args[@]}"
