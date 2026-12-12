// Run with Node and Chrome. Set CHROME to override the executable.
import { writeFileSync, mkdirSync, rmSync, copyFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pngDir = join(here, 'png');
mkdirSync(pngDir, { recursive: true });

const chrome = process.env.CHROME || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');

// Five bars trace the two peaks of an M on a 16-unit grid.
const wave = '<path d="M2 7v2M5 4v8M8 6v4M11 4v8M14 7v2" stroke-width="2" stroke-linecap="round"/>';
const marks = {
  icon: `<circle cx="8" cy="8" r="8" fill="#006457"/><g stroke="#fff">${wave}</g>`,
  'icon-idle': `<g stroke="#818986">${wave}</g>`,
  'icon-recording': '<path fill="#cb2940" d="M5 0h6l5 5v6l-5 5H5l-5-5V5z"/><rect x="5" y="5" width="6" height="6" rx="1" fill="#fff"/>',
};
const tmp = join(here, '.tmp');
mkdirSync(tmp, { recursive: true });
for (const [name, mark] of Object.entries(marks)) {
  const svg = pad => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><g transform="translate(${pad} ${pad}) scale(${1-pad/8})">${mark}</g></svg>\n`;
  for (const suffix of ['', '-16']) writeFileSync(join(here, name + suffix + '.svg'), svg(0));
  for (const [size, pad] of [[16, 0], [32, 0], [48, 1], [128, 2]]) {
    const file = join(tmp, 'icon.svg');
    writeFileSync(file, svg(pad).replace('<svg ', `<svg width="${size}" height="${size}" `));
    const output = join(pngDir, `${name}-${size}.png`);
    execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
      '--force-device-scale-factor=1', '--default-background-color=00000000',
      `--window-size=${size},${size}`, `--screenshot=${output}`, 'file://' + file], {stdio:'ignore'});
    if (name === 'icon') copyFileSync(output, join(pngDir, `icon-ready-${size}.png`));
  }
}
rmSync(tmp, {recursive:true, force:true});

// Preview: the three states on light and dark toolbars (toolbar-states.png).
const bars = ['Light toolbar', 'Dark toolbar'];
const states = [['idle', 'Not a Meet tab'], ['ready', 'Meet tab — ready'], ['recording', 'Recording']];
writeFileSync(join(here, 'toolbar-states.html'), `<!doctype html><meta charset="utf-8"><title>Toolbar States</title><style>
body{margin:0;padding:20px;font:13px/1.4 system-ui,sans-serif;background:#d9d9de;display:grid;gap:14px}
.bar{display:flex;gap:28px;align-items:center;padding:12px 18px;border-radius:10px}
.bar b{width:100px}.bar:first-child{background:white;color:#192926}.bar:last-child{background:#35363a;color:white}.cell{display:grid;justify-items:center;gap:6px}.row{display:flex;gap:10px;align-items:center}
img.x1{width:16px;height:16px;image-rendering:pixelated}img.x2{width:32px;height:32px}</style>
${bars.map((n) => `<div class="bar"><b>${n}</b>${states.map(([st, l]) => `<div class="cell"><div class="row"><img class="x1" src="png/icon-${st}-16.png" alt=""><img class="x2" src="png/icon-${st}-32.png" alt=""></div>${l}</div>`).join('')}</div>`).join('')}`);
execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2', '--window-size=620,214',
  `--screenshot=${join(here, 'toolbar-states.png')}`, 'file://' + join(here, 'toolbar-states.html')], { stdio: 'ignore' });
console.log('toolbar-states.png');
