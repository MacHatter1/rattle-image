# Contributing

Keep changes small and include the shortest reproducible image or RGBA fixture. For a filter change, explain the desired behavior at black, white, cutoff ties and partial transparency.

## Adding a kernel

1. Define the mathematical result and write a total function in [kernels/src/lib.rt](kernels/src/lib.rt). Shared definitions belong in [kernels/specs/Lib.antt](kernels/specs/Lib.antt).
2. Build both proof-enabled targets following [verification.md](docs/verification.md). Run the new operation through the native adapter.
3. Update the reference engine and the pixel trace. Preserve existing RI01 numbers and document changes in [protocol.md](docs/protocol.md).
4. Refresh the embedded source with `npm run contracts`. Include direct boundary tests, a browser example and an independent input/output case.
5. Run the [test suites](docs/testing.md). Include command output and identify the actual compiler and platform used.

For contributions that only affect the interface, run the browser tests at desktop and phone widths and make sure the studio still opens without a server. Keep photos local. Include permission and attribution details for new assets.

The native CI job is limited to reviewed code on the default branch because Rattle is a research toolchain. Use fresh caches for trusted native builds. Do not place files, images or tokens from other users in test fixtures.
