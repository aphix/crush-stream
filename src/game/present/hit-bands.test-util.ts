/** Band measures of a rendered hit or scrape buffer, by FFT: what the hit and scrape rows read. */

/** In-place radix-2 FFT of `re` + i `im` (length a power of two); `inverse` also divides by the length. */
function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const vr = re[b]! * cr - im[b]! * ci;
        const vi = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - vr;
        im[b] = im[a]! - vi;
        re[a]! += vr;
        im[a]! += vi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i]! /= n;
      im[i]! /= n;
    }
  }
}

function padded(x: Float32Array): { re: Float64Array; im: Float64Array } {
  let n = 1;
  while (n < x.length) n <<= 1;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  re.set(x);
  fft(re, im);
  return { re, im };
}

/** Power per FFT bin of `x` (zero-padded to a power of two), and the Hz one bin spans at `rate`. */
function powerOf(x: Float32Array, rate: number): { power: Float64Array; binHz: number } {
  const { re, im } = padded(x);
  const power = new Float64Array(re.length / 2);
  for (let k = 0; k < power.length; k++) power[k] = re[k]! * re[k]! + im[k]! * im[k]!;
  return { power, binHz: rate / re.length };
}

/** The share (0-1) of the energy of `x` between `lo` and `hi` Hz, of all its energy above 0 Hz. */
export function bandShare(x: Float32Array, rate: number, lo: number, hi: number): number {
  const { power, binHz } = powerOf(x, rate);
  let inside = 0;
  let total = 0;
  for (let k = 1; k < power.length; k++) {
    total += power[k]!;
    const hz = k * binHz;
    if (hz >= lo && hz < hi) inside += power[k]!;
  }
  return inside / Math.max(total, 1e-30);
}

/** The largest share (0-1) one third-octave band holds of the energy of `x` over `from` Hz. */
export function thirdOctavePeakShare(x: Float32Array, rate: number, from: number): number {
  const { power, binHz } = powerOf(x, rate);
  const bands = new Float64Array(64);
  let total = 0;
  for (let k = 1; k < power.length; k++) {
    const hz = k * binHz;
    if (hz < from) continue;
    total += power[k]!;
    bands[Math.floor(3 * Math.log2(hz / from))]! += power[k]!;
  }
  return Math.max(...bands) / Math.max(total, 1e-30);
}

/** `x` with everything outside `lo`-`hi` Hz removed (an FFT brick wall: the windows below read its energy a window at a time). */
function bandpassed(x: Float32Array, rate: number, lo: number, hi: number): Float32Array {
  const { re, im } = padded(x);
  const binHz = rate / re.length;
  for (let k = 0; k <= re.length / 2; k++) {
    const hz = k * binHz;
    if (hz >= lo && hz < hi) continue;
    re[k] = 0;
    im[k] = 0;
    if (k > 0 && k < re.length / 2) {
      re[re.length - k] = 0;
      im[re.length - k] = 0;
    }
  }
  fft(re, im, true);
  return Float32Array.from(re.subarray(0, x.length));
}

/** Where the loudest `windowS`-second window of `x`, kept to `lo`-`hi` Hz, starts and ends (s). */
export function loudestWindow(x: Float32Array, rate: number, lo: number, hi: number, windowS: number): { start: number; end: number } {
  const band = bandpassed(x, rate, lo, hi);
  const size = Math.max(1, Math.round(windowS * rate));
  let energy = 0;
  for (let i = 0; i < Math.min(size, band.length); i++) energy += band[i]! * band[i]!;
  let best = energy;
  let bestAt = 0;
  for (let at = 1; at + size <= band.length; at++) {
    energy += band[at + size - 1]! ** 2 - band[at - 1]! ** 2;
    if (energy > best) {
      best = energy;
      bestAt = at;
    }
  }
  return { start: bestAt / rate, end: (bestAt + size) / rate };
}
