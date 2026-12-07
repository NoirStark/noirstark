// Assemble the product film: Seedance intro → screen walkthrough with captions → end card, with score.
//   node deploy/produce.mjs
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const ffmpeg = createRequire(import.meta.url)('ffmpeg-static');
const B = new URL('../brand/', import.meta.url).pathname;
const S = '/tmp/noirstark-work/';

const INTRO = `${B}video/noirstark-launch-1080p.mp4`;       // 12 s, has its own audio
const WALK = `${B}video/noirstark-walkthrough-1080p.mp4`;    // screen recording
const MARKS = JSON.parse(readFileSync(WALK.replace(/\.mp4$/, '.marks.json'), 'utf8'));
const SCORE = ['mp3', 'wav', 'm4a'].map((e) => `${S}score.${e}`).find(existsSync);
const END = `${B}captions/end.png`;
const OUT = `${B}video/noirstark-product-film.mp4`;

const dur = (f) => Number(execFileSync(ffmpeg, ['-i', f], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).toString()) || parseDur(f);
function parseDur(f) { try { execFileSync(ffmpeg, ['-i', f]); } catch (e) { const m = String(e.stderr).match(/Duration: (\d+):(\d+):([\d.]+)/); return m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : 0; } return 0; }
const INTRO_D = 6.8, WALK_D = parseDur(WALK); // intro cut before its generated title; a clean title card follows
const TITLE_D = 2.8;
const TRIM = 0.8;                    // drop the white flash at the start of the recording
const WALK_T = WALK_D - TRIM;
const END_D = 4.5, X = 0.7;          // end card length, crossfade length
const captions = ['hero', 'ledger', 'cross', 'terminal', 'size', 'sealed', 'crossed'];
const markT = Object.fromEntries(MARKS.map((m) => [m.label, m.t]));
// caption windows inside the walkthrough (after trim), each ends when the next starts
const order = captions.filter((c) => markT[c] !== undefined);
const win = order.map((c, i) => { const a = Math.max(0, markT[c] - TRIM); const b = i + 1 < order.length ? Math.max(0, markT[order[i + 1]] - TRIM) - 0.3 : WALK_T - 0.2; return { c, a, b }; });

const inputs = ['-t', String(INTRO_D), '-i', INTRO, '-ss', String(TRIM), '-i', WALK, '-loop', '1', '-t', String(END_D), '-i', END, '-i', SCORE, '-loop', '1', '-t', String(TITLE_D), '-i', `${B}captions/title.png`];
win.forEach(({ c }) => inputs.push('-loop', '1', '-t', String(WALK_T), '-i', `${B}captions/${c}.png`));
const CAP0 = 5; // caption inputs start after the title overlay input

let fc = '';
fc += `[0:v]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[intro0];`;
fc += `[intro0]format=yuv420p[intro];`;
fc += `[4:v]scale=1920:1080,setsar=1,fps=30,format=yuv420p[title];`;
fc += `[1:v]scale=1920:1080,setsar=1,fps=30,format=yuv420p[walk0];`;
let cur = 'walk0';
win.forEach(({ c, a, b }, i) => {
  const idx = CAP0 + i;
  fc += `[${idx}:v]format=rgba,fade=in:st=${a.toFixed(2)}:d=0.45:alpha=1,fade=out:st=${(b - 0.45).toFixed(2)}:d=0.45:alpha=1[cap${i}];`;
  fc += `[${cur}][cap${i}]overlay=0:0:enable='between(t,${a.toFixed(2)},${b.toFixed(2)})':format=auto[w${i}];`;
  cur = `w${i}`;
});
fc += `[${cur}]format=yuv420p[walk];`;
fc += `[2:v]scale=1920:1080,setsar=1,fps=30,format=yuv420p[end];`;
// video: intro xfade walk xfade end
const o0 = INTRO_D - X, o1 = o0 + TITLE_D - X, o2 = o1 + WALK_T - X;
fc += `[intro][title]xfade=transition=fade:duration=${X}:offset=${o0.toFixed(2)}[v0];`;
fc += `[v0][walk]xfade=transition=fade:duration=${X}:offset=${o1.toFixed(2)}[v1];`;
fc += `[v1][end]xfade=transition=fade:duration=${X}:offset=${o2.toFixed(2)}[vout];`;
// audio: intro's own audio, then the score from the crossfade on, faded in and out
const total = o2 + END_D;
fc += `[0:a]afade=t=out:st=${(INTRO_D - 1.0).toFixed(2)}:d=1.0,apad=whole_dur=${total.toFixed(2)}[a0];`;
fc += `[3:a]volume=0.9,afade=t=in:st=0:d=2,adelay=${Math.round(o0 * 1000)}|${Math.round(o0 * 1000)},afade=t=out:st=${(total - 2.5).toFixed(2)}:d=2.5,apad=whole_dur=${total.toFixed(2)}[a1];`;
fc += `[a0][a1]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`;

const args = ['-y', ...inputs, '-filter_complex', fc, '-map', '[vout]', '-map', '[aout]', '-t', total.toFixed(2), '-c:v', 'libx264', '-crf', '17', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', OUT];
execFileSync(ffmpeg, args, { stdio: ['ignore', 'ignore', 'inherit'] });
console.log('wrote', OUT, 'intro', INTRO_D.toFixed(1), 'walk', WALK_T.toFixed(1), 'total', total.toFixed(1), 'captions', win.map((w) => `${w.c}@${w.a.toFixed(1)}-${w.b.toFixed(1)}`).join(' '));
