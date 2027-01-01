// Add the seasonal artwork to the two home screens at build time.
// Remove the call in build-startup.cjs to return to the everyday interface.
const fs = require('node:fs');
const path = require('node:path');

// Draw the sparks once at build time. Only the two bursts move in the browser.
function sparkRing(count, radius) {
  return Array.from({ length: count }, (_, i) => {
    const angle = i * 2 * Math.PI / count;
    const point = r => [Math.cos(angle), Math.sin(angle)].map(n => Math.round(n * r)).join(' ');
    return `M${point(radius - 17)}L${point(radius - (i % 3) * 2)}`;
  }).join('');
}

module.exports = function decorateHome(html, emitAsset) {
  const asset = (file, ext) => emitAsset(fs.readFileSync(path.join(__dirname, file)), ext);
  const art = asset('tet-dao.webp', 'webp');
  const style = asset('tet.css', 'css');
  const script = asset('tet.js', 'js');
  const burst = `<span class="tet-firework">
    <svg viewBox="-50 -50 100 100" fill="none" stroke-linecap="round" stroke-width="1.6">
      <path d="${sparkRing(20, 47)}" stroke="currentColor" stroke-dasharray="1 4 6 4 2"/>
      <path d="${sparkRing(13, 31)}" stroke="#fff1bc" stroke-dasharray="6 4 1 4 2"/>
    </svg>
  </span>`;
  const image = `<img src="${art}" width="980" height="735" alt="" decoding="async">`;
  const decoration = `<span class="tet-scene" aria-hidden="true">${image}</span>`;
  const tree = `<button type="button" class="tet-tree" aria-haspopup="dialog" aria-controls="tetGift" data-startup-gate disabled>
  <span class="tet-scene" aria-hidden="true">
    ${burst}${burst}
    ${image}
    <span class="tet-petals"><i></i><i></i><i></i><i></i><i></i><i></i></span>
  </span>
  <span class="tet-open cta-social-btn"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="5" y="2" width="14" height="20" rx="2"/><path d="M5 6q7 8 14 0M10 17h4"/></svg>Mở lì xì</span>
</button>`;
  const dialog = `<dialog id="tetGift" aria-labelledby="tetTitle" aria-describedby="tetWish" lang="vi">
  <div class="tet-letter">
    <button class="tet-close" type="button" aria-label="Đóng lì xì" autofocus>×</button>
    <div class="tet-seal" aria-hidden="true">Lộc</div>
    <h2 id="tetTitle">Lì xì đầu xuân</h2>
    <p id="tetWish"></p>
    <div class="tet-quiz" role="group" aria-labelledby="tetQuiz">
      <span class="tet-label">Đố vui Sinh học</span>
      <h3 id="tetQuiz"></h3>
      <div class="tet-answers"></div>
      <p class="tet-result" role="status"></p>
    </div>
    <button class="tet-next" type="button" hidden>Mở lì xì khác →</button>
  </div>
</dialog>`;

  const page = html
    .replace('</head>', `<link rel="stylesheet" href="${style}"></head>`)
    .replace('<div class="landing-snow" aria-hidden="true"></div>', '<div class="tet-intro">')
    .replace(/<span class="landing-pill-badge">[\s\S]*?<\/span>/,
      '<span class="landing-pill-badge">Xuân Đinh Mùi 2027</span>')
    .replace('<div class="landing-bottom-line">', `</div>${tree}<div class="landing-bottom-line">`)
    .replace('<span class="eyebrow">BioBling Learning Management System</span>',
      '<span class="eyebrow">Xuân Đinh Mùi 2027</span>')
    .replace('<h1>Ứng Dụng Quản Lí Học Sinh</h1>', '<h1>Khai xuân cùng BioBling</h1>')
    .replace(/<div class="hero-art" aria-hidden="true">[\s\S]*?<\/div>/, decoration)
    .replace('</body>', `${dialog}<script src="${script}"></script></body>`);
  if (!page.includes('class="tet-intro"') || !page.includes(decoration) || !page.includes(tree) ||
      !page.includes('id="tetGift"')) throw Error('Check seasonal home markup');
  return page;
};
