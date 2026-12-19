#!/bin/sh
# Differential testing only. Erasing contracts and compiling with rustc gives
# an executable oracle for the shared subset, never a Rattle proof.
set -eu
cd "$(dirname "$0")/.."
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT INT TERM
sed -e '/^#\[total\]$/d' -e '/^    ensures { .* }$/d' kernels/src/lib.rt > "$dir/kernels.rs"
sed '/^#!\[dialect(Rust)\]$/d' native/src/main.rt > "$dir/pipe.rs"
rustc --edition=2021 -C overflow-checks=yes -O --crate-name image_kernels --crate-type lib "$dir/kernels.rs" -o "$dir/libimage_kernels.rlib"
rustc --edition=2021 -C overflow-checks=yes -O --extern image_kernels="$dir/libimage_kernels.rlib" "$dir/pipe.rs" -o "$dir/image_pipe"
IMAGE_PIPE="$dir/image_pipe" node --test test/native.test.js
