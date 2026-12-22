#!/usr/bin/env node
'use strict';
/*
 * studio.js - turns phone recordings, narration and one project file into a finished App Dev for All video.
 *
 *   node studio.js doctor                      check this computer
 *   node studio.js inspect <recording.mkv>     list when the screen changes, and write a contact sheet
 *   node studio.js script <video.json>         write the narration lines to generate, with their file names
 *   node studio.js render <video.json>         build the MP4, SRT, report and tap check sheet
 *   node studio.js render <video.json> --draft same, with silence where narration is missing, marked DRAFT
 *   node studio.js render <video.json> --youtube   a separate, higher-quality copy to upload to YouTube
 *
 * Every look and technical setting comes from style.json, so videos match whoever renders them.
 */
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const KIT = __dirname;
const STYLE = JSON.parse(fs.readFileSync(path.join(KIT, 'style.json'), 'utf8'));
const { width: W, height: H } = STYLE.video;
let FPS = STYLE.video.fps; // a project file can override it with "fps"
// Footage is read at this rate whatever the video's own rate, so a slow video still changes screen at the right moment.
const SOURCE_FPS = 30;
let RATE = STYLE.audio.sampleRate;
const T = STYLE.timing;
const C = STYLE.colors;

class UserError extends Error {}
const fail = (m) => { throw new UserError(m); };

let canvasLib;
let FFMPEG;
function loadTools() {
  try {
    canvasLib = require('@napi-rs/canvas');
    FFMPEG = require('ffmpeg-static');
  } catch (e) {
    fail(`The kit's packages are not installed. Run "npm ci" in ${KIT}\n(${e.message.split('\n')[0]})`);
  }
  if (!FFMPEG || !fs.existsSync(FFMPEG)) fail(`ffmpeg was not downloaded for ${process.platform}-${process.arch}. Run "npm ci" again in ${KIT}`);
  for (const f of ['Regular', 'Bold']) canvasLib.GlobalFonts.registerFromPath(path.join(KIT, 'assets', `OpenSans-${f}.ttf`), `ADFA ${f}`); // one family per weight: sharing a name loses one
}

// ---- ffmpeg helpers -----------------------------------------------------------
function ff(args, opts = {}) {
  const r = spawnSync(FFMPEG, ['-hide_banner', '-nostdin', ...args], { maxBuffer: 1 << 30, windowsHide: true, ...opts });
  if (r.error) fail(`ffmpeg could not run: ${r.error.message}`);
  return { status: r.status, out: r.stdout, err: r.stderr.toString() };
}
function ffOk(args) {
  const r = ff(['-v', 'error', ...args]);
  if (r.status !== 0) fail(`ffmpeg failed: ${r.err.trim().split('\n').slice(-3).join(' | ')}`);
  return r.out;
}
function probe(file) {
  const { err } = ff(['-i', file]);
  const v = err.match(/Video: (\w+)([^\n]*)/);
  const size = v && v[2].match(/\b(\d{2,5})x(\d{2,5})\b/);
  const d = err.match(/Duration: (\d+):(\d+):([\d.]+)/);
  const a = err.match(/Audio: (\w+)[^\n]*?(\d+) Hz, (\w+)/);
  const rate = v && v[2].match(/([\d.]+) fps/);
  return {
    codec: v && v[1], width: size && +size[1], height: size && +size[2], fps: rate && +rate[1], pix: v && (v[2].match(/yuv\w+/) || [])[0],
    duration: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : null, audio: a && { codec: a[1], rate: +a[2], layout: a[3] },
  };
}
function loudness(file) {
  const { err } = ff(['-i', file, '-map', '0:a:0', '-af', 'ebur128=peak=true', '-f', 'null', '-']);
  const s = err.slice(err.lastIndexOf('Summary:'));
  const i = s.match(/I:\s+(-?[\d.]+|-inf) LUFS/);
  const p = s.match(/Peak:\s+(-?[\d.]+|-inf) dBFS/);
  return { lufs: i ? parseFloat(i[1]) : NaN, peak: p ? parseFloat(p[1]) : NaN };
}

// ---- text ---------------------------------------------------------------------
// **bold** = the viewer taps it. __underline__ = the viewer only reads it.
function parseMarkup(text) {
  const runs = [];
  for (const part of text.split(/(\*\*.+?\*\*|__.+?__)/)) {
    if (!part) continue;
    if (/^\*\*.+\*\*$/.test(part)) runs.push({ text: part.slice(2, -2), bold: true });
    else if (/^__.+__$/.test(part)) runs.push({ text: part.slice(2, -2), underline: true });
    else runs.push({ text: part });
  }
  return runs;
}
const plain = (text) => parseMarkup(text).map((r) => r.text).join('');
const font = (size, bold) => `${size}px "ADFA ${bold ? 'Bold' : 'Regular'}"`;

function wrapRuns(ctx, runs, size, width) {
  // Tokens are pieces between spaces; one token can hold several styles, as in "**Save**."
  const tokens = [[]];
  for (const r of runs) {
    r.text.split(/(\s+)/).forEach((p) => {
      if (/^\s+$/.test(p)) tokens.push([]);
      else if (p) tokens[tokens.length - 1].push({ ...r, text: p });
    });
  }
  const measure = (tok) => tok.reduce((n, p) => { ctx.font = font(size, p.bold); return n + ctx.measureText(p.text).width; }, 0);
  ctx.font = font(size);
  const space = ctx.measureText(' ').width;
  const lines = [];
  let line = null;
  for (const tok of tokens.filter((t) => t.length)) {
    const w = measure(tok);
    if (line && line.width + space + w <= width) { line.tokens.push({ tok, x: line.width + space, w }); line.width += space + w; }
    else { line = { tokens: [{ tok, x: 0, w }], width: w }; lines.push(line); }
  }
  return lines;
}
function drawRuns(ctx, lines, size, x, y, lineHeight, color) {
  ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  for (const line of lines) {
    let prev = null;
    for (const { tok, x: tx } of line.tokens) {
      let cx = x + tx;
      for (const p of tok) {
        ctx.font = font(size, p.bold);
        const w = ctx.measureText(p.text).width;
        ctx.fillText(p.text, cx, y);
        if (p.underline) {
          const from = prev && prev.underline ? prev.end : cx; // join the words of one label
          ctx.fillRect(from, y + size * 0.14, cx + w - from, Math.max(2, size / 18));
        }
        cx += w; prev = { underline: p.underline, end: cx };
      }
    }
    y += lineHeight;
  }
  return y;
}
// A title too wide for one line breaks near its middle instead of leaving one short word behind.
function balance(ctx, text, size, width) {
  ctx.font = font(size, true);
  const fits = (s) => ctx.measureText(s).width <= width;
  if (fits(text)) return [text];
  const words = text.split(/\s+/);
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
    const m = Math.max(ctx.measureText(a).width, ctx.measureText(b).width);
    if (m <= width && (!best || m < best.m)) best = { m, lines: [a, b] };
  }
  return best && best.lines;
}

// Text the renderer draws itself; "localization" in a project file replaces it.
const WORDS = { thanks: 'Thanks for watching!', learnMore: 'Learn more at', spedUp: 'Sped up' };

// ---- project ------------------------------------------------------------------
function loadProject(file) {
  let p;
  try { p = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { fail(`Cannot read ${file}: ${e.message}`); }
  p.dir = path.dirname(path.resolve(file));
  p.name = path.basename(file).replace(/\.json$/i, '');
  p.at = (f) => path.resolve(p.dir, f);
  const problems = [];
  if (!STYLE.products[p.product]) problems.push(`"product" must be one of: ${Object.keys(STYLE.products).join(', ')}`);
  for (const k of ['title', 'subtitle']) if (typeof p[k] !== 'string' || !p[k].trim()) problems.push(`"${k}" is missing`);
  if (!Array.isArray(p.segments) || !p.segments.length) problems.push('"segments" must be a non-empty list');
  if (p.fps !== undefined && !STYLE.video.fpsChoices.includes(p.fps)) problems.push(`"fps" must be one of: ${STYLE.video.fpsChoices.join(', ')}`);
  FPS = p.fps === undefined ? STYLE.video.fps : p.fps;
  if (p.website !== undefined && (typeof p.website !== 'string' || !p.website.trim())) problems.push('"website" must be text, or left out');
  p.words = WORDS;
  if (p.localization !== undefined) {
    const l = p.localization || {}, text = (v) => typeof v === 'string' && v.trim();
    if (!text(l.language)) problems.push('"localization" needs "language", such as "Indonesian"');
    for (const k of ['voice', 'voiceId']) if (l[k] !== undefined && !text(l[k])) problems.push(`"localization": "${k}" must be text, or left out`);
    for (const k of Object.keys(WORDS)) if (!text((l.words || {})[k])) problems.push(`"localization": "words" needs "${k}", the translation of "${WORDS[k]}"`);
    p.words = l.words;
  }
  p.phones = p.phones || 1;
  if (p.phones !== 1 && p.phones !== 2) problems.push('"phones" must be 1 or 2');
  if (p.music && (!p.music.file || !p.music.source || !p.music.downloaded)) problems.push('"music" needs "file", "source" (its web link) and "downloaded" (the date), as proof of the license');
  (p.segments || []).forEach((s, i) => {
    const w = `segment ${i + 1}`;
    if (!['title', 'step', 'closing'].includes(s.type)) { problems.push(`${w}: "type" must be title, step or closing`); return; }
    s.sentences = s.sentences || [];
    s.sentences.forEach((q, j) => {
      const qw = `${w}, sentence ${j + 1}`;
      if (typeof q.caption !== 'string' || !q.caption.trim()) { problems.push(`${qw}: "caption" is missing`); q.caption = ''; }
      q.id = `${String(i + 1).padStart(2, '0')}-${j + 1}`;
      q.where = qw;
      q.footage = q.footage === undefined ? [] : [].concat(q.footage);
      if (q.footage.length && s.type !== 'step') problems.push(`${qw}: only step segments can show footage`);
      const seen = new Set();
      for (const f of q.footage) {
        f.phone = f.phone || 1; f.speed = f.speed || 1; f.taps = f.taps || []; f.covers = f.covers || [];
        if (f.phone < 1 || f.phone > p.phones) problems.push(`${qw}: phone ${f.phone} does not exist ("phones" is ${p.phones})`);
        if (seen.has(f.phone)) problems.push(`${qw}: two clips for phone ${f.phone}; split the sentence`);
        seen.add(f.phone);
        if (!f.file || !fs.existsSync(p.at(f.file))) problems.push(`${qw}: recording not found: ${f.file}`);
        if (!(Number.isFinite(f.from) && Number.isFinite(f.to) && f.from >= 0 && f.to > f.from)) problems.push(`${qw}: footage needs "from" and "to" in seconds, with to > from`);
        if (!(f.speed > 0) || f.speed > T.maxSpeed) problems.push(`${qw}: "speed" must be above 0 and at most ${T.maxSpeed}`);
        f.taps.forEach((t, k) => {
          for (const key of ['at', 'x', 'y']) if (!Number.isFinite(t[key])) problems.push(`${qw}: tap ${k + 1} needs a number for "${key}"`);
          if (t.at < f.from || t.at > f.to) problems.push(`${qw}: tap ${k + 1} is at ${t.at} s, outside ${f.from}-${f.to} s`);
          if (k && t.at <= f.taps[k - 1].at) problems.push(`${qw}: taps must be in time order`);
          if (typeof t.after === 'string' && !plain(q.caption).includes(t.after)) problems.push(`${qw}: "after" text "${t.after}" is not in the caption`);
        });
      }
    });
  });
  if (problems.length) fail('The project file has problems:\n  - ' + problems.join('\n  - '));
  return p;
}
function lint(p) {
  const w = [];
  const steps = p.segments.filter((s) => s.type === 'step');
  if (p.segments[0].type !== 'title') w.push('the first segment should be the title card');
  if (p.segments[p.segments.length - 1].type !== 'closing') w.push('the last segment should be the closing card');
  if (steps.length > 9) w.push(`${steps.length} step segments: consider splitting the video (9 at most is the house rule)`);
  for (const s of p.segments) for (const q of s.sentences) {
    if (/\bthe app\b/i.test(plain(q.caption))) w.push(`${q.where}: says "the app"; name it, as in "the ${STYLE.products[p.product].name} app"`);
    if (/[^\u0000-\u058f\u1e00-\u20cf\u2100-\u22ff]/.test(q.caption)) fail(`${q.where}: the caption has characters Open Sans cannot draw (it covers Latin, Greek, Cyrillic and Hebrew letters). Other scripts need a font added to the kit.`);
  }
  return w;
}

// ---- voice ----------------------------------------------------------------------
// Which ElevenLabs voice to use is private, so it is kept in voice.local.json on each computer, never in style.json.
function loadVoice(file = path.join(KIT, 'voice.local.json')) {
  const how = 'Copy voice.local.example.json to voice.local.json and fill in the voice name; ask your team for it. The ID is optional.';
  if (!fs.existsSync(file)) return { problem: `voice.local.json is missing. ${how}` };
  let v;
  try { v = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { return { problem: `voice.local.json is not valid JSON: ${e.message}` }; }
  const extra = Object.keys(v || {}).filter((k) => k !== 'name' && k !== 'id');
  if (extra.length) return { problem: `voice.local.json may hold only "name" and "id"; remove: ${extra.join(', ')}. Passwords and API keys do not belong in it.` };
  if (!v || typeof v.name !== 'string' || !v.name.trim() || /^</.test(v.name)) return { problem: `voice.local.json has no "name". ${how}` };
  if (v.id != null && typeof v.id !== 'string') return { problem: 'The "id" in voice.local.json must be text in quotes. Correct it, or remove it: it is optional.' };
  const id = (v.id || '').trim();
  return { name: v.name.trim(), id: /^</.test(id) ? '' : id }; // still the example's text: not filled in
}

// ---- narration ----------------------------------------------------------------
function audioFile(p, q) {
  if (q.audio) return p.at(q.audio);
  for (const ext of ['wav', 'mp3', 'm4a']) {
    const f = p.at(path.join('audio', `${q.id}.${ext}`));
    if (fs.existsSync(f)) return f;
  }
  return p.at(path.join('audio', `${q.id}.mp3`));
}
function loadAudio(p, draft) {
  const missing = [];
  for (const s of p.segments) for (const q of s.sentences) {
    const f = audioFile(p, q);
    const words = plain(q.caption).split(/\s+/).length;
    if (!fs.existsSync(f)) {
      missing.push(path.relative(p.dir, f));
      const n = Math.round((words / 2.4) * RATE);
      Object.assign(q, { pcm: new Float32Array(n), speechStart: 0, speechEnd: n / RATE, silent: true });
      continue;
    }
    const raw = ffOk(['-i', f, '-map', '0:a:0', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-']);
    const pcm = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length - (raw.length % 4)));
    let a = 0, b = pcm.length - 1;
    while (a < b && Math.abs(pcm[a]) < 0.01) a++;
    while (b > a && Math.abs(pcm[b]) < 0.01) b--;
    if (a >= b) fail(`${q.where}: ${path.relative(p.dir, f)} is silent`);
    Object.assign(q, { pcm, speechStart: a / RATE, speechEnd: b / RATE });
    // ElevenLabs can return character timings; saved next to the audio as <name>.json they give exact cues.
    const side = f.replace(/\.\w+$/, '.json');
    if (fs.existsSync(side)) { const j = JSON.parse(fs.readFileSync(side, 'utf8')); q.alignment = j.alignment || j; }
  }
  if (missing.length && !draft) fail(`Narration is missing:\n  - ${missing.join('\n  - ')}\nRun "node studio.js script" for the lines to generate, or render with --draft.`);
  return missing;
}
// When, in seconds into the sentence's audio, the words that name the control have been spoken.
function cueTime(q, tap, warnings) {
  if (tap.after === undefined) return null;
  if (typeof tap.after === 'number') return tap.after;
  const al = q.alignment;
  if (al && Array.isArray(al.characters)) {
    const i = al.characters.join('').toLowerCase().lastIndexOf(tap.after.toLowerCase());
    if (i >= 0) return al.character_end_times_seconds[i + tap.after.length - 1];
  }
  const text = plain(q.caption);
  const frac = (text.lastIndexOf(tap.after) + tap.after.length) / text.length;
  const est = q.speechStart + frac * (q.speechEnd - q.speechStart);
  if (!q.silent) warnings.push(`${q.where}: the end of "${tap.after}" is estimated at ${est.toFixed(2)} s into the audio; listen, and set "after" to the exact seconds`);
  return est;
}

// ---- timeline -----------------------------------------------------------------
/*
 * Footage plays at its own speed. To make a tap land just after its control is named, the picture holds just
 * before the tap, or, if the footage is the slower one, the sentence starts later. Nothing is sped up to fit.
 */
function buildTimeline(p) {
  const warnings = [];
  let t = 0;
  const tl = { segments: [], clips: [], taps: [], cues: [], warnings };
  for (const s of p.segments) {
    const seg = { spec: s, start: t, sentences: [] };
    if (!s.sentences.length) t += s.type === 'closing' ? T.closingHold : 4;
    s.sentences.forEach((q, i) => {
      const slot = t;
      const clips = q.footage.map((f) => ({ f, q, cues: f.taps.map((tap) => cueTime(q, tap, warnings)) }));
      let audioAt = slot + (i === 0 ? T.lead : 0);
      for (const { f, cues } of clips) {
        const k = cues.findIndex((c) => c !== null);
        if (k >= 0) audioAt = Math.max(audioAt, slot + (f.taps[k].at - f.from) / f.speed - cues[k] - T.tapAfterWord);
      }
      let end = audioAt + q.pcm.length / RATE;
      let firstHold = 0;
      // Clips that wait for a cue go first, so that a second phone without one can wait with them.
      clips.sort((a, b) => b.cues.some((c) => c !== null) - a.cues.some((c) => c !== null));
      for (const { f, cues } of clips) {
        const pieces = [];
        let out = slot, src = f.from, lastTap = null;
        const play = (to) => { if (to > src) { pieces.push({ out, src, speed: f.speed }); out += (to - src) / f.speed; src = to; } };
        const hold = (d) => { if (d > 0) { pieces.push({ out, src, speed: 0 }); out += d; } };
        const cued = cues.some((c) => c !== null);
        if (!cued) hold(firstHold);
        f.taps.forEach((tap, k) => {
          const before = Math.max(f.from, tap.at - 0.12);
          if (cues[k] !== null) {
            const want = audioAt + cues[k] + T.tapAfterWord;
            play(Math.max(src, before));
            const slack = want - (out + (tap.at - src) / f.speed);
            if (slack > 0) { hold(slack); if (!firstHold) firstHold = slack; }
            else if (slack < T.tapAfterWord - T.tapTolerance - 1e-6) warnings.push(`${q.where}: tap ${k + 1} lands ${(T.tapAfterWord - slack).toFixed(1)} s after its name is spoken; split the sentence so each tap has its own`);
          }
          play(tap.at);
          lastTap = out;
          tl.taps.push({ ...tap, t: out, phone: f.phone, where: q.where });
        });
        play(f.to);
        pieces.push({ out, src: f.to, speed: 0 });
        const footageEnd = Math.max(out, lastTap === null ? 0 : lastTap + T.minScreenHold);
        end = Math.max(end, footageEnd, slot + T.minScreenHold);
        tl.clips.push({ f, start: slot, pieces });
      }
      const speech = q.speechEnd - q.speechStart;
      const wpm = plain(q.caption).split(/\s+/).length / (speech / 60);
      if (!q.silent && speech > 2 && wpm > T.maxWordsPerMinute) warnings.push(`${q.where}: spoken at ${Math.round(wpm)} words a minute; ${T.maxWordsPerMinute} is the limit`);
      seg.sentences.push({ q, start: slot, audioAt });
      tl.cues.push({ start: audioAt + q.speechStart, end: audioAt + q.speechEnd, text: plain(q.caption) });
      t = end + T.sentenceGap;
    });
    if (s.sentences.length) t += (s.type === 'closing' ? Math.max(0, T.closingHold - (t - seg.start)) : T.segmentPause - T.sentenceGap);
    t = Math.ceil(t * FPS) / FPS;
    seg.end = t;
    tl.segments.push(seg);
  }
  tl.duration = t;
  return tl;
}
const sourceTime = (clip, t) => {
  let p = clip.pieces[0];
  for (const q of clip.pieces) if (q.out <= t + 1e-9) p = q;
  return p.src + (t - p.out) * p.speed;
};

// ---- footage ------------------------------------------------------------------
// Reads one clip forward, frame by frame. The recordings have a variable frame rate, so they are decoded
// from the start and trimmed: seeking with -ss returns the wrong frames.
class ClipReader {
  constructor(file, info, crop, f, w, h) {
    this.size = w * h * 4; this.from = f.from; this.index = -1; this.frame = null; this.file = file;
    this.child = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-v', 'error', '-i', file, '-an', '-vf',
      `fps=${SOURCE_FPS}:start_time=0:round=up,trim=start=${f.from}:end=${f.to + 1 / SOURCE_FPS},crop=${info.width}:${info.height - crop}:0:${crop},scale=${w}:${h}:flags=lanczos,format=rgba`,
      '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
    this.it = this.child.stdout[Symbol.asyncIterator]();
    this.buf = []; this.have = 0; this.done = false;
  }
  async next() {
    while (this.have < this.size && !this.done) {
      const r = await this.it.next();
      if (r.done) this.done = true; else { this.buf.push(r.value); this.have += r.value.length; }
    }
    if (this.have < this.size) return false;
    const all = Buffer.concat(this.buf);
    this.frame = all.subarray(0, this.size);
    this.buf = [all.subarray(this.size)]; this.have -= this.size; this.index++;
    return true;
  }
  async at(src) {
    const want = Math.max(0, Math.floor((src - this.from) * SOURCE_FPS + 1e-6));
    while (this.index < want && await this.next());
    if (!this.frame) fail(`${this.file}: no picture at ${this.from} s. Is the recording shorter than that?`);
    return this.index;
  }
  close() { this.child.kill(); }
}

// ---- drawing ------------------------------------------------------------------
function layout(p, infos) {
  const pair = p.phones === 2;
  const boxes = [];
  for (let i = 0; i < p.phones; i++) {
    const info = infos[i + 1];
    const crop = Math.round(STYLE.phone.statusBarPer1080 * info.width / 1080 / 2) * 2;
    let w = pair ? STYLE.phone.pairWidth : STYLE.phone.width;
    let h = w * (info.height - crop) / info.width;
    if (h > STYLE.phone.maxHeight) { w *= STYLE.phone.maxHeight / h; h = STYLE.phone.maxHeight; }
    w = Math.round(w / 2) * 2; h = Math.round(h / 2) * 2;
    boxes.push({ w, h, crop, scale: w / info.width, y: Math.round((H - h) / 2) - (pair ? 20 : 0) });
  }
  let x = W - STYLE.phone.right;
  for (let i = boxes.length - 1; i >= 0; i--) { x -= boxes[i].w; boxes[i].x = x; x -= STYLE.phone.pairGap; }
  return boxes;
}
function trimmedLogo(img) {
  const c = canvasLib.createCanvas(img.width, img.height);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, img.width, img.height).data;
  let x0 = img.width, y0 = img.height, x1 = 0, y1 = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (d[(y * img.width + x) * 4 + 3] > 16) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return { img, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
const drawLogo = (g, l, x, y, w) => { const h = w * l.h / l.w; g.drawImage(l.img, l.x, l.y, l.w, l.h, x, y, w, h); return h; };

function draftMark(g) {
  g.fillStyle = '#d00000'; g.font = font(30, true); g.textAlign = 'right'; g.fillText('DRAFT', W - 24, 40); g.textAlign = 'left';
}
function drawCard(g, p, seg, logo) {
  const prod = STYLE.products[p.product];
  const closing = seg.spec.type === 'closing';
  const rows = closing
    ? [[p.words.thanks, 84, C.navy, 60], [p.subtitle, 48, C.green, 70], [p.words.learnMore, 40, C.navy, 16, false], [p.website || prod.website, 52, C.navy, 0]]
    : [[prod.name, 96, C.navy, 14], [prod.short, 60, C.navy, 34], [p.subtitle, 48, C.green, 44], [p.title, 58, C.navy, 0]];
  const lines = [];
  for (const [text, size, color, gap, bold = true] of rows) {
    const b = balance(g, text, size, W - 320) || fail(`"${text}" is too long for the ${seg.spec.type} card`);
    b.forEach((l, i) => lines.push({ l, size, color, bold, gap: i === b.length - 1 ? gap : 6 }));
  }
  const lw = STYLE.logo.card, lh = lw * logo.h / logo.w;
  const total = lh + 50 + lines.reduce((n, l) => n + l.size * 1.2 + l.gap, 0);
  let y = (H - total) / 2;
  drawLogo(g, logo, (W - lw) / 2, y, lw); y += lh + 50;
  g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  for (const l of lines) { g.font = font(l.size, l.bold); g.fillStyle = l.color; g.fillText(l.l, W / 2, y + l.size * 0.95); y += l.size * 1.2 + l.gap; }
  g.textAlign = 'left';
}
function drawPanel(g, seg, caption, boxes, logo, where) {
  const x = 120, width = (boxes.length ? boxes[0].x : W) - 90 - x;
  let y = 200;
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  if (seg.spec.label) { g.font = font(STYLE.text.label, true); g.fillStyle = C.green; g.fillText(seg.spec.label.toUpperCase(), x, y); y += 90; }
  if (seg.spec.title) {
    const s = STYLE.text.title;
    const lines = balance(g, seg.spec.title, s, width) || fail(`the title "${seg.spec.title}" does not fit on two lines`);
    g.fillStyle = C.navy;
    for (const l of lines) { g.font = font(s, true); g.fillText(l, x, y); y += s * 1.2; }
    y += 45;
  }
  if (caption) {
    const room = H - 210 - y;
    for (let s = STYLE.text.caption; ; s -= 2) {
      if (s < STYLE.text.captionMin) fail(`${where}: the caption is too long to fit; split the sentence`);
      const lines = wrapRuns(g, parseMarkup(caption), s, width);
      if (lines.length * s * 1.4 <= room && lines.every((l) => l.width <= width)) { drawRuns(g, lines, s, x, y, s * 1.4, C.navy); break; }
    }
  }
  const lw = STYLE.logo.corner;
  drawLogo(g, logo, 60, H - 45 - lw * logo.h / logo.w, lw);
}
const ease = (u) => { u = Math.min(1, Math.max(0, u)); return u * u * (3 - 2 * u); };
// Cursor position in recording pixels: it rests on the last tap and glides so that it settles before the next.
function cursorAt(taps, t, home) {
  let pos = home, from = 0, ring = null;
  for (const tap of taps) {
    const land = tap.t - T.cursorSettle;
    const leave = Math.max(from, land - T.cursorGlide);
    if (t < leave) break;
    const swipe = Number.isFinite(tap.x2);
    const dur = swipe ? (tap.ms || 400) / 1000 : 0;
    if (t < tap.t) { const u = land > leave ? ease((t - leave) / (land - leave)) : 1; pos = { x: pos.x + (tap.x - pos.x) * u, y: pos.y + (tap.y - pos.y) * u }; break; }
    if (t < tap.t + T.ring) ring = (t - tap.t) / T.ring;
    pos = { x: tap.x, y: tap.y };
    if (swipe) { const u = ease((t - tap.t) / dur); pos = { x: tap.x + (tap.x2 - tap.x) * u, y: tap.y + (tap.y2 - tap.y) * u }; }
    from = tap.t + dur;
  }
  return { ...pos, ring };
}
function drawCursor(g, x, y, ring, color) {
  if (ring !== null) {
    g.save(); g.globalAlpha = 1 - ring; g.strokeStyle = color; g.lineWidth = 6;
    g.beginPath(); g.arc(x, y, 8 + 42 * ring, 0, Math.PI * 2); g.stroke(); g.restore();
  }
  const pts = [[0, 0], [0, 40], [9.5, 31.5], [16, 46], [23, 43], [16.5, 28.5], [29, 28.5]];
  g.beginPath(); pts.forEach(([a, b], i) => (i ? g.lineTo(x + a, y + b) : g.moveTo(x + a, y + b))); g.closePath();
  g.lineJoin = 'round'; g.lineWidth = 7; g.strokeStyle = '#ffffff'; g.stroke(); g.fillStyle = color; g.fill();
}

// ---- sound --------------------------------------------------------------------
function writeWav(file, pcm, channels) {
  const h = Buffer.alloc(44);
  const bytes = pcm.length * 4;
  h.write('RIFF', 0); h.writeUInt32LE(36 + bytes, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(3, 20); h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 4 * channels, 28); h.writeUInt16LE(4 * channels, 32); h.writeUInt16LE(32, 34); h.write('data', 36); h.writeUInt32LE(bytes, 40);
  fs.writeFileSync(file, Buffer.concat([h, Buffer.from(pcm.buffer, pcm.byteOffset, bytes)]));
}
// How far the music is raised above its level under the voice, in dB, as [seconds, dB] corners. The narration times are
// known, so the music is already down when a line starts, and it stays down in gaps too short to rise and fall in.
function musicCurve(tl, M) {
  const speech = [];
  for (const s of tl.segments) for (const { q, audioAt } of s.sentences) {
    const from = audioAt + q.speechStart, to = audioAt + q.speechEnd, last = speech[speech.length - 1];
    if (last && from - last.to < M.minGap) last.to = to; else speech.push({ from, to });
  }
  const corners = [[0, speech.length && speech[0].from < M.minGap ? 0 : M.rise]];
  speech.forEach(({ from, to }, i) => {
    if (i || from >= M.minGap) corners.push([from - M.fallSeconds, M.rise], [from, 0]);
    corners.push([to, 0], [to + M.riseSeconds, M.rise]);
  });
  return corners;
}
// The music in stereo, with its middle turned down to leave room there for the voice. The sides are untouched.
function loadMusic(p, tl, M, warnings) {
  const f = p.at(p.music.file);
  if (!fs.existsSync(f)) fail(`Music not found: ${p.music.file}`);
  const c = 10 ** (M.centerDb / 20);
  // Left and right become middle and side, and back again. The dip is where consonants are.
  const raw = ffOk(['-stream_loop', '-1', '-i', f, '-map', '0:a:0', '-t', String(tl.duration), '-af',
    `aresample=${RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0-0.5*c1,equalizer=f=2000:t=q:w=0.7:g=${M.speechDipDb}:c=FL`, '-f', 'f32le', '-']);
  const pcm = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length - (raw.length % 8)));
  let middle = 0, side = 0;
  for (let i = 0; i < pcm.length; i += 2) {
    const m = pcm[i], s = pcm[i + 1];
    middle += m * m; side += s * s;
    pcm[i] = m * c + s; pcm[i + 1] = m * c - s;
  }
  const width = 10 * Math.log10(side / middle);
  if (width < M.narrowDb) warnings.push(`${p.music.file} is mono or nearly so, so it cannot be kept apart from the voice; choose a stereo track`);
  if (width > M.outOfPhaseDb) warnings.push(`${p.music.file} has left and right working against each other, so it nearly disappears on phones that play one channel; choose another track`);
  return pcm;
}
function mixAudio(p, tl, tmp, warnings) {
  const A = STYLE.audio, ch = A.channels;
  const n = Math.round(tl.duration * RATE);
  const mix = new Float32Array(n * ch);
  const wav = path.join(tmp, 'mix.wav'), out = path.join(tmp, 'final.wav');
  // The voice is the same in every channel, which puts it exactly in the center.
  for (const s of tl.segments) for (const { q, audioAt } of s.sentences) {
    const o = Math.round(audioAt * RATE);
    for (let i = Math.max(0, -o); i < q.pcm.length && o + i < n; i++) for (let k = 0; k < ch; k++) mix[(o + i) * ch + k] += q.pcm[i];
  }
  writeWav(wav, mix, ch);
  const voice = loudness(wav).lufs;
  if (p.music && A.music) {
    const M = A.music;
    const pcm = loadMusic(p, tl, M, warnings);
    const f = path.join(tmp, 'music.wav');
    writeWav(f, pcm, ch);
    const music = loudness(f).lufs;
    if (!Number.isFinite(music)) fail(`Music is silent: ${p.music.file}`);
    // Set against the voice as recorded, so a quiet or loud narration keeps the same distance.
    const low = (Number.isFinite(voice) ? voice : A.loudness) - M.belowVoice - music;
    const corners = musicCurve(tl, M);
    for (let i = 0, k = 0; i < n && i * ch < pcm.length; i++) {
      const t = i / RATE;
      while (k + 1 < corners.length && corners[k + 1][0] <= t) k++;
      const [t0, d0] = corners[k], [t1, d1] = corners[k + 1] || [Infinity, d0];
      const db = low + d0 + ((d1 - d0) * (t - t0)) / (t1 - t0);
      const g = 10 ** (db / 20) * Math.min(1, t / M.fadeIn, (n - i) / RATE / M.fadeOut);
      for (let c = 0; c < ch; c++) mix[i * ch + c] += pcm[i * ch + c] * g;
    }
    writeWav(wav, mix, ch);
  }
  if (!Number.isFinite(voice)) return wav; // a draft without narration
  let { lufs } = loudness(wav);
  // Fixed gain, then a limiter for the peaks: unlike dynamic loudness correction this leaves the planned music levels alone.
  let gain = A.loudness - lufs;
  for (let i = 0; i < 4; i++) {
    ffOk(['-y', '-i', wav, '-af', `volume=${gain.toFixed(2)}dB,aresample=192000,alimiter=limit=${(10 ** ((A.truePeak - 0.7) / 20)).toFixed(4)}:level=false,aresample=${RATE}`, '-c:a', 'pcm_f32le', out]);
    lufs = loudness(out).lufs;
    if (Math.abs(A.loudness - lufs) < 0.2) break;
    gain += A.loudness - lufs;
  }
  return out;
}

// ---- outputs ------------------------------------------------------------------
const stamp = (t) => { const ms = Math.round(t * 1000); const z = (v, n = 2) => String(v).padStart(n, '0'); return `${z(Math.floor(ms / 3600000))}:${z(Math.floor(ms / 60000) % 60)}:${z(Math.floor(ms / 1000) % 60)},${z(ms % 1000, 3)}`; };
const srt = (cues) => cues.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}\n`).join('\n');

function verify(file, tl, silent) {
  const i = probe(file);
  const l = loudness(file);
  const A = STYLE.audio;
  const checks = [
    ['frame size', `${i.width}x${i.height}`, i.width === W && i.height === H],
    ['frame rate', `${i.fps}`, i.fps === FPS],
    ['video format', `${i.codec} ${i.pix}`, i.codec === 'h264' && i.pix === 'yuv420p'],
    ['audio format', i.audio ? `${i.audio.codec} ${i.audio.rate} Hz ${i.audio.layout}` : 'none', !!i.audio && i.audio.codec === 'aac' && i.audio.rate === RATE && i.audio.layout === (A.channels === 1 ? 'mono' : 'stereo')],
    ['length', `${i.duration} s`, Math.abs(i.duration - tl.duration) < 0.2],
  ];
  if (!silent) {
    checks.push(['loudness', `${l.lufs} LUFS`, Math.abs(l.lufs - A.loudness) <= A.loudnessTolerance]);
    checks.push(['true peak', `${l.peak} dBTP`, l.peak <= A.truePeak + 0.3]);
  }
  return checks.map(([name, value, ok]) => ({ name, value, ok }));
}

// YouTube recompresses every upload, so its copy is made for quality instead of size. Everything else is the same.
function useYoutubeSettings() {
  Object.assign(STYLE.video, STYLE.youtube.video);
  Object.assign(STYLE.audio, STYLE.youtube.audio);
  FPS = STYLE.video.fps;
  RATE = STYLE.audio.sampleRate;
}

async function render(file, { draft = false, youtube = false } = {}) {
  const p = loadProject(file);
  if (youtube) useYoutubeSettings(); // after loading: this copy ignores the project's own "fps"
  const warnings = lint(p);
  const missing = loadAudio(p, draft);
  const tl = buildTimeline(p);
  warnings.push(...tl.warnings);

  const infos = {};
  for (const { f } of tl.clips) {
    const info = f.info = probe(p.at(f.file));
    if (!info.width) fail(`${f.file} is not a readable video`);
    if (info.duration && f.to > info.duration + 0.5) warnings.push(`${f.file}: "to" is ${f.to} s but the recording lasts ${info.duration} s; its last picture is held`);
    const old = infos[f.phone];
    if (old && (old.width !== info.width || old.height !== info.height)) fail(`${f.file} is ${info.width}x${info.height}, but phone ${f.phone}'s other recordings are ${old.width}x${old.height}`);
    infos[f.phone] = info;
    for (const t of f.taps) if (t.x < 0 || t.y < 0 || t.x > info.width || t.y > info.height) fail(`${f.file}: tap at ${t.x},${t.y} is outside the ${info.width}x${info.height} screen`);
  }
  for (let i = 1; i <= p.phones; i++) infos[i] = infos[i] || { width: 1080, height: 2400 };
  const boxes = layout(p, infos);

  const outDir = p.at('output');
  fs.mkdirSync(outDir, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(outDir, '.work-'));
  const base = path.join(outDir, p.name + (youtube ? '-youtube' : '') + (draft ? '-draft' : ''));
  const live = [];
  let enc;
  try {
    const wav = mixAudio(p, tl, tmp, warnings);
    const logo = trimmedLogo(await canvasLib.loadImage(path.join(KIT, 'assets', 'logo.png')));
    const main = canvasLib.createCanvas(W, H), g = main.getContext('2d');
    const back = canvasLib.createCanvas(W, H), bg = back.getContext('2d');
    const phones = boxes.map((b) => { const c = canvasLib.createCanvas(b.w, b.h); return { b, c, g: c.getContext('2d'), key: null, shown: false, clip: null }; });
    const cursors = [C.green, C.blue];
    const tapsOf = phones.map((_, i) => tl.taps.filter((t) => t.phone === i + 1).sort((a, b) => a.t - b.t));

    const V = STYLE.video;
    enc = spawn(FFMPEG, ['-hide_banner', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(FPS), '-i', 'pipe:0', '-i', wav,
      '-map', '0:v', '-map', '1:a', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-profile:v', 'high', '-preset', V.preset, '-crf', String(V.crf), '-g', String(FPS * V.keyframeSeconds),
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'aac', '-b:a', STYLE.audio.bitrate, '-ac', String(STYLE.audio.channels), '-ar', String(RATE),
      '-metadata', `title=${p.title}`, '-movflags', '+faststart', '-t', String(tl.duration), base + '.mp4'], { stdio: ['pipe', 'inherit', 'inherit'], windowsHide: true });
    const encDone = new Promise((res) => enc.on('close', res));
    enc.stdin.on('error', () => { /* reported through the exit code */ });

    // Pictured just before each tap: the cursor has settled and the tapped control is still on screen.
    const shots = tl.taps.map((t) => ({ frame: Math.max(0, Math.round((t.t - 0.15) * FPS)), t })).sort((a, b) => a.frame - b.frame);
    const sheet = [];
    const total = Math.round(tl.duration * FPS);
    let backKey = null, lastKey = null, buf = null, said = Date.now();
    for (let n = 0; n < total; n++) {
      const t = n / FPS;
      const seg = tl.segments.find((s) => t < s.end - 1e-9) || tl.segments[tl.segments.length - 1];
      const step = seg.spec.type === 'step';
      const cur = [...seg.sentences].reverse().find((s) => s.start <= t + 1e-9);
      let key = '';
      const speeds = [];
      if (step) for (let i = 0; i < phones.length; i++) {
        const ph = phones[i];
        const clip = tl.clips.filter((c) => c.f.phone === i + 1 && c.start <= t + 1e-9).pop();
        if (clip && clip !== ph.clip) {
          if (ph.reader) ph.reader.close();
          ph.clip = clip; ph.key = null;
          ph.reader = new ClipReader(p.at(clip.f.file), clip.f.info, ph.b.crop, clip.f, ph.b.w, ph.b.h);
          live.push(ph.reader);
        }
        if (ph.reader) {
          const src = sourceTime(ph.clip, t);
          const idx = await ph.reader.at(src);
          const covers = ph.clip.f.covers.filter((c) => src >= (c.from === undefined ? -1 : c.from) && src <= (c.to === undefined ? 1e9 : c.to));
          const fk = `${idx}/${covers.length}`;
          if (fk !== ph.key) {
            const im = ph.g.createImageData(ph.b.w, ph.b.h); im.data.set(ph.reader.frame); ph.g.putImageData(im, 0, 0);
            ph.g.fillStyle = C.cover;
            for (const c of covers) ph.g.fillRect(c.x * ph.b.scale, (c.y - ph.b.crop) * ph.b.scale, c.w * ph.b.scale, c.h * ph.b.scale);
            ph.key = fk; ph.shown = true;
          }
          const piece = [...ph.clip.pieces].reverse().find((q) => q.out <= t + 1e-9);
          speeds[i] = piece && piece.speed > 1 ? piece.speed : 0;
          ph.cur = cursorAt(tapsOf[i], t, { x: ph.clip.f.info.width * 0.5, y: ph.clip.f.info.height * 0.7 });
          key += `|${tl.clips.indexOf(ph.clip)}:${ph.key}:${ph.cur.x.toFixed(1)},${ph.cur.y.toFixed(1)},${ph.cur.ring}:${speeds[i]}`;
        }
      }
      const bk = `${tl.segments.indexOf(seg)}:${cur ? cur.q.id : ''}`;
      if (bk !== backKey) {
        bg.fillStyle = C.background; bg.fillRect(0, 0, W, H);
        if (step) drawPanel(bg, seg, cur && cur.q.caption, tl.clips.length ? boxes : [], logo, cur && cur.q.where); else drawCard(bg, p, seg, logo);
        if (draft) draftMark(bg);
        backKey = bk;
      }
      key = bk + key;
      if (key !== lastKey) {
        g.drawImage(back, 0, 0);
        if (step) phones.forEach((ph, i) => {
          if (!ph.shown) return;
          const { x, y, w, h } = ph.b, r = STYLE.phone.radius;
          g.save(); g.beginPath(); g.roundRect(x, y, w, h, r); g.clip(); g.drawImage(ph.c, x, y); g.restore();
          g.beginPath(); g.roundRect(x - 2, y - 2, w + 4, h + 4, r + 2); g.lineWidth = 4; g.strokeStyle = C.frame; g.stroke();
          if (phones.length === 2) {
            g.font = font(STYLE.text.phoneLabel, true); g.fillStyle = C.navy; g.textAlign = 'center';
            g.fillText((p.phoneLabels || ['Phone 1', 'Phone 2'])[i], x + w / 2, y + h + 48); g.textAlign = 'left';
          }
          if (speeds[i]) {
            g.font = font(24, true); const label = p.words.spedUp, tw = g.measureText(label).width;
            g.fillStyle = C.navy; g.beginPath(); g.roundRect(x + w / 2 - tw / 2 - 18, y + h - 66, tw + 36, 44, 22); g.fill(); g.lineWidth = 3; g.strokeStyle = '#ffffff'; g.stroke();
            g.fillStyle = '#ffffff'; g.fillText(label, x + w / 2 - tw / 2, y + h - 35);
          }
          drawCursor(g, x + ph.cur.x * ph.b.scale, y + (ph.cur.y - ph.b.crop) * ph.b.scale, ph.cur.ring, cursors[i]);
        });
        buf = Buffer.from(main.data());
        lastKey = key;
      }
      while (shots.length && shots[0].frame <= n) {
        const tap = shots.shift().t, b = boxes[tap.phone - 1];
        const c = canvasLib.createCanvas(300, 660), cg = c.getContext('2d');
        cg.fillStyle = '#fff'; cg.fillRect(0, 0, 300, 660);
        const s = Math.min(280 / b.w, 600 / b.h);
        cg.drawImage(main, b.x, b.y, b.w, b.h, 10, 50, b.w * s, b.h * s);
        cg.fillStyle = '#000'; cg.font = font(17); cg.fillText(`${t.toFixed(1)} s  ${tap.after === undefined ? '' : tap.after}`, 10, 22); cg.fillText(tap.where, 10, 42);
        sheet.push(c);
      }
      if (enc.exitCode !== null) break;
      if (!enc.stdin.write(buf)) await Promise.race([new Promise((res) => enc.stdin.once('drain', res)), encDone]);
      if (Date.now() - said > 10000) { console.log(`  ${Math.round((100 * n) / total)}%`); said = Date.now(); }
    }
    enc.stdin.end();
    const code = await encDone;
    if (code !== 0) fail('ffmpeg could not write the video; its message is above');

    fs.writeFileSync(base + '.srt', srt(tl.cues));
    if (sheet.length) {
      const cols = Math.min(6, sheet.length), rows = Math.ceil(sheet.length / cols);
      const c = canvasLib.createCanvas(cols * 300, rows * 660), cg = c.getContext('2d');
      sheet.forEach((s, i) => cg.drawImage(s, (i % cols) * 300, Math.floor(i / cols) * 660));
      fs.writeFileSync(base + '-taps.png', c.toBuffer('image/png'));
    }
    const silent = missing.length === p.segments.reduce((n, s) => n + s.sentences.length, 0);
    const checks = verify(base + '.mp4', tl, silent);
    const megabytes = +(fs.statSync(base + '.mp4').size / 1e6).toFixed(2);
    const report = { video: path.basename(base) + '.mp4', styleVersion: STYLE.version, fps: FPS, website: p.website || STYLE.products[p.product].website, computer: `${process.platform}-${process.arch}`, node: process.version, draft, youtube,
      seconds: +tl.duration.toFixed(2), megabytes, checks, warnings, missingNarration: missing, music: (STYLE.audio.music && p.music) || null };
    fs.writeFileSync(base + '-report.json', JSON.stringify(report, null, 2));
    console.log(`\n${base}.mp4  (${tl.duration.toFixed(1)} s, ${megabytes} MB)`);
    for (const c of checks) console.log(`  ${c.ok ? 'ok  ' : 'FAIL'} ${c.name}: ${c.value}`);
    for (const w of warnings) console.log(`  warning: ${w}`);
    if (p.music && !STYLE.audio.music) console.log('  The music is left out of this small file; only the --youtube copy has it.');
    if (missing.length) console.log(`  draft: ${missing.length} narration file(s) missing, silence used`);
    if (sheet.length) console.log(`  Look at ${path.basename(base)}-taps.png: the cursor must sit on the right control in every picture.`);
    if (checks.some((c) => !c.ok)) process.exitCode = 1;
    return report;
  } finally {
    for (const r of live) r.close();
    if (enc && enc.exitCode === null) enc.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function script(file) {
  const p = loadProject(file);
  const v = STYLE.voice;
  const l = p.localization;
  const voice = !l ? loadVoice() : l.voice ? { name: l.voice.trim(), id: (l.voiceId || '').trim() }
    : { problem: `This video is in ${l.language}. Choose a voice with native pronunciation (see references/localization.md), then put its name in "voice" under "localization".` };
  const who = voice.problem ? '**VOICE NOT SET: do not generate audio yet**' : `voice "${voice.name}" (${voice.id ? `ID ${voice.id}` : 'no ID given: use the one voice with exactly this name; if there is none, or more than one, ask'})`;
  const rows = [`# Narration for "${p.title}"`, '', `${v.service}, ${who}, ${l ? `language ${l.language}, ` : ''}model ${v.model}, speed ${v.speed}. One file per line, no text in square brackets unless it is a deliberate voice direction.`, ''];
  for (const s of p.segments) for (const q of s.sentences) rows.push(`- \`${path.relative(p.dir, audioFile(p, q)).split(path.sep).join('/')}\`: ${q.voice || plain(q.caption)}`);
  const out = p.at(`${p.name}-narration.md`);
  fs.writeFileSync(out, rows.join('\n') + '\n');
  fs.mkdirSync(p.at('audio'), { recursive: true });
  console.log(rows.join('\n') + `\n\nWritten to ${out}`);
  if (voice.problem) { console.error(`\n${voice.problem}`); process.exitCode = 1; }
}

async function inspect(file) {
  if (!file || !fs.existsSync(file)) fail(`Recording not found: ${file}`);
  const info = probe(file);
  if (!info.width) fail(`${file} is not a readable video`);
  const w = 90, h = Math.round((w * info.height) / info.width / 2) * 2, rate = 10;
  const raw = ffOk(['-i', file, '-an', '-vf', `fps=${rate}:start_time=0,scale=${w}:${h},format=gray`, '-f', 'rawvideo', '-']);
  const n = Math.floor(raw.length / (w * h)), changes = [];
  const skip = Math.ceil((h * 0.045)) * w; // the clock in the status bar is not a screen change
  let quiet = true;
  for (let i = 1; i < n; i++) {
    let d = 0;
    for (let k = skip; k < w * h; k++) if (Math.abs(raw[i * w * h + k] - raw[(i - 1) * w * h + k]) > 24) d++;
    const moving = d / (w * h) > 0.01;
    if (moving && quiet) changes.push(i / rate);
    quiet = !moving;
  }
  console.log(`${path.basename(file)}: ${info.width}x${info.height}, ${info.duration} s`);
  console.log(`The screen starts changing at (s, to about 0.1): ${changes.join(', ') || 'never'}`);
  console.log('A tap comes just before the change it causes, usually 0.1 to 0.3 s.');
  const step = Math.max(0.5, Math.ceil((n / rate / 40) * 2) / 2), cols = 10;
  const count = Math.ceil(n / rate / step), tw = 200, th = Math.round((tw * info.height) / info.width / 2) * 2;
  const frames = ffOk(['-i', file, '-an', '-vf', `fps=${rate}:start_time=0,select='not(mod(n\\,${Math.round(step * rate)}))',scale=${tw}:${th},format=rgba`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-']);
  const c = canvasLib.createCanvas(cols * (tw + 8), Math.ceil(count / cols) * (th + 34)), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.font = font(20, true);
  for (let i = 0; (i + 1) * tw * th * 4 <= frames.length; i++) {
    const x = (i % cols) * (tw + 8), y = Math.floor(i / cols) * (th + 34);
    const im = g.createImageData(tw, th); im.data.set(frames.subarray(i * tw * th * 4, (i + 1) * tw * th * 4)); g.putImageData(im, x, y + 28);
    g.fillStyle = '#000'; g.fillText(`${(i * step).toFixed(1)} s`, x + 4, y + 21);
  }
  const out = file.replace(/\.\w+$/, '') + '-sheet.png';
  fs.writeFileSync(out, c.toBuffer('image/png'));
  console.log(`Contact sheet, one picture every ${step} s: ${out}`);
}

function doctor() {
  let bad = 0;
  const line = (ok, what, fix) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FIX '} ${what}${ok ? '' : `\n     ${fix}`}`); };
  line(+process.versions.node.split('.')[0] >= 20, `Node ${process.version} on ${process.platform}-${process.arch}`, 'Install the LTS version from https://nodejs.org');
  let tools = null;
  try { loadTools(); } catch (e) { tools = e.message; }
  line(!tools, 'renderer packages (canvas, ffmpeg)', tools);
  if (!tools) {
    const v = ff(['-version']);
    line(v.status === 0, v.out.toString().split('\n')[0], 'ffmpeg does not start on this computer');
    line(/libx264/.test(ff(['-encoders']).out.toString()), 'H.264 encoder', 'This ffmpeg has no libx264; delete node_modules and run "npm ci"');
  }
  const exe = process.platform === 'win32' ? '.exe' : '';
  for (const [name, arg] of [['adb', 'version'], ['scrcpy', '--version']]) {
    const near = [KIT, path.join(KIT, 'scrcpy')].map((d) => path.join(d, name + exe)).find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
    const r = spawnSync(near || name, [arg], { windowsHide: true, timeout: 20000 });
    line(!r.error && r.status === 0, `${name}${r.stdout ? ': ' + r.stdout.toString().split(/\r?\n/)[0] : ''}`, 'Needed only to record a phone. See references/setup.md');
  }
  const voice = loadVoice();
  line(!voice.problem, `narration voice${voice.problem ? '' : ': ' + voice.name}`, `Needed only for narration. ${voice.problem}`);
  console.log(bad ? `\n${bad} thing(s) to fix.` : '\nThis computer is ready.');
  if (bad) process.exitCode = 1;
}

async function main() {
  const [cmd, file, ...rest] = process.argv.slice(2);
  if (cmd === 'doctor') return doctor();
  if (cmd === 'script' && file) return script(file);
  if (cmd === 'inspect' && file) { loadTools(); return inspect(file); }
  if (cmd === 'render' && file) { loadTools();
    const unknown = rest.filter((a) => a !== '--draft' && a !== '--youtube');
    if (unknown.length) fail(`Unknown option: ${unknown.join(' ')}. The options are --draft and --youtube.`);
    await render(file, { draft: rest.includes('--draft'), youtube: rest.includes('--youtube') });
    return;
  }
  console.log('Usage: node studio.js doctor | inspect <recording> | script <video.json> | render <video.json> [--draft] [--youtube]');
  process.exitCode = 2;
}
if (require.main === module) main().catch((e) => { console.error(e instanceof UserError ? `\n${e.message}` : e); process.exit(1); });
module.exports = { loadTools, loadVoice, font, parseMarkup, plain, buildTimeline, sourceTime, cursorAt, srt, stamp, musicCurve, loadMusic, STYLE };
