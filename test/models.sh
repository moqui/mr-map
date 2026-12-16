#!/usr/bin/env bash
cd "$(dirname "$0")/.." || exit 1
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
javac -d "$tmp" android/voice/ModelStore.java test/ModelStoreTest.java
java -cp "$tmp" org.moqui.models.ModelStoreTest
