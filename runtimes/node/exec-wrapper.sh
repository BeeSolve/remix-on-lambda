#!/bin/bash
# Exec wrapper of the Node.js runtime (AWS_LAMBDA_EXEC_WRAPPER). The AWS bootstrap starts Node with
# --expose-gc. That V8 flag makes Node reject the code cache of its built-in modules, so undici,
# web streams and zlib are compiled from source on the first request (about 85 ms at 1024 MB). The
# runtime client does not call gc(). Set REMIX_ON_LAMBDA_EXPOSE_GC=true to keep the flag and global.gc.
if [ "${REMIX_ON_LAMBDA_EXPOSE_GC:-}" = "true" ]; then
  exec "$@"
fi
args=()
for arg in "$@"; do
  if [ "$arg" != "--expose-gc" ]; then args+=("$arg"); fi
done
exec "${args[@]}"
