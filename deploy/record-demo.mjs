// Records a ~40 s walkthrough of noirstark.com as an mp4 (1920x1080, 30 fps).
//   node deploy/record-demo.mjs [https://www.noirstark.com] [out.mp4]
import puppeteer from 'puppeteer-core';
import { mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ffmpeg = require('ffmpeg-static');

const BASE = process.argv[2] ?? 'https://www.noirstark.com';
const OUT = process.argv[3] ?? new URL('../brand/video/noirstark-walkthrough-1080p.mp4', import.meta.url).pathname;
const FRAMES = process.env.FRAMES_DIR ?? '/tmp/noirstark-work/noir-frames';
rmSync(FRAMES, { recursive: true, force: true }); mkdirSync(FRAMES, { recursive: true });

const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', args: ['--window-size=1920,1080', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });

// CDP screencast: frames arrive on repaint, each stamped; assembled with exact durations.
import { writeFileSync } from 'node:fs';
const client = await page.createCDPSession();
const frames = []; let n = 0;
client.on('Page.screencastFrame', async ({ data, sessionId, metadata }) => {
  const f = `${FRAMES}/${String(n++).padStart(5, '0')}.jpg`;
  writeFileSync(f, Buffer.from(data, 'base64'));
  frames.push({ f, t: metadata.timestamp });
  try { await client.send('Page.screencastFrameAck', { sessionId }); } catch {}
});
await client.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
const rec = Promise.resolve();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const marks = []; const mark = (label) => { const t0 = frames[0]?.t; marks.push({ label, t: t0 ? (frames[frames.length - 1]?.t ?? t0) - t0 : 0 }); };
const scrollTo = async (y, ms = 1800) => { await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'smooth' }), y); await sleep(ms); };
const glide = async (x1, y1, x2, y2, steps = 30, ms = 1200) => { for (let i = 0; i <= steps; i++) { await page.mouse.move(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps); await sleep(ms / steps); } };

// 1 · landing, hero + figure interaction
await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
await sleep(2200); mark('hero');
await glide(1200, 300, 1500, 520, 40, 1800);
await glide(1500, 520, 1250, 380, 40, 1200);

// 2 · scroll the story (7–20 s)
await scrollTo(900, 2600); mark('ledger');
await scrollTo(1750, 2600);
await scrollTo(2650, 2600); mark('cross');
await sleep(600);

// 3 · terminal in demo mode (20–40 s)
await page.goto(`${BASE}/app/?demo=1`, { waitUntil: 'domcontentloaded' });
await sleep(1800); mark('terminal');
await glide(300, 200, 100, 300, 25, 900);
mark('size');
await page.click('#size');
await page.type('#size', '50000', { delay: 110 });
await sleep(700);
await page.select('#expiry', '14400');
await sleep(900);
await glide(100, 420, 200, 646, 25, 900);
mark('submit');
await page.click('#submit');
await sleep(1400); mark('sealed');
await glide(200, 646, 700, 330, 30, 1500);
// wait for the demo cross, then hold on the filled state
await page.waitForFunction(() => Number(document.querySelector('#sBatches').textContent) >= 1, { timeout: 30000, polling: 500 }).catch(() => {});
mark('crossed');
await sleep(800);
await glide(700, 330, 1150, 330, 30, 1500);
await sleep(4500);

await client.send('Page.stopScreencast'); await browser.close();
// concat list with real durations (last frame holds 1.5 s)
let list = '';
for (let i = 0; i < frames.length; i++) { const d = i + 1 < frames.length ? Math.max(0.01, frames[i + 1].t - frames[i].t) : 1.5; list += `file '${frames[i].f}'\nduration ${d.toFixed(3)}\n`; }
if (frames.length) list += `file '${frames[frames.length - 1].f}'\n`;
writeFileSync(`${FRAMES}/list.txt`, list);
execFileSync(ffmpeg, ['-y', '-f', 'concat', '-safe', '0', '-i', `${FRAMES}/list.txt`, '-vf', 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,format=yuv420p', '-r', '30', '-c:v', 'libx264', '-crf', '18', '-movflags', '+faststart', OUT], { stdio: 'inherit' });
const total = frames.length ? frames[frames.length - 1].t - frames[0].t + 1.5 : 0;
writeFileSync(OUT.replace(/\.mp4$/, '.marks.json'), JSON.stringify(marks));
console.log('wrote', OUT, 'frames', frames.length, 'seconds', total.toFixed(1), JSON.stringify(marks));
