#!/bin/sh
# Rebuild public/wasm/physics.wasm (a prebuilt copy is committed, so this is optional).
set -e
cd "$(dirname "$0")"
mkdir -p ../public/wasm
clang --target=wasm32 -O3 -nostdlib -ffast-math -fno-builtin-memset \
  -Wl,--no-entry -Wl,--export-dynamic -Wl,--strip-all -Wl,-z,stack-size=65536 \
  -o ../public/wasm/physics.wasm physics.c
echo "built public/wasm/physics.wasm ($(wc -c < ../public/wasm/physics.wasm) bytes)"
