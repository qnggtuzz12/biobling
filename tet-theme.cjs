// Add the seasonal artwork to the two home screens at build time.
// Remove the call in build-startup.cjs to return to the everyday interface.
const fs = require('node:fs');
const path = require('node:path');

module.exports = function decorateHome(html, emitAsset) {
  const asset = (file, ext) => emitAsset(fs.readFileSync(path.join(__dirname, file)), ext);
  const art = asset('tet-dao.webp', 'webp');
  const style = asset('tet.css', 'css');
  const script = asset('tet.js', 'js');
  const tree = `<button type="button" class="tet-tree" aria-haspopup="dialog" aria-controls="tetGift" data-startup-gate disabled>
  <span class="tet-scene" aria-hidden="true">
    <img src="${art}" width="980" height="735" alt="" decoding="async">
    <span class="tet-petals"><i></i><i></i><i></i><i></i><i></i><i></i></span>
  </span>
  <span class="tet-open"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="5" y="2" width="14" height="20" rx="2"/><path d="M5 5q7 8 14 0"/><circle cx="12" cy="10" r="2" fill="#ffe394"/><path d="M9 18h6"/></svg>Mở lì xì</span>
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
    .replace(/<div class="hero-art" aria-hidden="true">[\s\S]*?<\/div>/, tree)
    .replace('</body>', `${dialog}<script src="${script}"></script></body>`);
  if (!page.includes('class="tet-intro"') || (page.match(/class="tet-tree"/g) || []).length !== 2 ||
      !page.includes('id="tetGift"')) throw Error('Check seasonal home markup');
  return page;
};
