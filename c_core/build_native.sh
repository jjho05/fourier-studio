#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
OUT_DIR="$ROOT_DIR/backend/native"
mkdir -p "$OUT_DIR"

CC="${CC:-clang}"
OS_NAME="$(uname -s)"
if [[ "$OS_NAME" == "Darwin" ]]; then
  EXT="dylib"
else
  EXT="so"
fi

"$CC" -std=c99 -O3 -Wall -Wextra -Werror -fPIC -shared \
  "$SCRIPT_DIR/fourier_core.c" \
  -lm \
  -o "$OUT_DIR/libfourier_core.$EXT"

echo "Built $OUT_DIR/libfourier_core.$EXT"
