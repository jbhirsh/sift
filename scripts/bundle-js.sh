#!/bin/bash
# Bundles the E2E app's JavaScript alone as Xcode would (`expo export:embed`,
# Hermes -O). apply-js-bundle.sh puts it into the cached native app: a minute on
# Linux, not 25 on macOS. Bytecode is checked then.
#
# Writes main.jsbundle, assets/ and app.manifest to <out-dir>.
#
# Usage: scripts/bundle-js.sh <out-dir>
set -euo pipefail

OUT="${1:?usage: scripts/bundle-js.sh <out-dir>}"
rm -rf "$OUT"
mkdir -p "$OUT"
work="$(mktemp -d)"

# The e2e-simulator profile's env, which the bundle inlines
# (scripts/e2e-env.sh); .env's flags Expo loads itself.
source scripts/e2e-env.sh

npx expo export:embed \
  --entry-file index.ts \
  --platform ios \
  --dev false \
  --reset-cache \
  --minify false \
  --bundle-output "$work/main.js" \
  --assets-dest "$OUT"

# The hermesc for this machine, from the hermes-compiler package React
# Native ships it in.
case "$(uname -s)" in
  Darwin) bin=osx-bin ;;
  Linux) bin=linux64-bin ;;
  *) echo "::error::No hermesc for $(uname -s)."; exit 1 ;;
esac
hermesc="$(node -p "require('path').join(require('path').dirname(require.resolve('hermes-compiler/package.json')), 'hermesc', '$bin', 'hermesc')")"
"$hermesc" -emit-binary -max-diagnostic-width=80 -O -out "$OUT/main.jsbundle" "$work/main.js"

# Only app.manifest: the fingerprint beside it is the native build's.
mkdir -p "$work/updates"
node node_modules/expo-updates/utils/build/createUpdatesResources.js ios "$PWD" "$work/updates" all index.ts production >/dev/null
cp "$work/updates/app.manifest" "$OUT/app.manifest"

rm -rf "$work"
echo "Bundled into $OUT: $(du -sh "$OUT/main.jsbundle" | cut -f1) of bytecode"
