// Generates crisp PNG and Windows ICO icons for ChargeGuard using pure Node.js (zlib).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const assetsDir = path.join(__dirname, '..', 'assets');
fs.mkdirSync(assetsDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([len, combined, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.45;

  const setPixel = (x, y, red, green, blue, alpha) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const idx = (y * size + x) * 4;
    const a = alpha / 255;
    const invA = 1 - a;
    const prevA = buf[idx + 3] / 255;
    const outA = a + prevA * invA;
    if (outA <= 0) return;
    buf[idx] = Math.round((red * a + buf[idx] * prevA * invA) / outA);
    buf[idx + 1] = Math.round((green * a + buf[idx + 1] * prevA * invA) / outA);
    buf[idx + 2] = Math.round((blue * a + buf[idx + 2] * prevA * invA) / outA);
    buf[idx + 3] = Math.round(outA * 255);
  };

  // Rounded square dark emerald/slate gradient background
  const corner = size * 0.24;
  const pad = size * 0.05;
  const half = size / 2 - pad;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = Math.max(Math.abs(x + 0.5 - cx) - (half - corner), 0);
      const dy = Math.max(Math.abs(y + 0.5 - cy) - (half - corner), 0);
      const dist = Math.hypot(dx, dy) - corner;
      if (dist <= 1) {
        const aa = Math.max(0, Math.min(1, 0.5 - dist));
        const t = (x + y) / (2 * size);
        const bgR = Math.round(12 + 10 * t);
        const bgG = Math.round(24 + 28 * t);
        const bgB = Math.round(38 + 26 * t);
        setPixel(x, y, bgR, bgG, bgB, Math.round(aa * 255));

        // Subtle glowing ring
        const rd = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        const ringDist = Math.abs(rd - r * 0.78);
        const ringThick = Math.max(1.4, size * 0.075);
        if (ringDist < ringThick) {
          const raa = Math.max(0, Math.min(1, (ringThick - ringDist) / 1.5));
          // Emerald to Cyan gradient
          const ang = (Math.atan2(y - cy, x - cx) + Math.PI) / (2 * Math.PI);
          const cr = Math.round(16 + 20 * ang);
          const cg = Math.round(215 - 10 * ang);
          const cb = Math.round(150 + 85 * ang);
          setPixel(x, y, cr, cg, cb, Math.round(raa * 245));
        }
      }
    }
  }

  // Lightning bolt in center (normalized polygon)
  const bolt = [
    [0.54, 0.23],
    [0.36, 0.54],
    [0.50, 0.54],
    [0.45, 0.77],
    [0.65, 0.45],
    [0.51, 0.45]
  ].map(([px, py]) => [px * size, py * size]);

  const pointInPoly = (px, py, poly) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1];
      const xj = poly[j][0], yj = poly[j][1];
      const intersect = ((yi > py) !== (yj > py)) &&
        (px < (xj - xi) * (py - yi) / (yj - yi + 1e-9) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // 2x2 supersampling for crisp bolt
      let hits = 0;
      for (let sy = 0; sy < 2; sy++) {
        for (let sx = 0; sx < 2; sx++) {
          if (pointInPoly(x + 0.25 + sx * 0.5, y + 0.25 + sy * 0.5, bolt)) hits++;
        }
      }
      if (hits > 0) {
        const alpha = Math.round((hits / 4) * 255);
        setPixel(x, y, 236, 253, 245, alpha);
      }
    }
  }

  return encodePNG(size, size, buf);
}

function createICO(pngBuffers, sizes) {
  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(count, 4);

  const entries = [];
  let offset = 6 + count * 16;

  for (let i = 0; i < count; i++) {
    const png = pngBuffers[i];
    const sz = sizes[i];
    const entry = Buffer.alloc(16);
    entry[0] = sz >= 256 ? 0 : sz;
    entry[1] = sz >= 256 ? 0 : sz;
    entry[2] = 0; // colors
    entry[3] = 0; // reserved
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += png.length;
  }

  return Buffer.concat([header, ...entries, ...pngBuffers]);
}

const sizes = [16, 32, 48, 64, 128, 256];
const pngs = sizes.map(renderIcon);

fs.writeFileSync(path.join(assetsDir, 'icon.png'), pngs[pngs.length - 1]);
fs.writeFileSync(path.join(assetsDir, 'tray-icon.png'), pngs[1]);
fs.writeFileSync(path.join(assetsDir, 'icon.ico'), createICO(pngs, sizes));
console.log('Generated assets/icon.png, assets/tray-icon.png, and assets/icon.ico');
