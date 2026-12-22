// Guards the design system: colours come from the tokens, stay readable in both
// themes, and buttons are painted by one rule only.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../../web/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const roots = [...css.matchAll(/:root\s*\{([^}]*)\}/g)].map((m) => m[1]);
const tokens = (text) => Object.fromEntries([...text.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]));
const light = tokens(roots[0]);
const themes = { light, dark: { ...light, ...tokens(roots[1]) } };

test('no colour is written outside the tokens', () => {
  const rest = css.replace(/:root\s*\{[^}]*\}/g, '');
  assert.deepEqual(rest.match(/#[0-9a-f]{3,8}\b(?![\w-]*\s*[,{])|\b(rgba?|hsla?)\(/gi) ?? [], []);
});

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('text is readable on its background in light and dark', () => {
  const pairs = [
    ['text', 'bg'], ['text', 'fill'], ['text', 'fill-2'], ['text', 'surface'], ['text', 'tint'], ['text', 'raised'], ['bg', 'text'],
    ['muted', 'bg'], ['muted', 'fill'], ['faint', 'bg'], ['faint', 'surface'],
    ['on-accent', 'accent'], ['on-accent', 'accent-press'], ['on-emergency', 'emergency'], ['on-emergency', 'emergency-press'],
    ['danger', 'bg'], ['warning', 'bg'], ['accent', 'panel'], ['on-panel', 'panel'], ['panel-muted', 'panel'],
  ];
  for (const [name, theme] of Object.entries(themes)) {
    for (const [fg, bg] of pairs) {
      const ratio = contrast(theme[fg], theme[bg]);
      assert.ok(ratio >= 4.5, `${name}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
    }
  }
});

test('button kinds set the button colours, never background or color', () => {
  const kind = /(^|,)\s*(\.primary|\.danger|\.sos|\.action\.danger|\.chips \.chip\[[^\]]*\]|\.segment button[^,{]*|\.tabs button[^,{]*|\.bottomnav button[^,{]*|\.option\[[^\]]*\])\s*(?=,|\{)/;
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (kind.test(selector.trim())) assert.doesNotMatch(body, /(^|;)\s*(background(-color)?|color)\s*:/, selector.trim());
  }
});

test('no rule hides the bottom menu from passengers and drivers', () => {
  for (const page of ['rider', 'driver']) {
    const html = readFileSync(new URL(`../../web/${page}.html`, import.meta.url), 'utf8');
    const name = html.match(/<body class="([^"]+)"/)[1];
    for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/display:\s*none/.test(body)) continue;
      for (const [, except] of selector.matchAll(/body:not\(([^)]*)\) #nav/g)) assert.ok(except.includes(`.${name}`), `${page}: hidden by ${selector.trim()}`);
    }
  }
});

test('a driver sees ride messages before the SOS and cancel buttons, and SOS stays pinned', () => {
  const read = (file) => readFileSync(new URL(`../../web/${file}`, import.meta.url), 'utf8');
  const cards = read('driver.js').match(/function tripCards[\s\S]*?\n}/)[0];
  assert.ok(cards.includes('chat?.node') && cards.indexOf('chat?.node') < cards.indexOf('SOS'), 'the chat comes before SOS on the driver’s trip');
  const together = read('shared.js').match(/export function driverSharedCards[\s\S]*?\n}/)[0];
  assert.ok(together.includes(', chatNode, shared.riders.length ? button(\'SOS'), 'a shared ride keeps the chat above an SOS button that is not inside a card');
});

test('every icon a page asks for is drawn', async () => {
  const { iconPath } = await import('../../web/icons.js');
  const web = new URL('../../web/', import.meta.url);
  for (const file of readdirSync(web).filter((f) => f.endsWith('.js'))) {
    for (const [, name] of readFileSync(new URL(file, web), 'utf8').matchAll(/(?:\bicon\(|\b(?:icon|glyph): )'([\w-]+)'/g)) assert.ok(iconPath(name), `${file} asks for “${name}”`);
  }
});
