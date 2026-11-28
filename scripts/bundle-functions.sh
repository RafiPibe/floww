#!/usr/bin/env bash
# Bundle each Edge Function into one file at dist/functions/<name>/index.js for deployment.
set -euo pipefail
cd "$(dirname "$0")/.."
for name in create-room join-room start-game play-move claim-timeout leave-room remove-player rematch; do
  npx -y esbuild "supabase/functions/$name/index.ts" --bundle --format=esm --platform=neutral --target=es2022 \
    --minify --external:'npm:*' --outfile="dist/functions/$name/index.js"
done
