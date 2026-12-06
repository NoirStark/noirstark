// Renders brand/card.html → og-1200x630.jpg, banner-1500x500.png, favicons via headless Chrome.
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const here = new URL('.', import.meta.url).pathname;
function shoot(html, w, h, out) {
  const dir = mkdtempSync('/tmp/noir-');
  copyFileSync(join(here, 'mark.svg'), join(dir, 'mark.svg'));
  const f = join(dir, 'x.html'); writeFileSync(f, html);
  execFileSync(CHROME, ['--headless=new', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${w},${h}`, '--virtual-time-budget=6000', `--screenshot=${join(here, out)}`, 'file://' + f], { stdio: 'ignore' });
  console.log('wrote', out);
}
const card = await (await import('node:fs/promises')).readFile(join(here, 'card.html'), 'utf8');
shoot(card.replace('<div id="banner"', '<div hidden id="banner"').replace('<body>', '<body style="margin:0">'), 1200, 630, 'og-1200x630.png');
shoot(card.replace('<div id="og"', '<div hidden id="og"').replace('style="margin-top:40px"', '').replace('<body>', '<body style="margin:0">'), 1500, 500, 'banner-1500x500.png');
const fav = (px) => `<!doctype html><body style="margin:0;background:#07070a"><img src="mark.svg" style="width:${px}px;height:${px}px;display:block"></body>`;
shoot(fav(180), 180, 180, 'favicon-180.png');
shoot(fav(64), 64, 64, 'favicon-64.png');
shoot(fav(1024), 1024, 1024, 'logo-1024.png');
