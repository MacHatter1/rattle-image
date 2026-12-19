#!/usr/bin/env node
'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { limits, effects, transform } = require('../lib');
const { transformNative, assertEqual } = require('../lib/native');

const help = [
  'rattle-image INPUT OUTPUT [options]',
  'rattle-image --sample NAME OUTPUT [options]',
  '',
  'Read a still PNG, JPEG or WebP image and write PNG, WebP or JPEG.',
  '  --sample NAME       Use summit, neon, macaw or twilight as input',
  '  --effect NAME       ' + effects.join(', '),
  '  --strength N        Blend amount, 0–100 percent (100)',
  '  --brightness N      Add before the effect, -255 through 255 (0)',
  '  --cutoff N          Threshold or solarize cutoff, 0 through 255 (128)',
  '  --shadow HEX        Low color for duotone or dither, e.g. "#24143B"',
  '  --highlight HEX     High color, e.g. "#FF9760"',
  '  --crop X,Y,W,H      Pixel rectangle measured from the top left',
  '  --size WxH          Nearest neighbor. Omit one side to keep aspect ratio',
  '  --engine NAME       js (default), rattle, or compare (byte-for-byte)',
  '  --pipe PATH         Trusted native binary (default bazel-bin/native/image_pipe)',
  '  --force             Replace an existing output. Source files are protected',
  '  --json              Report machine-readable output information',
  '  --version           Print version',
  '  --help              Show usage',
  '',
  'Example',
  '  rattle-image lake.jpg print.png --effect duotone --size 1200x',
].join('\n');

function optionsFrom(argv) {
  const flags = new Set(['force', 'json', 'version', 'help']);
  const numbers = new Set(['strength', 'cutoff', 'brightness']);
  const strings = new Set(['sample', 'effect', 'engine', 'pipe', 'shadow', 'highlight', 'crop', 'size']);
  const args = {};
  const files = [];
  let pathsOnly = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--' && !pathsOnly) {
      pathsOnly = true;
      continue;
    }
    if (pathsOnly || !arg.startsWith('-')) {
      files.push(arg);
      continue;
    }
    const match = /^--([a-z]+)(?:=(.*))?$/.exec(arg);
    if (!match) throw new Error('Unexpected argument ' + arg);
    const key = match[1];
    if (Object.hasOwn(args, key)) throw new Error('Duplicate option --' + key);
    if (flags.has(key)) {
      if (match[2] !== undefined) throw new Error('--' + key + ' takes no value');
      args[key] = true;
    } else if (strings.has(key) || numbers.has(key)) {
      const value = match[2] ?? argv[++i];
      if (!value || value.startsWith('--')) throw new Error('Missing value for --' + key);
      if (numbers.has(key)) {
        if (!/^-?\d+$/.test(value)) throw new Error('Expected an integer for --' + key);
        args[key] = Number(value);
      } else {
        args[key] = value;
      }
    } else {
      throw new Error('Unknown option --' + key);
    }
  }
  if (args.help || args.version) return args;
  const sample = args.sample;
  delete args.sample;
  if (sample && files.length !== 1) throw new Error('Provide only an output path with --sample');
  if (!sample && files.length !== 2) throw new Error('Expected input and output paths. See --help.');
  const input = sample ? null : path.resolve(files[0]);
  const output = path.resolve(files.at(-1));
  if (input === output) throw new Error('Choose an output path different from the source');
  const format = path.extname(output).slice(1).toLowerCase();
  if (!['png', 'jpg', 'jpeg', 'webp'].includes(format)) {
    throw new Error('Output must end in .png, .jpg, .jpeg or .webp');
  }
  const { engine = 'js', pipe, force = false, json = false, ...options } = args;
  if (!['js', 'rattle', 'compare'].includes(engine)) throw new Error('Unknown engine ' + engine);
  if (pipe && engine === 'js') throw new Error('Specify --engine rattle or compare with --pipe');
  if (options.crop) {
    if (!/^\d+,\d+,\d+,\d+$/.test(options.crop)) throw new Error('Expected --crop X,Y,W,H');
    const [left, top, width, height] = options.crop.split(',').map(Number);
    options.crop = { left, top, width, height };
  }
  if (options.size) {
    const size = /^(\d*)x(\d*)$/.exec(options.size);
    if (!size || (!size[1] && !size[2])) throw new Error('Expected --size WxH, Wx or xH');
    options.size = {};
    if (size[1]) options.size.width = Number(size[1]);
    if (size[2]) options.size.height = Number(size[2]);
  }
  return { input, sample, output, format, engine, pipe, force, json, options };
}

async function checkPaths({ input, output, force }) {
  const src = input ? await fs.stat(input, { bigint: true }) : null;
  if (src && !src.isFile()) throw new Error('Input must be a regular file');
  const dest = await fs.lstat(output, { bigint: true }).catch(err => {
    if (err.code !== 'ENOENT') throw err;
  });
  if (!dest) return;
  if (!dest.isFile()) throw new Error('Refusing to replace a non-regular file');
  if (src && src.dev === dest.dev && src.ino === dest.ino) throw new Error('Output refers to the source');
  if (!force) throw new Error('Output already exists. Use --force to replace it.');
}

async function decode(input, sample) {
  if (sample) {
    const selected = require('../assets/samples').find(item => item.name === sample + '.jpg');
    if (!selected) throw new Error('Unknown sample. Choose summit, neon, macaw or twilight.');
    input = Buffer.from(selected.url.split(',')[1], 'base64');
  }
  const sharp = require('sharp');
  const decoder = sharp(input, { limitInputPixels: limits.pixels, failOn: 'error' });
  const metadata = await decoder.metadata();
  if (!['jpeg', 'png', 'webp'].includes(metadata.format) || (metadata.pages ?? 1) !== 1) {
    throw new Error('Expected a still JPEG, PNG or WebP image');
  }
  if (Math.max(metadata.width, metadata.height) > limits.side) {
    throw new Error('Input exceeds the maximum side length of ' + limits.side);
  }
  const { data, info } = await decoder.autoOrient().toColourspace('srgb')
    .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data };
}

// Encode completely before committing. The no-clobber path uses an exclusive
// hard link, so an output created by a competing process will not be replaced.
async function encode(image, { output, format, force }) {
  const sharp = require('sharp');
  const { width, height, data } = image;
  const encoder = sharp(data, { raw: { width, height, channels: 4 } });
  if (format === 'png') encoder.png();
  else if (format === 'webp') encoder.webp({ lossless: true });
  else encoder.flatten({ background: '#FFFFFF' }).jpeg({ quality: 92 });
  const temp = path.join(path.dirname(output), '.ri-' + randomUUID() + '.tmp');
  try {
    const info = await encoder.toFile(temp);
    if (force) await fs.rename(temp, output);
    else await fs.link(temp, output);
    return info.size;
  } finally {
    await fs.rm(temp, { force: true });
  }
}

async function main() {
  const cfg = optionsFrom(process.argv.slice(2));
  if (cfg.help) return console.log(help);
  if (cfg.version) return console.log(require('../package.json').version);
  await checkPaths(cfg);
  const image = await decode(cfg.input, cfg.sample);
  const { engine, options } = cfg;
  const processed = engine === 'js'
    ? transform(image, options)
    : transformNative(image, options, cfg.pipe);
  if (engine === 'compare') assertEqual(processed, transform(image, options));
  const bytes = await encode(processed, cfg);
  const { width, height } = processed;
  const summary = {
    output: cfg.output, width, height, bytes, effect: options.effect ?? 'none',
    engine, ...(engine === 'compare' ? { comparedRGBABytes: width * height * 4 } : {}),
  };
  if (cfg.json) console.log(JSON.stringify(summary));
  else console.log([
    path.basename(cfg.output), width + '×' + height, summary.effect, engine,
    engine === 'compare' ? 'all RGBA bytes matched' : null,
  ].filter(Boolean).join(' · '));
}

main().catch(error => {
  console.error('rattle-image: ' + error.message);
  process.exitCode = 1;
});
