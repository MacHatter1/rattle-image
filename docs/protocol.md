# RI01 raw image protocol

The `image_pipe` executable consumes one 32-byte header followed by straight RGBA bytes from standard input. Close stdin after the frame. It reads to EOF to reject trailing data and emits only the resulting RGBA bytes to stdout. It exits nonzero on malformed input. Diagnostics go to stderr.

Both input and output use top-to-bottom rows and left-to-right pixels. Each pixel consists of four 8-bit components in red, green, blue, alpha order, including fully transparent pixels. There is no row padding. Decoding, orientation and color conversion happen before framing.

## Header

All offsets are in bytes. Unsigned 16-bit fields use little-endian order.

| Offset | Type | Value |
| --- | --- | --- |
| 0 | 4 bytes | ASCII `RI01` |
| 4, 6 | u16 each | Source width and height |
| 8, 10 | u16 each | Crop left and top |
| 12, 14 | u16 each | Crop width and height |
| 16, 18 | u16 each | Output width and height |
| 20 | u8 | Effect ID, 0 through 7 |
| 21 | u8 | Blend weight, from original at 0 to filtered at 255 |
| 22, 23 | u8 each | Positive and negative brightness amounts. At least one must be zero. |
| 24 | u8 | Threshold or solarize cutoff |
| 25 | u8 | Reserved for future versions. Must be zero. |
| 26–28 | 3 bytes | Shadow RGB |
| 29–31 | 3 bytes | Highlight RGB |

Every source and output dimension is in 1–16,384. Each frame fits within 24,000,000 pixels. The crop is nonempty and fully contained within the source. The runner rejects a missing or invalid header, unknown effect, conflicting brightness amounts, nonzero reserved byte, truncated frame or extra trailing byte.

## Arithmetic

An output coordinate `i` on each axis samples `origin + floor(i × cropSpan / outputSize)`. Add the signed brightness adjustment to each source channel and clamp to 0–255. For adjusted channels `r,g,b`, let `Y = floor((77r + 150g + 29b + 128) / 256)`. This approximates BT.601 luma directly on color bytes. No transfer function or linear-light conversion is applied.

Let `mix(a,b,t) = floor(((255−t)a + tb + 127) / 255)`. The effect produces a target RGB triple from the adjusted channels.

| ID | Name | Target |
| --- | --- | --- |
| 0 | none | Adjusted RGB |
| 1 | duotone | For each channel, `mix(shadow, highlight, Y)` |
| 2 | mono | `Y,Y,Y` |
| 3 | invert | `255−x` per adjusted channel |
| 4 | threshold | All channels 255 when `Y ≥ cutoff`, otherwise all zero |
| 5 | poster | `85 × floor(x / 64)` per adjusted channel |
| 6 | solarize | `255−x` when `x ≥ cutoff`, otherwise `x` |
| 7 | dither | Highlight when `Y ≥ matrix[y mod 4][x mod 4]`, otherwise shadow |

The ordered dither matrix uses output coordinates.

```text
  8 136  40 168
200  72 232 104
 56 184  24 152
248 120 216  88
```

Finally, blend each **original** component with its target using `mix(original,target,weight)`. Copy the sampled alpha unchanged. The browser and Node wrappers convert strength percentages to an integer weight with `round(255 × strength / 100)`, rounding ties up.

## Example

From the repository root, pass a single red pixel through the native negative filter.

```sh
node -e "process.stdout.write(require('./lib/native').encodeFrame({width:1,height:1,data:Buffer.from([255,0,0,128])},{effect:'invert'}))" \
  | bazel-bin/native/image_pipe | od -An -tu1
```

The four output bytes are `0 255 255 128`. The wire format is intended for trusted local experiments only.
