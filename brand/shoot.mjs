// Renders brand/card.html → og-1200x630.jpg, banner-1500x500.png, favicons via headless Chrome.
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const here = new URL('.', import.meta.url).pathname;
function shoot(html, w, h, out) {
  const dir = mkdtempSync('/tmp/noir-');
  copyFileSync(join(here, 'mark.png'), join(dir, 'mark.png')); mkdirSync(join(dir, '..', 'fonts'), { recursive: true }); for (const f of ['manrope-var.woff2','spline-sans-mono-var.woff2']) copyFileSync(join(here, '..', 'fonts', f), join(dir, '..', 'fonts', f));
  const f = join(dir, 'x.html'); writeFileSync(f, html);
  execFileSync(CHROME, ['--headless=new', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${w},${h}`, '--virtual-time-budget=6000', `--screenshot=${join(here, out)}`, 'file://' + f], { stdio: 'ignore' });
  console.log('wrote', out);
}
const card = await (await import('node:fs/promises')).readFile(join(here, 'card.html'), 'utf8');
shoot(card.replace('<div id="banner"', '<div hidden id="banner"').replace('<body>', '<body style="margin:0">'), 1200, 630, 'og-1200x630.png');
shoot(card.replace('<div id="og"', '<div hidden id="og"').replace('style="margin-top:40px"', '').replace('<body>', '<body style="margin:0">'), 1500, 500, 'banner-1500x500.png');
const fav = null;
