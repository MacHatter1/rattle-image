# What is checked

A successful proof-enabled Bazel build of `//kernels:image_kernels` checks the library's contracts with AnTT. The native command-line adapter is a separate Rust-dialect Rattle target. The crop loop, header format, output ordering, color decoding, browser and JavaScript paths have no end-to-end functional theorem. These layers have [executable tests](testing.md).

## Recorded checks

On 19 December 2026 the proof-enabled build of both targets succeeded with Bazel 9.3.1 and the pinned Rattle sources on x86-64 Linux. The compiler came from the community release below. The standard library and project proofs were checked locally. The native executable passed all 10 tests in [the native suite](../test/native.test.js).

An additional comparison matched every output byte across 128 seeded and photographic inputs, totaling **1,489,867 pixels**. Seven malformed frames were rejected. In a separate temporary copy we replaced the last component of `duotone` with `255`, leaving the contract unchanged. Rattle rejected the return obligation for that change. This demonstrates that the alpha guarantee catches a real implementation mistake.

| Output | SHA-256 from the recorded build |
| --- | --- |
| Compiler executable | `f33002fbf311d44a0c1d4df229dbcbed5bdb06e401a992fb12f615fdc35747e0` |
| Kernel theorem | `5d6da4e98f114a50bdca05305af4619abdd4fb3216097745d1ec78cf33473ce7` |
| Native image pipe | `5da683258cb368b96c1858a163dcb510f0256e316854c4766a942943eaa9f37d` |

## Reproduce the build

Use an x86-64 Linux environment with AVX2, GCC and Bazel 9.3.1. Budget at least 16 GiB RAM for a prebuilt compiler. The first build checks the logic and standard library and downloads Bazel dependencies. Use an isolated, trusted workspace and private caches.

The target version is [anthropics/rattle at 3237c14](https://github.com/anthropics/rattle/tree/3237c1496bb7566637d2bacf51c67d8c984d4e56). To build the compiler yourself, follow the [upstream bootstrap instructions](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/README.md#building-from-source). Set `RATTLE_HOME` to the checkout containing its `rattle/` directory.

Alternatively, if you trust the unofficial [community toolchain release 0.1.0](https://github.com/rattle-tools/rattle-toolchain/releases/tag/v0.1.0), download and verify that specific archive on Linux.

```sh
archive=rattle-0.1.0-linux-x86_64.tar.gz
tools=$(mktemp -d)
curl -fL "https://github.com/rattle-tools/rattle-toolchain/releases/download/v0.1.0/$archive" -o "$tools/$archive"
(
  cd "$tools" &&
  echo "94dc2f19f27feeee0e90350d67dbfc0f532b18d9d28e5c50a3641145bb983963  $archive" | sha256sum -c - &&
  tar -xzf "$archive" &&
  cd rattle-0.1.0-linux-x86_64 &&
  sha256sum --quiet -c SHA256SUMS
)
export RATTLE_HOME="$tools/rattle-0.1.0-linux-x86_64"
```

Stop if a checksum or extraction fails. Run the following from this repository with the module path set to the pinned toolchain.

```sh
bazel build --override_module="rattle=$RATTLE_HOME/rattle" \
  //kernels:image_kernels //native:image_pipe
npm ci --ignore-scripts
npm run test:native
node bin/rattle-image.js --sample summit result.png --effect duotone --engine compare --json
```

If your Bazel configuration already contains the override, the shorter build command in the README is equivalent. The target declarations use the default proof-enabled rules. Keep proof checking enabled for verification. Development trials and code-only builds cannot establish a successful verdict.

## Exact scope

Each [kernel](../kernels/src/lib.rt) is marked `#[total]` and has an `ensures` clause. The [proof module](../kernels/proofs/Lib.antt) selects the standard default tactic. The target requests no additional axioms.

| Function | Statement |
| --- | --- |
| `invert` | The input and output sum to 255. |
| `threshold` | The output is 0 below the boundary and 255 at or above it. |
| `brighten`, `darken` | Addition or subtraction is exact until the channel saturates at 255 or 0. |
| `adjust` | The result is the saturated lift followed by the saturated reduction. |
| `luma` | The result is the integer quotient of the specified weighted sum with a rounding offset. |
| `poster` | A byte maps to one of four equally spaced values by its top two bits. |
| `solarize` | The input is unchanged below the boundary and complemented otherwise. |
| `mix` | Interpolation with a byte weight uses the exact integer weighted sum and nearest rounding. |
| `project` | A sample index projects by floor division, with zero specified for a zero-sized destination. |
| `duotone` | For every RGBA pixel, palette pair, brightness pair and byte strength, the result equals the [AnTT function](../kernels/specs/Lib.antt), including the original alpha byte. |

The full duotone function is on the actual native pixel path. The six other stylizations and the identity mode combine scalar kernels with control flow in the adapter. A contract for each scalar operation does not establish the correctness of the entire combination. Similarly, the coordinate formula assumes its caller chooses the intended rectangle and index. The header checks and tests cover those caller responsibilities.

## Trust boundary

Rattle and AnTT are research previews. A statement about a Rattle function assumes the compiler frontend, proof checker and other components in the [upstream threat model](https://github.com/anthropics/rattle/blob/3237c1496bb7566637d2bacf51c67d8c984d4e56/rattle/docs/THREAT_MODEL.md). The proof relates to the formal execution model. It cannot prevent physical-resource exhaustion or establish properties absent from a specification. Compare mode checks equality on one decoded input before encoding. It does not supply a proof of general equivalence.
