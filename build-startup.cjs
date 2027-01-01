// Build only: keep the raw site usable without a build, and serve compact,
// immutable versions of the shared logo and the actual classroom icons.
const fs = require('node:fs');
const path = require('node:path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const subsetFont = require('subset-font');
const fa = path.join(__dirname, 'node_modules/@fortawesome/fontawesome-free');
const { version } = require(path.join(fa, 'package.json'));
const cdn = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/' + version;

async function logo(emitAsset) {
  // The largest logo is displayed at 76 CSS pixels. Keep >3x density.
  const original = await loadImage(path.join(__dirname, 'favicon.png'));
  const canvas = createCanvas(256, 256);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(original, 0, 0, canvas.width, canvas.height);
  return emitAsset(canvas.encodeSync('png'), 'png');
}

async function icons(html, out, emitAsset) {
  const names = new Set();
  function scan(text) {
    for (const [, name] of text.matchAll(/\bfa-([a-z0-9-]+)/g)) names.add(name);
  }
  scan(html);
  // Include dynamic markup in the exact production bundles, not stale output.
  for (const [, file] of html.matchAll(/(?:src|href)="(\/assets\/[0-9a-f]+\.(?:js|css))"/g)) {
    scan(fs.readFileSync(path.join(out, file), 'utf8'));
  }
  const metadata = require(path.join(fa, 'metadata/icon-families.json'));
  const codes = { solid: new Set(), regular: new Set(), brands: new Set() };
  for (const [name, icon] of Object.entries(metadata)) {
    if (!names.has(name) && !icon.aliases?.names?.some(alias => names.has(alias))) continue;
    for (const { style } of icon.familyStylesByLicense.free) codes[style]?.add(icon.unicode);
  }

  // Keep upstream selectors, animation utilities, license and fallback faces
  // for any dynamically supplied icons outside the local unicode ranges.
  let css = fs.readFileSync(path.join(fa, 'css/all.min.css'), 'utf8')
    .replaceAll('../webfonts/', cdn + '/webfonts/');
  fs.copyFileSync(path.join(fa, 'LICENSE.txt'), path.join(out, 'fontawesome-LICENSE.txt'));
  css += '\n/* BioBling build: subset fonts. See /fontawesome-LICENSE.txt */\n';
  for (const [style, points] of Object.entries(codes)) {
    if (!points.size) continue;
    const weight = style === 'solid' ? 900 : 400;
    const family = style === 'brands' ? 'Brands' : 'Free';
    const font = fs.readFileSync(path.join(fa, 'webfonts', 'fa-' + style + '-' + weight + '.ttf'));
    const hex = [...points].sort();
    const glyphs = hex.map(code => String.fromCodePoint(parseInt(code, 16))).join('');
    const bytes = await subsetFont(font, glyphs, { targetFormat: 'woff2' });
    const src = emitAsset(bytes, 'woff2');
    css += '@font-face{font-family:"Font Awesome 6 ' + family + '";font-style:normal;font-weight:' +
      weight + ';font-display:block;src:url(' + src + ') format("woff2");unicode-range:' +
      hex.map(code => 'U+' + code).join(',') + '}\n';
  }
  return emitAsset(css, 'css');
}

module.exports = async function optimizeStartup(html, out, emitAsset) {
  const stylesheet = cdn + '/css/all.min.css';
  if (!html.includes(stylesheet)) throw Error('Check the Font Awesome source and package versions');
  const [mark, sheet] = await Promise.all([logo(emitAsset), icons(html, out, emitAsset)]);
  html = require('./tet-theme.cjs')(html, emitAsset);
  return html.replaceAll('"favicon.png"', '"' + mark + '"').replace(stylesheet, sheet);
};
