'use strict';
// Runs without a phone: node --test test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const ffmpeg = require('ffmpeg-static');
const studio = require('./studio.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adfa video ')); // the space is deliberate
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const run = (args) => { const r = spawnSync(ffmpeg, ['-v', 'error', '-y', ...args], { maxBuffer: 1 << 28 }); assert.equal(r.status, 0, r.stderr.toString()); return r.stdout; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// A 1080x2400 "phone" that turns from grey to red at `tap` seconds, with a variable frame rate like scrcpy's.
function recording(name, tap, len) {
  const f = path.join(tmp, name);
  run(['-f', 'lavfi', '-i', `color=c=gray:s=1080x2400:r=60:d=${len}`, '-vf', `drawbox=c=red:t=fill:enable='gte(t,${tap})',select='not(mod(n,7))+eq(n,${tap * 60})'`,
    '-fps_mode', 'vfr', '-c:v', 'libx264', '-preset', 'ultrafast', f]);
  return name;
}
function voice(name, len, volume = 0.6) {
  fs.mkdirSync(path.join(tmp, 'audio'), { recursive: true });
  run(['-f', 'lavfi', '-i', `sine=f=220:d=${len}`, '-af', `tremolo=f=4:d=0.8,volume=${volume}`, path.join(tmp, 'audio', name)]);
}
function pixel(video, t, x, y) {
  return [...run(['-i', video, '-vf', `crop=2:2:${x}:${y},fps=100:round=up,trim=start=${t},scale=1:1,format=rgb24`, '-frames:v', '1', '-f', 'rawvideo', '-'])];
}
const isRed = ([r, g]) => r > 180 && g < 80;

test('captions: markup is parsed and stripped', () => {
  assert.equal(studio.plain('Tap **Save**, then read __Done__.'), 'Tap Save, then read Done.');
  assert.deepEqual(studio.parseMarkup('a **b**')[1], { text: 'b', bold: true });
  assert.equal(studio.stamp(3661.0605), '01:01:01,061');
});

test('voice: the private settings file is checked, and holds no keys', () => {
  const f = path.join(tmp, 'voice.local.json');
  assert.match(studio.loadVoice(f).problem, /missing/);
  const put = (text) => { fs.writeFileSync(f, text); return studio.loadVoice(f); };
  assert.deepEqual(put('\uFEFF{"name":"Test voice","id":"abc123"}'), { name: 'Test voice', id: 'abc123' }); // Notepad adds the first character
  for (const id of ['', ',"id":""', ',"id":null', ',"id":"<optional: voice ID in ElevenLabs>"']) assert.deepEqual(put(`{"name":"Test voice"${id}}`), { name: 'Test voice', id: '' });
  assert.match(put('{"name":"Test voice","id":123}').problem, /must be text/);
  assert.match(put('{"id":"abc123"}').problem, /no "name"/);
  assert.match(put('{"name":"a","id":"b","apiKey":"sk_1"}').problem, /remove: apiKey/);
  assert.ok(!put('{"name":"a","id":"b","apiKey":"sk_1"}').problem.includes('sk_1'));
  assert.match(put(fs.readFileSync(path.join(__dirname, 'voice.local.example.json'), 'utf8')).problem, /no "name"/);
});

test('fonts: bold and regular are different', () => {
  studio.loadTools();
  const g = require('@napi-rs/canvas').createCanvas(10, 10).getContext('2d');
  const width = (bold) => { g.font = studio.font(40, bold); return g.measureText('Create project').width; };
  assert.ok(width(true) > width(false) * 1.03, `${width(true)} / ${width(false)}`);
});

test('render: the tap lands just after its name, and the file meets the house settings', () => {
  recording('take.mkv', 1, 4);
  voice('01-1.wav', 2); voice('02-1.wav', 4); voice('02-2.wav', 2); voice('03-1.wav', 1.5);
  fs.writeFileSync(path.join(tmp, 'demo.json'), JSON.stringify({
    product: 'cogo', title: 'Test Video', subtitle: 'A Test',
    segments: [
      { type: 'title', sentences: [{ caption: 'Welcome to this test.' }] },
      { type: 'step', label: 'Step 1 of 1', title: 'Open a Project', sentences: [
        { caption: 'Now tap **Open project**.', footage: { file: 'take.mkv', from: 0, to: 2.5, taps: [{ at: 1, x: 540, y: 1200, after: 3 }] } },
        { caption: 'The picture stays here.' }] },
      { type: 'closing', sentences: [{ caption: 'Thanks for watching!' }] },
    ],
  }));
  const r = spawnSync(process.execPath, [path.join(__dirname, 'studio.js'), 'render', path.join(tmp, 'demo.json')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = path.join(tmp, 'output', 'demo.mp4');
  const report = JSON.parse(fs.readFileSync(path.join(tmp, 'output', 'demo-report.json'), 'utf8'));
  assert.ok(report.checks.every((c) => c.ok), JSON.stringify(report.checks));

  // Title: 0.5 lead + 2.0 voice + 3.0 pause. Then 0.5 lead, 3 s to the cue, 0.15 s to the tap.
  const tap = 5.5 + 0.5 + 3 + 0.15;
  const x = 1400, y = 900;
  assert.ok(!isRed(pixel(out, tap - 0.12, x, y)), 'the screen changed before the tap');
  assert.ok(isRed(pixel(out, tap + 0.2, x, y)), 'the screen had not changed after the tap');
  assert.ok(pixel(out, 1, 20, 20).every((v) => v >= 254), `the background is not white: ${pixel(out, 1, 20, 20)}`);
  const cues = fs.readFileSync(path.join(tmp, 'output', 'demo.srt'), 'utf8');
  assert.match(cues, /2\n00:00:06,0\d\d --> 00:00:\d\d,\d+\nNow tap Open project\./);
  assert.ok(fs.existsSync(path.join(tmp, 'output', 'demo-taps.png')));
});

test('localization: the renderer\'s own words and the voice change with the language', () => {
  recording('lang.mkv', 1, 4);
  const p = path.join(tmp, 'lang.json');
  const go = (cmd, localization, ...args) => {
    fs.writeFileSync(p, JSON.stringify({ product: 'cogo', title: 'T', subtitle: 'S', localization, segments: [
      { type: 'step', title: 'T', sentences: [{ caption: 'Ketuk **Go**.', footage: { file: 'lang.mkv', from: 0, to: 3, speed: 2 } }] }, { type: 'closing' }] }));
    const r = spawnSync(process.execPath, [path.join(__dirname, 'studio.js'), cmd, p, ...args], { encoding: 'utf8' });
    return { status: r.status, text: r.stdout + r.stderr };
  };
  const words = { thanks: 'Terima kasih telah menonton!', learnMore: 'Pelajari lebih lanjut di', spedUp: 'Dipercepat' };
  const id = { language: 'Indonesian', words };

  const unset = go('script', id);
  assert.equal(unset.status, 1);
  assert.match(unset.text, /VOICE NOT SET[^]*native pronunciation/);
  const set = go('script', { ...id, voice: 'Suara Uji' });
  assert.equal(set.status, 0, set.text);
  assert.match(set.text, /voice "Suara Uji" \(no ID given[^]*language Indonesian/);
  const bad = go('script', { language: 'Indonesian', words: { thanks: 'x' } });
  assert.match(bad.text, /needs "learnMore"[^]*needs "spedUp"/);

  // The same video with one word changed: only the frame that shows that word may differ.
  const frames = (w) => {
    const r = go('render', { language: 'Indonesian', words: { ...words, ...w } }, '--draft');
    assert.equal(r.status, 0, r.text);
    const out = path.join(tmp, 'output', 'lang-draft.mp4');
    const seconds = JSON.parse(fs.readFileSync(path.join(tmp, 'output', 'lang-draft-report.json'), 'utf8')).seconds;
    return [1.2, seconds - 0.5].map((t) => run(['-i', out, '-vf', `trim=start=${t},format=gray`, '-frames:v', '1', '-f', 'rawvideo', '-']));
  };
  const differs = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 60) n++; return n > 100; };
  const [step, card] = frames({});
  const [stepS, cardS] = frames({ spedUp: 'Sped up' });
  assert.deepEqual([differs(step, stepS), differs(card, cardS)], [true, false]);
  const [stepT, cardT] = frames({ thanks: 'Thanks for watching!' });
  assert.deepEqual([differs(step, stepT), differs(card, cardT)], [false, true]);
  const [, cardL] = frames({ learnMore: 'Learn more at' });
  assert.ok(differs(card, cardL));
});

test('render: a project can set its own frame rate and website', () => {
  recording('fps.mkv', 1, 3);
  const p = path.join(tmp, 'fps.json');
  const go = (extra) => {
    fs.writeFileSync(p, JSON.stringify({ product: 'cogo', title: 'T', subtitle: 'S', ...extra, segments: [
      { type: 'step', title: 'T', sentences: [{ caption: 'Tap **Go**.', footage: { file: 'fps.mkv', from: 0, to: 2, taps: [{ at: 1, x: 540, y: 1200 }] } }] }, { type: 'closing' }] }));
    const r = spawnSync(process.execPath, [path.join(__dirname, 'studio.js'), 'render', p, '--draft'], { encoding: 'utf8' });
    return { r, report: () => JSON.parse(fs.readFileSync(path.join(tmp, 'output', 'fps-draft-report.json'), 'utf8')) };
  };
  const a = go({ fps: 30, website: 'example.org/learn' });
  assert.equal(a.r.status, 0, a.r.stdout + a.r.stderr);
  assert.equal(a.report().checks.find((c) => c.name === 'frame rate').value, '30');
  assert.equal(a.report().website, 'example.org/learn');
  const out = path.join(tmp, 'output', 'fps-draft.mp4');
  assert.ok(!isRed(pixel(out, 0.9, 1400, 900)) && isRed(pixel(out, 1.1, 1400, 900)), 'the tap moved when the frame rate changed');
  const closing = () => run(['-i', out, '-vf', 'trim=start=6.5,crop=1000:120:460:790,format=gray', '-frames:v', '1', '-f', 'rawvideo', '-']);
  go({ website: 'example.org/learn' });
  const custom = closing();
  const b = go({});
  assert.equal(b.report().fps, 7);
  assert.equal(b.report().website, 'appdevforall.org');
  const standard = closing();
  const changed = custom.filter((v, i) => Math.abs(v - standard[i]) > 100).length; // text, not encoding noise
  assert.ok(changed > 500, `the website on the closing card did not change (${changed} pixels)`);
  assert.match(go({ fps: 31 }).r.stderr, /"fps" must be one of: 7, 10, 15, 30/);
});

test('render: --youtube makes a separate higher-quality copy', () => {
  recording('yt.mkv', 1, 2);
  const p = path.join(tmp, 'yt.json');
  fs.writeFileSync(p, JSON.stringify({ product: 'cogo', title: 'T', subtitle: 'S', fps: 10, segments: [
    { type: 'step', title: 'T', sentences: [{ caption: 'Go.', audio: 'audio/yt.wav', footage: { file: 'yt.mkv', from: 0, to: 2 } }] }, { type: 'closing' }] }));
  voice('yt.wav', 1);
  const go = (...flags) => spawnSync(process.execPath, [path.join(__dirname, 'studio.js'), 'render', p, ...flags], { encoding: 'utf8' });
  const report = (n) => JSON.parse(fs.readFileSync(path.join(tmp, 'output', `${n}-report.json`), 'utf8'));
  const value = (n, c) => report(n).checks.find((x) => x.name === c).value;
  for (const flags of [[], ['--youtube']]) { const r = go(...flags); assert.equal(r.status, 0, r.stdout + r.stderr); }
  assert.equal(value('yt', 'frame rate'), '10');
  assert.match(value('yt', 'audio format'), /24000 Hz mono/);
  assert.equal(value('yt-youtube', 'frame rate'), '30');
  assert.match(value('yt-youtube', 'audio format'), /48000 Hz stereo/);
  assert.ok(report('yt-youtube').megabytes > report('yt').megabytes);
  assert.ok(fs.existsSync(path.join(tmp, 'output', 'yt-youtube.srt')));
  assert.match(go('--youtub').stderr, /Unknown option: --youtub/);
});

// A stereo "track" shorter than the video: 300 Hz in the middle, 600 Hz on the left, 900 Hz on the right.
function music(name, left = 'sin(1885*t)+sin(3770*t)', right = 'sin(1885*t)+sin(5655*t)') {
  run(['-f', 'lavfi', '-i', `aevalsrc='0.2*(${left})|0.2*(${right})':s=48000:d=5`, path.join(tmp, name)]);
  return { file: name, source: 'generated', downloaded: '2026-12-22' };
}

test('render: music is only in the --youtube copy, beside the voice and down before each line', () => {
  const p = path.join(tmp, 'bed.json');
  for (const n of ['a', 'b', 'c']) voice(`bed-${n}.wav`, 2, 0.1); // quiet: the distance must not depend on the recording level
  const say = (n) => ({ caption: 'Go.', audio: `audio/bed-${n}.wav` });
  fs.writeFileSync(p, JSON.stringify({ product: 'cogo', title: 'T', subtitle: 'S', music: music('bed.wav'), segments: [
    { type: 'title', sentences: [say('a')] }, { type: 'step', title: 'T', sentences: [say('b'), say('c')] }, { type: 'closing' }] }));
  const go = (...flags) => {
    const r = spawnSync(process.execPath, [path.join(__dirname, 'studio.js'), 'render', p, ...flags], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const name = path.join(tmp, 'output', flags.length ? 'bed-youtube' : 'bed');
    const raw = run(['-i', `${name}.mp4`, '-map', '0:a', '-ac', '2', '-ar', '48000', '-f', 'f32le', '-']);
    const pcm = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
    // Strength of one tone between two times; left and right are weighted by l and r.
    const tone = (hz, from, to, l, r2) => {
      let re = 0, im = 0, w = 0;
      const a = Math.round(from * 48000), b = Math.round(to * 48000);
      for (let i = a; i < b; i++) {
        const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - a)) / (b - a)), v = h * (l * pcm[2 * i] + r2 * pcm[2 * i + 1]), x = (2 * Math.PI * hz * i) / 48000;
        re += v * Math.cos(x); im += v * Math.sin(x); w += h;
      }
      return (2 * Math.hypot(re, im)) / w;
    };
    const power = (from, to) => { let s = 0; const a = Math.round(from * 48000) * 2, b = Math.round(to * 48000) * 2; for (let i = a; i < b; i++) s += pcm[i] ** 2; return (2 * s) / (b - a); };
    return { r, tone, power, report: JSON.parse(fs.readFileSync(`${name}-report.json`, 'utf8')) };
  };
  const db = (x) => 20 * Math.log10(x);

  const small = go();
  assert.ok(db(small.tone(600, 1, 2, 1, 0) / small.tone(220, 1, 2, 1, 0)) < -50, 'the small file has music');
  assert.match(small.r.stdout, /music is left out/);
  assert.equal(small.report.music, null);

  // Lines at 0.5-2.5, 6-8 and 8.7-10.7 s.
  const yt = go('--youtube');
  assert.equal(yt.report.music.file, 'bed.wav');
  assert.deepEqual(yt.report.warnings, []);
  assert.ok(db(yt.tone(220, 6.5, 7.5, 1, -1) / yt.tone(220, 6.5, 7.5, 1, 1)) < -40, 'the voice is not in the center');
  const left = (from, to) => db(yt.tone(600, from, to, 1, 0));
  const under = left(6.5, 7.5);
  assert.ok(Math.abs(left(5.95, 6.15) - under) < 1, 'the music was not down when the line started');
  assert.ok(Math.abs(left(8.1, 8.6) - under) < 1, 'the music rose in a short gap');
  assert.ok(Math.abs(left(4, 5.4) - under - 9) < 1, `the music rose ${left(4, 5.4) - under} dB in a long gap`);
  assert.ok(Math.abs(db(yt.tone(300, 4, 5.4, 0.5, 0.5) / yt.tone(600, 4, 5.4, 1, 0)) - db(0.5 / 0.75)) < 1, 'the middle of the music was not turned down');
  const bed = [300, 600, 900].reduce((s, hz) => s + (yt.tone(hz, 6.5, 7.5, 1, 0) ** 2 + yt.tone(hz, 6.5, 7.5, 0, 1) ** 2) / 2, 0);
  const distance = 10 * Math.log10(yt.power(6.5, 7.5) / bed);
  assert.ok(Math.abs(distance - 20) < 2, `the music is ${distance} dB under the voice`);
});

test('music: tracks that cannot be kept apart from the voice are reported', () => {
  studio.loadTools();
  const problem = (track) => { const w = []; studio.loadMusic({ music: track, at: (f) => path.join(tmp, f) }, { duration: 2 }, studio.STYLE.youtube.audio.music, w); return w.join(); };
  assert.equal(problem(music('wide.wav')), '');
  assert.match(problem(music('mono.wav', 'sin(1885*t)', 'sin(1885*t)')), /mono or nearly so/);
  assert.match(problem(music('phase.wav', 'sin(1885*t)', '-sin(1885*t)')), /against each other/);
});

test('render: missing narration and bad project files are refused with a clear message', () => {
  const p = path.join(tmp, 'bad.json');
  const go = (obj) => { fs.writeFileSync(p, JSON.stringify(obj)); return spawnSync(process.execPath, [path.join(__dirname, 'studio.js'), 'render', p], { encoding: 'utf8' }); };
  const base = { product: 'k2go', title: 'T', subtitle: 'S' };
  let r = go({ ...base, segments: [{ type: 'title' }, { type: 'closing', sentences: [{ caption: 'x', audio: 'audio/nope.mp3' }] }] });
  assert.equal(r.status, 1); assert.match(r.stderr, /Narration is missing/);
  r = go({ ...base, music: { file: 'music.wav' }, segments: [{ type: 'step', sentences: [{ caption: 'x', footage: { file: 'gone.mkv', from: 2, to: 1 } }] }] });
  assert.equal(r.status, 1); assert.match(r.stderr, /proof of the license/); assert.match(r.stderr, /recording not found/); assert.match(r.stderr, /to > from/);
});

test('timeline: slow footage delays the voice instead of speeding up', () => {
  const pcm = new Float32Array(2 * studio.STYLE.audio.sampleRate);
  const q = { id: 'a', where: 'here', caption: 'Tap **Go**.', pcm, speechStart: 0, speechEnd: 2, footage: [{ phone: 1, speed: 1, from: 0, to: 6, taps: [{ at: 5, x: 1, y: 1, after: 1 }] }] };
  const tl = studio.buildTimeline({ segments: [{ type: 'step', sentences: [q] }] });
  const at = tl.segments[0].sentences[0].audioAt;
  assert.ok(Math.abs(tl.taps[0].t - (at + 1.15)) < 1e-6);
  assert.ok(Math.abs(studio.sourceTime(tl.clips[0], tl.taps[0].t) - 5) < 1e-6);
});

// ---- bridge ---------------------------------------------------------------------
async function bridge(t, commands, fakes) {
  const dir = fs.mkdtempSync(path.join(tmp, 'work folder '));
  fs.copyFileSync(path.join(__dirname, 'phone_bridge.js'), path.join(dir, 'phone_bridge.js'));
  if (fakes) for (const [n, body] of Object.entries(fakes)) fs.writeFileSync(path.join(dir, n), body, { mode: 0o755 });
  fs.mkdirSync(path.join(dir, 'bridge', 'commands'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'bridge', 'devices.json'), '{"a":"SER1","b":"SER2"}');
  const child = spawn(process.execPath, ['phone_bridge.js'], { cwd: dir, stdio: 'pipe' });
  t.after(() => child.kill());
  const results = [];
  for (const [i, c] of commands.entries()) {
    fs.writeFileSync(path.join(dir, 'bridge', 'commands', `c${i}.json`), JSON.stringify(c));
    const f = path.join(dir, 'bridge', 'results', `c${i}.json`);
    for (let k = 0; k < 150 && !fs.existsSync(f); k++) await wait(100);
    assert.ok(fs.existsSync(f), `no result for command ${i}`);
    results.push(JSON.parse(fs.readFileSync(f, 'utf8')));
  }
  await wait(200);
  const read = (d) => fs.readdirSync(d, { withFileTypes: true }).map((e) => (e.isDirectory() ? read(path.join(d, e.name)) : fs.readFileSync(path.join(d, e.name), 'utf8'))).join('\n');
  return { dir, results, everything: read(path.join(dir, 'bridge')) };
}

test('bridge: starts on this system, rejects unknown actions, never stores typed text', async (t) => {
  const { results, everything } = await bridge(t, [
    { actions: [{ do: 'shell', cmd: 'rm' }] },
    { auto_screenshot: false, actions: [{ do: 'text', value: 'hunter2secret', device: 'a' }] },
  ]);
  assert.match(results[0].error, /unknown action/);
  assert.equal(results[1].ok, false); // no such phone here
  assert.ok(!everything.includes('hunter2secret'));
  assert.match(everything, /<13 characters>/);
});

// Stand-ins for the two tools, with two phones connected.
const FAKE_ADB = '#!/bin/sh\necho "$@" >> "$(dirname "$0")/adb.txt"\ncase "$*" in devices) printf "List\\nSER1\\tdevice\\nSER2\\tdevice\\n";; *nope*) echo "Error: Activity class does not exist.";; esac\n';
const FAKE_SCRCPY = '#!/bin/sh\nfor a; do case "$a" in --record=*) f="${a#--record=}";; --version) echo scrcpy 0; exit;; esac; done\necho start > "$f"\ntrap \'echo closed >> "$f"; exit 0\' INT\nwhile :; do sleep 0.1; done\n';

// Claude Code on the person's computer: one command file, one run, no bridge window.
function direct(fakes = {}) {
  const dir = fs.mkdtempSync(path.join(tmp, 'direct folder '));
  fs.copyFileSync(path.join(__dirname, 'phone_bridge.js'), path.join(dir, 'phone_bridge.js'));
  for (const [n, body] of Object.entries(fakes)) fs.writeFileSync(path.join(dir, n), body, { mode: 0o755 });
  fs.mkdirSync(path.join(dir, 'bridge', 'direct'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'bridge', 'devices.json'), '{"a":"SER1","b":"SER2"}');
  const go = (id, command) => {
    if (command) fs.writeFileSync(path.join(dir, 'bridge', 'direct', `${id}.json`), JSON.stringify(command));
    const r = spawnSync(process.execPath, ['phone_bridge.js', 'run', id], { cwd: dir, encoding: 'utf8', timeout: 60000 });
    return { status: r.status, out: JSON.parse(r.stdout) };
  };
  return { dir, go };
}

test('direct: runs one command file, rejects unknown actions, never stores typed text', () => {
  const { dir, go } = direct();
  const bad = go('d1', { actions: [{ do: 'shell', cmd: 'rm' }] });
  assert.equal(bad.status, 1);
  assert.match(bad.out.error, /unknown action/);
  const good = go('d2', { auto_screenshot: false, actions: [{ do: 'wait', ms: 1 }] });
  assert.equal(good.status, 0, JSON.stringify(good.out));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'bridge', 'results', 'd2.json'), 'utf8')), good.out);
  assert.equal(go('d3', { auto_screenshot: false, actions: [{ do: 'text', value: 'hunter2secret', device: 'a' }] }).status, 1); // no such phone here
  assert.match(go('d4').out.error, /does not exist/);
  assert.match(go('../d2').out.error, /Usage/);
  const done = path.join(dir, 'bridge', 'commands', 'done');
  const kept = [...fs.readdirSync(done).map((f) => path.join(done, f)), path.join(dir, 'bridge', 'log.txt')].map((f) => fs.readFileSync(f, 'utf8')).join('');
  assert.match(kept, /<13 characters>/);
  assert.ok(!kept.includes('hunter2secret'));
  assert.deepEqual(fs.readdirSync(path.join(dir, 'bridge', 'direct')), []);
});

test('direct: records in one file, and never leaves a recording running', { skip: process.platform === 'win32' && 'the stand-in tools are shell scripts' }, () => {
  const { dir, go } = direct({ adb: FAKE_ADB, scrcpy: FAKE_SCRCPY });
  const closed = (r) => assert.match(fs.readFileSync(path.join(dir, r.file), 'utf8'), /closed/);
  const start = { do: 'record_start', name: 'take' };
  const whole = go('r1', { auto_screenshot: false, device: 'a', actions: [start, { do: 'tap', x: 5, y: 6 }, { do: 'record_stop' }] });
  assert.equal(whole.status, 0, JSON.stringify(whole.out));
  closed(whole.out.results[2]);
  assert.match(fs.readFileSync(path.join(dir, 'adb.txt'), 'utf8'), /-s SER1 shell input tap 5 6/);
  const open = go('r2', { auto_screenshot: false, device: 'b', actions: [start] });
  assert.equal(open.status, 1);
  assert.match(open.out.error, /still running/);
  closed(open.out.stopped[0]);
});

test('bridge: two phones, explicit launcher, record and stop one', { skip: process.platform === 'win32' && 'the stand-in tools are shell scripts' }, async (t) => {
  const { dir, results, everything } = await bridge(t, [
    { auto_screenshot: false, actions: [{ do: 'launch_app', package: 'org.appdevforall.codeonthego', device: 'a' }, { do: 'text', value: 'my secret', device: 'b' }, { do: 'record_start_all', name: 'take' }] },
    { auto_screenshot: false, device: 'a', actions: [{ do: 'record_stop' }] },
    { auto_screenshot: false, actions: [{ do: 'record_stop', device: 'b' }] },
    { auto_screenshot: false, device: 'a', actions: [{ do: 'launch_app', package: 'org.nope', activity: '.X' }] },
    { auto_screenshot: false, actions: [{ do: 'tap', x: 1, y: 1 }] },
  ], { adb: FAKE_ADB, scrcpy: FAKE_SCRCPY });
  assert.ok(results[0].ok, JSON.stringify(results[0]));
  const calls = fs.readFileSync(path.join(dir, 'adb.txt'), 'utf8');
  assert.match(calls, /-s SER1 shell am start -n org\.appdevforall\.codeonthego\/\.activities\.SplashActivity/);
  assert.match(calls, /-s SER2 shell input text my%ssecret/);
  assert.equal(results[1].results[0].device, 'a');
  assert.equal(results[2].results[0].device, 'b'); // still running after phone a was stopped
  for (const r of [results[1], results[2]]) assert.match(fs.readFileSync(path.join(dir, r.results[0].file), 'utf8'), /closed/); // finalized, not killed
  assert.match(results[3].results[0].error, /does not exist/);
  assert.match(results[4].results[0].error, /More than one phone/);
  assert.ok(!everything.includes('my secret'));
});
