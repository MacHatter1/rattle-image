'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { effects, transform } = require('../lib');
const { defaultPipe, encodeFrame, transformNative, assertEqual } = require('../lib/native');
const { fixture } = require('./data');
const pipe = process.env.IMAGE_PIPE || defaultPipe;

for (const [index, effect] of effects.entries()) {
  test('pipe equals JavaScript: ' + effect, () => {
    const source = fixture(311, 207, 9481 * (index + 1));
    const examples = [
      { effect },
      {
        effect, brightness: -31, cutoff: 255, shadow: '#F3DB01', highlight: '#1859FE',
        strength: 63, crop: { left: 11, top: 17, width: 287, height: 157 },
        size: { width: 487, height: 93 },
      },
      {
        effect, brightness: 41, cutoff: 0, strength: 87,
        crop: { left: 31, top: 32, width: 248, height: 135 }, size: { height: 229 },
      },
      { effect, strength: 0, brightness: 255, size: { width: 1, height: 1 } },
    ];
    for (const options of examples) {
      const result = transformNative(source, options, pipe);
      assertEqual(result, transform(source, options));
    }
  });
}

test('binary preserves all grayscale and alpha pairings at 100% mix', () => {
  const source = fixture(256, 256);
  for (let i = 0; i < 65536; i++) {
    source.data.set([i >> 8, i >> 8, i >> 8, i & 255], i * 4);
  }
  const options = { effect: 'duotone', shadow: '#000000', highlight: '#ffffff' };
  assertEqual(transformNative(source, options, pipe), source);
});

test('invalid header, invalid dimensions, oversized frame, short body and trailing bytes fail', () => {
  const packet = encodeFrame(fixture(4, 4));
  const corrupt = (pos, value) => {
    const copy = Buffer.from(packet);
    copy[pos] = value;
    return copy;
  };
  const tooLarge = Buffer.from(packet);
  tooLarge.writeUInt16LE(5000, 16);
  tooLarge.writeUInt16LE(5000, 18);
  const invalid = [
    corrupt(0, 0), corrupt(8, 1), corrupt(16, 0), corrupt(20, 8), corrupt(25, 1),
    tooLarge, packet.subarray(0, 10), packet.subarray(0, -1), Buffer.concat([packet, Buffer.of(0)]),
  ];
  for (const input of invalid) {
    const r = spawnSync(pipe, [], { input, timeout: 20000 });
    assert.ifError(r.error);
    assert.equal(r.signal, null);
    assert.notEqual(r.status, 0);
    assert.equal(r.stdout.length, 0);
  }
});
