#!/usr/bin/env node
'use strict';
const { performance } = require('node:perf_hooks');
const { parseArgs } = require('node:util');
const os = require('node:os');
const sharp = require('sharp');
const samples = require('../assets/samples');
const { transform } = require('../lib');
const { transformNative, assertEqual } = require('../lib/native');

const { values: args } = parseArgs({
  options: {
    runs: { type: 'string', default: '9' },
    pipe: { type: 'string' },
    json: { type: 'boolean' },
  },
});

const runs = Number(args.runs);
if (!Number.isInteger(runs) || runs < 1 || runs > 100) {
  throw new Error('Use --runs with a value from 1 through 100');
}

const crop = { left: 114, top: 87, width: 800, height: 590 };
const cases = [
  ['crop', { crop }, img => img.extract(crop)],
  ['invert', { effect: 'invert' }, img => img.negate({ alpha: false })],
  ['lift +35', { brightness: 35 }, img => img.linear([1, 1, 1, 1], [35, 35, 35, 0])],
  ['duotone', { effect: 'duotone', strength: 85 }],
  ['dither', { effect: 'dither', brightness: -10 }],
  ['crop + poster', { crop, effect: 'poster', size: { width: 1100, height: 825 } }],
];

function median(timings) {
  const sorted = [...timings].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}

async function bench() {
  const photo = Buffer.from(samples[0].url.split(',')[1], 'base64');
  const { data, info: { width, height } } = await sharp(photo).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const source = { data, width, height };
  const raw = { width, height, channels: 4 };
  const report = {
    cpu: os.cpus()[0]?.model, arch: process.arch, platform: process.platform, node: process.version,
    sharp: sharp.versions.sharp, vips: sharp.versions.vips, vipsConcurrency: sharp.concurrency(),
    input: samples[0].name, width, height, runs, warmups: 2, rows: [],
  };
  for (const [name, settings, reference] of cases) {
    const js = () => transform(source, settings);
    const expected = js();
    const implementations = { js };
    if (reference) {
      implementations.sharp = async () => {
        const { data, info } = await reference(sharp(source.data, { raw }))
          .raw().toBuffer({ resolveWithObject: true });
        return { data, width: info.width, height: info.height };
      };
    }
    if (args.pipe) implementations.pipe = () => transformNative(source, settings, args.pipe);
    const measurements = Object.entries(implementations).map(([engine, run]) => ({ engine, run, times: [] }));
    // Rotate execution order across iterations. No clocks around equality checks.
    for (let i = 0; i < report.warmups + runs; i++) {
      for (let j = 0; j < measurements.length; j++) {
        const m = measurements[(i + j) % measurements.length];
        const start = performance.now();
        const result = await m.run();
        const elapsed = performance.now() - start;
        assertEqual(result, expected);
        if (i >= report.warmups) m.times.push(elapsed);
      }
    }
    for (const { engine, times } of measurements) {
      report.rows.push({
        operation: name, engine, output: expected.width + '×' + expected.height,
        medianMs: +median(times).toFixed(3), timesMs: times.map(x => +x.toFixed(3)),
      });
    }
  }
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(report.cpu, process.platform, process.arch, 'Node', process.version, 'sharp', report.sharp);
    console.log(report.input, width + '×' + height, runs, 'runs after', report.warmups, 'warmups.');
    console.table(report.rows.map(({ timesMs, ...row }) => row));
    console.log('Compared RGBA bytes before recording each sample. Codec and comparison time excluded.');
    if (args.pipe) console.log('Pipe measurements include process startup, serialization and stdin/stdout.');
  }
}
bench().catch(error => { console.error(error.message); process.exitCode = 1; });
