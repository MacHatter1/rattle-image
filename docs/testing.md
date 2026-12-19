# Testing and benchmarking

Use Node 22.12 or later and install the lockfile once with `npm ci --ignore-scripts`. The browser demo itself needs no Node packages.

## Portable checks

```sh
npm test
npm run test:portable
```

The first command checks the JavaScript API and file CLI. It covers each byte and cutoff pair, each signed brightness shift, luma ties, interpolation, alpha, aspect ratios, output limits, the serialized frame header, cancellation, coordinate tracing, EXIF orientation, metadata removal and destination protection. It also checks that the source shown in the studio matches the Rattle and AnTT files.

The second command needs a POSIX shell and a recent Rust compiler. It removes only the dialect declaration, totality attributes and single-line contract clauses in a temporary directory. It compiles the shared subset with overflow checks and runs the binary differential suite. This checks for behavioral drift on machines without Rattle. It supplies no formal verification.

## Browser tests

```sh
npx playwright install chromium firefox webkit
npm run test:browser
IMAGE_BROWSER=firefox npm run test:browser
IMAGE_BROWSER=webkit npm run test:browser
```

Use `npx playwright install --with-deps` when a Linux runner also needs system libraries. An existing Chromium binary can be selected with `CHROMIUM_PATH`. Tests open `index.html` from disk in offline browser contexts. They exercise real PNG export and inspect the decoded pixels, including alpha. They also check the comparison slider, keyboard operation, palette history, image uploads, crop and size, source parity, point sampling, accessibility and narrow viewport layouts.

Automated axe checks run on the three main panels and leave CSS preloading off because a local page cannot fetch its linked stylesheet a second time with XHR. The linked sheet remains active for the scan. Manual keyboard, screen reader and device testing are still useful.

## Rattle and native parity

Follow [verification.md](verification.md) for setup. With the native executable built, run either command.

```sh
npm run test:native
IMAGE_PIPE=/absolute/path/to/image_pipe npm run test:native
```

The suite tests each mode at different strengths, dimensions and crops. It checks all 65,536 grayscale and alpha pairings through an identity duotone and verifies rejection of malformed frames. The compare mode reports the first differing position, channel and byte values and exits before encoding or replacing the output.

## Reproducible timing

```sh
npm run bench
npm run bench -- --pipe ./bazel-bin/native/image_pipe --runs 15
node scripts/bench.js --runs 15 --json > timings.json
```

The benchmark decodes the included Summit photo once, then measures transforms of the same 1,280 × 914 RGBA frame. It rotates the execution order, warms up each operation twice and reports the median of nine measured runs by default. JSON includes the individual samples, system and version information.

Crop, inversion and a positive brightness shift also run through Sharp/libvips. The other operations use this library's integer conventions and have no Sharp baseline in this benchmark. If you supply a trusted binary, the benchmark runs it as a new process for each transform, including frame serialization, startup and pipe I/O. The in-process measurements include creation of the output data. All comparisons occur after the timer stops. A mismatch aborts the benchmark.

These are local workflow timings. They cannot isolate compiler performance. Keep CPU load, runtime versions, power settings and build flags consistent when comparing runs.
