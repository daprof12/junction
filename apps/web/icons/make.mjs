// Draws every app icon from the logo's own measurements. Run it again after changing the logo: node apps/web/icons/make.mjs
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const INK = [14, 21, 18];
const LIME = [198, 244, 50];
const WHITE = [255, 255, 255];
// Someone may have more than one of the apps on the same phone, so each has its own colours.
const APPS = {
  rider: { ground: INK, road: LIME, dot: WHITE },
  driver: { ground: LIME, road: INK, dot: WHITE },
  company: { ground: WHITE, road: INK, dot: LIME },
  admin: { ground: INK, road: WHITE, dot: LIME },
};

// The logo is drawn on a 34 by 34 square: three roads meeting at 17,16.
const ENDS = [[8, 25], [26, 25], [17, 8]];
const toRoad = (x, y, [ex, ey]) => {
  const [dx, dy] = [ex - 17, ey - 16];
  const along = Math.min(1, Math.max(0, ((x - 17) * dx + (y - 16) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - 17 - along * dx, y - 16 - along * dy);
};
const inTile = (x, y) => {
  const [dx, dy] = [Math.max(10 - x, x - 24, 0), Math.max(10 - y, y - 24, 0)];
  return Math.hypot(dx, dy) <= 10;
};
function colourAt(x, y, { ground, road, dot }, shape) {
  if (Math.hypot(x - 17, y - 16) <= 3.4) return dot;
  if (ENDS.some((end) => toRoad(x, y, end) <= 1.6)) return road;
  return shape === 'full' || (shape === 'tile' && inTile(x, y)) ? ground : null;
}

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};
const FINE = 4; // samples across each pixel, for smooth edges
function png(size, colours, shape) {
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const sum = [0, 0, 0];
      let hits = 0;
      for (let i = 0; i < FINE * FINE; i++) {
        const c = colourAt(((px + ((i % FINE) + 0.5) / FINE) * 34) / size, ((py + (Math.floor(i / FINE) + 0.5) / FINE) * 34) / size, colours, shape);
        if (!c) continue;
        hits++;
        c.forEach((v, k) => { sum[k] += v; });
      }
      const at = py * (size * 4 + 1) + 1 + px * 4;
      if (hits) sum.forEach((v, k) => { rows[at + k] = Math.round(v / hits); });
      rows[at + 3] = Math.round((hits / (FINE * FINE)) * 255);
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const save = (name, ...art) => writeFileSync(new URL(name, import.meta.url), png(...art));
for (const [app, colours] of Object.entries(APPS)) {
  save(`${app}-192.png`, 192, colours, 'tile');
  save(`${app}-512.png`, 512, colours, 'tile');
  save(`${app}-mask.png`, 512, colours, 'full'); // Android cuts this one to the phone's own shape
  save(`${app}-apple.png`, 180, colours, 'full'); // iPhone rounds the corners itself
}
save('badge.png', 96, { road: WHITE, dot: WHITE }, 'none'); // the small mark in the phone's status bar
