# <img src="docs/icon.svg" width="42" alt=""> Sunbeam · Rattle Image

**Pick a pixel and follow the math.**

Turn a photograph into a two-color print, then inspect the exact calculation behind any pixel. Sunbeam is an offline editor, an image-processing CLI and a set of 11 [Rattle](https://github.com/anthropics/rattle) kernels.

**[Open the photo studio ↗](https://machatter1.github.io/rattle-image/)** &nbsp;·&nbsp; [Try the CLI](#command-line) &nbsp;·&nbsp; [Read the verification notes](docs/verification.md)

[![Comparing two palettes on the same landscape and inspecting a single output pixel](docs/demo.gif)](https://machatter1.github.io/rattle-image/)

## Try it in a minute

Open [index.html](index.html) from a local copy of this repository. The studio includes four photographs, runs entirely on your device and needs no server or package installation.

1. Drag the divider over the mountain. Choose a palette or change either color.
2. Select **Rattle → Pick pixel**, then choose a point on the photo. Inspect its input, adjusted brightness, gradient color and final RGBA value.
3. Open **Crop & size** to change the frame. Select **Apply crop & size**, then **Export PNG**.

Open, drop or paste a PNG, JPEG or WebP. Press **C** to compare and **?** for shortcuts. The browser runs the [JavaScript implementation](lib/index.js). The separate [Rattle library](kernels/src/lib.rt) specifies eleven total functions, including the complete duotone transform for one RGBA pixel.

## Command line

Use Node.js 22.12 or later. The CLI uses [Sharp](https://sharp.pixelplumbing.com/) for image decoding and encoding.

```sh
npm ci --ignore-scripts
node bin/rattle-image.js --sample summit print.png --effect duotone
node bin/rattle-image.js print.png detail.png --crop 100,150,480,360 --size 960x --effect dither
node bin/rattle-image.js --help
```

The four sample names are `summit`, `neon`, `macaw` and `twilight`. You can also use your own paths.

```sh
node bin/rattle-image.js photo.jpg cobalt.png --effect duotone \
  --shadow '#151D80' --highlight '#B7F5F9' --brightness -12 --strength 85
```

| Option | Effect |
| --- | --- |
| `--crop X,Y,W,H` | Select a rectangle from the upper-left origin after EXIF orientation. |
| `--size WxH` | Resize by left-edge nearest sampling. Use `800x` or `x600` to preserve the aspect ratio. |
| `--effect NAME` | Choose `none`, `duotone`, `mono`, `invert`, `threshold`, `poster`, `solarize` or `dither`. Default is `none`. |
| `--brightness N` | Shift RGB before filtering by an integer from −255 to 255. |
| `--strength N` | Blend the original with the adjusted effect at 0–100%. |
| `--cutoff N` | Threshold or solarize boundary, inclusive on the bright side. Default is 128. |
| `--shadow HEX`, `--highlight HEX` | Set the endpoints of a duotone or dither palette. Quote the `#RRGGBB` values in shells. |
| `--engine js\|rattle\|compare` | Run JavaScript, run the built Rattle binary, or require both to agree before writing. |
| `--pipe PATH` | Select a trusted native binary in place of `bazel-bin/native/image_pipe`. |
| `--json`, `--force` | Print a machine-readable summary or allow replacing an existing output file. |

The CLI writes PNG, lossless WebP or JPEG at quality 92 on white. Use PNG for pixel comparisons. The browser and CLI use different decoders, so JPEG, color management and partially transparent pixels may produce different input bytes. The `compare` engine decodes once and gives both implementations the same RGBA frame.

## What Rattle checks

The duotone function maps one pixel through saturating brightness adjustment, integer luma, a two-color gradient and a final blend. The [AnTT specification](kernels/specs/Lib.antt) defines each output channel over natural numbers and requires the original alpha byte. The [native processor](native/src/main.rt) calls that function for every duotone pixel.

```rattle
#[total]
pub fn duotone(
    pixel: (u8, u8, u8, u8),
    low: (u8, u8, u8),
    high: (u8, u8, u8),
    up: u8,
    down: u8,
    strength: u8,
) -> (u8, u8, u8, u8)
    ensures { result ≡ specs.duotone pixel low high up down strength }
```

On **x86-64 Linux with AVX2**, build against the pinned Rattle toolchain following [verification and setup](docs/verification.md). With the Bazel module override configured, run these commands.

```sh
bazel build //kernels:image_kernels //native:image_pipe
npm run test:native
node bin/rattle-image.js --sample summit proof.png --engine compare --effect duotone --json
```

The functional contracts cover the functions listed in [verification notes](docs/verification.md). The rest of the image pipeline, including codecs and browser rendering, relies on testing. Rattle is an unaudited research preview. Use only trusted code, images, binaries and build caches for native experiments. See [upstream security considerations](https://github.com/anthropics/rattle#security-considerations).

A [recorded build](docs/verification.md#recorded-checks) checked the 11 kernel contracts. The compiled Rattle program matched the JavaScript output across 1,489,867 test pixels. A separate copy that discarded transparency failed its return obligation.

## Use the library

```js
const { transform, trace } = require('./lib');
const image = {
  width: 2, height: 1,
  data: Uint8Array.of(255, 0, 0, 255, 0, 255, 0, 128)
};
const settings = { effect: 'duotone', shadow: '#151D80', highlight: '#B7F5F9' };
const output = transform(image, settings);
console.log(output.data);
console.log(trace(image, settings, 1, 0));
```

The data buffer is tightly packed, row-major, straight RGBA. The library leaves the input unchanged. Options accept the same camel-case fields as the CLI, with `crop: { left, top, width, height }` and `size: { width, height }` for geometry. Both dimensions must be positive integers. Input and output are each limited to 24 million pixels and 16,384 pixels per side.

- [JavaScript and TypeScript API](lib/index.d.ts) covers `transform`, `transformAsync` with cancellation, `trace`, `histogram` and `plan`.
- [Native bridge](lib/native.js) exposes `transformNative`, `encodeFrame` and `assertEqual` to Node applications.
- [Frame protocol](docs/protocol.md) describes the raw process interface for other languages.
- [Checks and benchmarks](docs/testing.md) explains how to reproduce the comparisons.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the test commands and how to add a kernel. This project is independent of Anthropic. The code uses the [MIT license](LICENSE). Photo credits and terms are listed in [NOTICE.md](NOTICE.md).

---

[Three-step tour](https://machatter1.github.io/rattle-arcade/guide/#image/1) · [Rattle Field Guide](https://machatter1.github.io/rattle-arcade/guide/) · [Related project · Ouroboros (Rattle Time Machine)](https://github.com/MacHatter1/rattle-time-machine)
