'use strict';
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { plan } = require('./index.js');

const defaultPipe = path.resolve(__dirname, '../bazel-bin/native/image_pipe');

function frame(image, p) {
  const data = Buffer.allocUnsafe(32 + image.data.byteLength);
  data.write('RI01', 0, 'ascii');
  const dimensions = [
    image.width, image.height, p.crop.left, p.crop.top,
    p.crop.width, p.crop.height, p.width, p.height,
  ];
  dimensions.forEach((value, index) => data.writeUInt16LE(value, 4 + index * 2));
  data.set([
    p.mode, p.weight, Math.max(0, p.brightness), Math.max(0, -p.brightness),
    p.cutoff, 0, ...p.shadow, ...p.highlight,
  ], 20);
  data.set(image.data, 32);
  return data;
}

function encodeFrame(image, options) {
  return frame(image, plan(image, options));
}

function transformNative(image, options, pipe = defaultPipe) {
  const p = plan(image, options);
  const length = 4 * p.width * p.height;
  const binary = path.resolve(pipe);
  const proc = spawnSync(binary, [], {
    input: frame(image, p),
    timeout: 120000,
    maxBuffer: length + 65536,
    windowsHide: true,
  });
  if (proc.error?.code === 'ENOENT') {
    throw new Error('Missing native processor at ' + binary + '. Build //native:image_pipe or use --pipe PATH.');
  }
  if (proc.error) throw proc.error;
  if (proc.status !== 0) {
    const reason = proc.stderr.toString('utf8').trim().slice(0, 512) || proc.signal || proc.status;
    throw new Error('Native processor failed: ' + reason);
  }
  if (proc.stdout.length !== length) {
    throw new Error('Native processor returned ' + proc.stdout.length + ' bytes, expected ' + length);
  }
  return { width: p.width, height: p.height, data: proc.stdout };
}

function assertEqual(actual, expected) {
  if (actual.width !== expected.width || actual.height !== expected.height ||
      actual.data.length !== expected.data.length) {
    throw new Error('Native and JavaScript output dimensions disagree');
  }
  for (let i = 0; i < actual.data.length; i++) {
    if (actual.data[i] === expected.data[i]) continue;
    const n = Math.floor(i / 4);
    const where = '(' + (n % actual.width) + ', ' + Math.floor(n / actual.width) + ')';
    throw new Error('Mismatch at ' + where + ' channel ' + 'RGBA'[i % 4] +
      '. Native ' + actual.data[i] + ', JavaScript ' + expected.data[i]);
  }
}

module.exports = { defaultPipe, encodeFrame, transformNative, assertEqual };
