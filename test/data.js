'use strict';
function fixture(width = 311, height = 207, seed = 54) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = seed >>> 24;
  }
  return { data, width, height };
}
module.exports = { fixture };
