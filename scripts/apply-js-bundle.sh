#!/bin/bash
# Puts a bundle into a built E2E app; a signed app is re-signed ad hoc. The
# native hermesc and hermes-compiler package could drift, crashing at launch, so
# mismatched bytecode stops here.
#
# Covers (fetch-mock-covers.ts) go into mock-covers/ before signing, or the seal
# breaks.
#
# Usage: scripts/apply-js-bundle.sh <Sift.app> <bundle-dir> [<covers-dir>]
set -euo pipefail

USAGE="usage: scripts/apply-js-bundle.sh <app> <bundle-dir> [<covers-dir>]"
APP="${1:?$USAGE}"
BUNDLE="${2:?$USAGE}"
COVERS="${3:-}"

# Hermes bytecode starts with an 8-byte magic number, then its version.
HBC_MAGIC=c61fbc03c103191f
magic() { od -An -t x1 -N 8 "$1" | tr -d ' \n'; }
version() { od -An -t u4 -j 8 -N 4 "$1" | tr -d ' \n'; }
for f in "$APP/main.jsbundle" "$BUNDLE/main.jsbundle"; do
  if [ ! -f "$f" ] || [ "$(magic "$f")" != "$HBC_MAGIC" ]; then
    echo "::error::$f isn't Hermes bytecode."
    exit 1
  fi
done
built="$(version "$APP/main.jsbundle")"
bundled="$(version "$BUNDLE/main.jsbundle")"
if [ "$built" != "$bundled" ]; then
  echo "::error::The app reads Hermes bytecode version $built, but the bundle is version $bundled: hermes-compiler and the app's Hermes have drifted apart. Rebuild the app (Build iOS simulator app) or match their versions."
  exit 1
fi

cp "$BUNDLE/main.jsbundle" "$APP/main.jsbundle"
rm -rf "$APP/assets"
if [ -d "$BUNDLE/assets" ]; then cp -R "$BUNDLE/assets" "$APP/assets"; fi
if [ -f "$APP/EXUpdates.bundle/app.manifest" ]; then
  cp "$BUNDLE/app.manifest" "$APP/EXUpdates.bundle/app.manifest"
else
  echo "::warning::$APP has no EXUpdates.bundle/app.manifest to replace."
fi

if [ -n "$COVERS" ]; then
  if [ ! -d "$COVERS" ]; then
    echo "::error::The covers folder $COVERS doesn't exist."
    exit 1
  fi
  rm -rf "$APP/mock-covers"
  cp -R "$COVERS" "$APP/mock-covers"
fi

if [ -d "$APP/_CodeSignature" ]; then
  codesign --force --sign - --preserve-metadata=identifier,entitlements,flags "$APP"
fi
echo "Put this commit's JavaScript into $APP (Hermes bytecode version $bundled)."
