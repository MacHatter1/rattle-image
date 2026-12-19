'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { effects, plan, transform, transformAsync, histogram } = require('..');
const { assertEqual, encodeFrame } = require('../lib/native');
const { fixture } = require('./data');

const ramp = fixture(256, 1);
for (let i = 0; i < 256; i++) ramp.data.set([i, i, i, 255 - i], 4 * i);

test('identity makes a fresh copy, and every effect preserves alpha and source', () => {
  const src = fixture(31, 27);
  const pristine = src.data.slice();
  assert.notEqual(src.data.buffer, transform(src).data.buffer);
  assert.deepEqual(Buffer.from(transform(src).data), Buffer.from(pristine));
  for (const effect of effects) {
    const out = transform(src, { effect, brightness: -90, strength: 43 });
    for (let i = 3; i < pristine.length; i += 4) assert.equal(out.data[i], pristine[i]);
    const zero = transform(src, { effect, strength: 0 });
    assertEqual(zero, src);
  }
  assert.deepEqual(pristine, src.data);
});

test('exhaustively check byte/cutoff, byte/brightness and four-level boundaries', () => {
  for (let n = 0; n < 256; n++) {
    const high = transform(ramp, { brightness: n }).data;
    const low = transform(ramp, { brightness: -n }).data;
    const solar = transform(ramp, { effect: 'solarize', cutoff: n }).data;
    const threshold = transform(ramp, { effect: 'threshold', cutoff: n }).data;
    for (let x = 0; x < 256; x++) {
      assert.equal(high[x * 4], Math.min(x + n, 255));
      assert.equal(low[x * 4], Math.max(x - n, 0));
      assert.equal(solar[x * 4], x >= n ? 255 - x : x);
      assert.equal(threshold[x * 4], x >= n ? 255 : 0);
    }
  }
  const poster = transform(ramp, { effect: 'poster' }).data;
  const negative = transform(ramp, { effect: 'invert' }).data;
  for (let x = 0; x < 256; x++) {
    assert.equal(poster[x * 4], x < 64 ? 0 : x < 128 ? 85 : x < 192 ? 170 : 255);
    assert.equal(negative[x * 4], 255 - x);
  }
});

test('all luma values interpolate endpoint colors with nearest rounding', () => {
  const duo = transform(ramp, { effect: 'duotone', shadow: '#ff16a0', highlight: '#0088a0' });
  for (let y = 0; y < 256; y++) {
    const pixel = [255 - y, Math.round(22 + 114 * y / 255), 160, 255 - y];
    assert.deepEqual([...duo.data.slice(4 * y, 4 * y + 4)], pixel);
  }
  for (let strength = 0; strength <= 100; strength++) {
    const out = transform(ramp, { effect: 'invert', strength });
    const t = Math.round(255 * strength / 100) / 255;
    for (let x = 0; x <= 255; x++) {
      assert.equal(out.data[4 * x], Math.round((1 - t) * x + t * (255 - x)));
    }
  }
});

test('fixed-point luma matches an independent weighted calculation, including ties', () => {
  const src = fixture(513, 151);
  src.data.set([128, 0, 0, 255]); // exact 38.5
  const result = transform(src, { effect: 'mono' });
  const expectedBins = new Uint32Array(256);
  for (let i = 0; i < src.data.length; i += 4) {
    const y = Math.round((src.data[i] * 77 + src.data[i + 1] * 150 + src.data[i + 2] * 29) / 256);
    expectedBins[y]++;
    for (let c = 0; c < 3; c++) assert.equal(result.data[i + c], y);
  }
  assert.deepEqual(histogram(src), expectedBins);
  assert.equal(expectedBins.reduce((a, b) => a + b, 0), src.width * src.height);
});

test('ordered dither produces exactly the expected count of highlights per 4×4 tile', () => {
  const src = fixture(4, 4);
  for (let gray = 0; gray <= 255; gray++) {
    src.data.fill(gray);
    const out = transform(src, { effect: 'dither', shadow: '#000000', highlight: '#FFFFFF' });
    const red = [...out.data].filter((_, i) => i % 4 === 0);
    assert.equal(red.filter(value => value === 255).length, Math.floor((gray + 8) / 16));
    assert(red.every(value => value === 0 || value === 255));
  }
});

test('crop precedes left-edge nearest sampling and keeps non-square aspect when requested', () => {
  const src = fixture(43, 29);
  const crop = { left: 3, top: 8, width: 37, height: 19 };
  for (const [width, height] of [[1, 1], [3, 1], [37, 19], [57, 11], [113, 124], [16384, 1]]) {
    const out = transform(src, { crop, size: { width, height } });
    assert.equal(out.width, width);
    assert.equal(out.height, height);
    for (let y = 0; y < height; y++) {
      const sy = 8 + Math.floor(y * 19 / height);
      for (let x = 0; x < width; x++) {
        const sx = 3 + Math.floor(x * 37 / width);
        for (let c = 0; c < 4; c++) {
          assert.equal(out.data[(y * width + x) * 4 + c], src.data[(sy * 43 + sx) * 4 + c]);
        }
      }
    }
  }
  assert.equal(plan(src, { crop, size: { width: 74 } }).height, 38);
  assert.equal(plan(src, { crop, size: { height: 2 } }).width, 4);
  assert.equal(plan(src, { crop: { left: 0, top: 1, width: 43, height: 1 }, size: { width: 1 } }).height, 1);
});

test('reject invalid RGBA inputs and options before allocation', () => {
  for (const src of [
    null, {}, { ...ramp, width: 0 }, { ...ramp, height: 1.2 },
    { ...ramp, width: 16385 }, { ...ramp, data: [] },
    { ...ramp, width: 1 }, { ...ramp, data: new Uint16Array(1024) },
  ]) assert.throws(() => transform(src));
  for (const opts of [
    null, [], { effect: 'gray' }, { preset: 'mono' }, { brightness: '-2' },
    { strength: 101 }, { cutoff: 1.5 }, { shadow: '#FFF' }, { highlight: 'red' },
    { crop: [] }, { crop: { left: -1 } }, { crop: { left: 0, top: 0, width: 257, height: 1 } },
    { size: {} }, { size: { width: 0 } }, { size: { width: 1, height: 1, kernel: 'box' } },
    { size: { height: 16385 } }, { size: { width: 6000, height: 4001 } },
  ]) assert.throws(() => transform(ramp, opts));
});

test('RI01 is little endian and carries the same validated settings as JavaScript', () => {
  const frame = encodeFrame(ramp, {
    effect: 'dither', shadow: '#ABCDEF', highlight: '#112233', brightness: -17,
    cutoff: 101, strength: 50, crop: { left: 3, top: 0, width: 253, height: 1 },
    size: { width: 329, height: 28 },
  });
  assert.equal(frame.subarray(0, 4).toString(), 'RI01');
  assert.deepEqual([...frame.subarray(4, 32)], [
    0, 1, 1, 0, 3, 0, 0, 0, 253, 0, 1, 0, 73, 1, 28, 0,
    7, 128, 0, 17, 101, 0, 171, 205, 239, 17, 34, 51,
  ]);
  assert.deepEqual(frame.subarray(32), Buffer.from(ramp.data));
});

test('async strips exactly match synchronous output and support cancellation', async () => {
  const src = fixture(1001, 602);
  const options = { effect: 'dither', brightness: 12, strength: 56 };
  assert.deepEqual(await transformAsync(src, options), transform(src, options));
  const abort = new AbortController();
  const interrupted = transformAsync(src, options, abort.signal);
  abort.abort();
  await assert.rejects(interrupted, { name: 'AbortError' });
  await assert.rejects(transformAsync(src, {}, abort.signal), { name: 'AbortError' });
});

test('the offline source explorer contains the exact .rt kernel source', () => {
  const read = p => readFileSync(path.join(__dirname, '..', p), 'utf8');
  const ctx = {};
  vm.runInNewContext(read('web/contracts.js'), ctx);
  assert.equal(ctx.RattleSource, read('kernels/src/lib.rt'));
  assert.equal(ctx.RattleSpec, read('kernels/specs/Lib.antt'));
});

test('compare reports the differing pixel and channel', () => {
  const bad = transform(ramp);
  bad.data[14] ^= 1;
  assert.throws(() => assertEqual(bad, ramp), /\(3, 0\) channel B/);
  assert.throws(() => assertEqual(bad, fixture(1, 1)), /dimensions/);
});

test('per-pixel explanations reproduce every transformed byte after geometry', () => {
  const { trace } = require('..');
  const image = fixture(23, 43, 471);
  for (const effect of effects) {
    const opts = {
      effect, brightness: -62, cutoff: 67, strength: 89,
      crop: { left: 2, top: 4, width: 21, height: 37 },
      size: { width: 14, height: 53 },
    };
    const result = transform(image, opts);
    for (let y = 0; y < result.height; y++) {
      for (let x = 0; x < result.width; x++) {
        const t = trace(image, opts, x, y);
        const i = 4 * (y * result.width + x);
        assert.deepEqual(t.output, [...result.data.subarray(i, i + 4)]);
        assert.equal(t.sourceX, Math.floor(x * 21 / 14) + 2);
        assert.equal(t.sourceY, Math.floor(y * 37 / 53) + 4);
      }
    }
  }
  assert.throws(() => trace(image, {}, -1, 0));
  assert.throws(() => trace(image, {}, 0, 43));
});
