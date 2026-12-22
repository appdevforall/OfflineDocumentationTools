'use strict';
/*
 * phone_bridge.js - runs a fixed list of actions on one or two Android phones for Claude.
 * Works on Windows, macOS and Linux, in two ways that share all the code:
 *
 *   node phone_bridge.js            the bridge: watches bridge/commands/, for a Claude that cannot reach the phone itself
 *   node phone_bridge.js run <id>   direct: runs bridge/direct/<id>.json once, prints the result and exits,
 *                                   for Claude Code on the computer the phone is plugged into
 *
 * - No network code and no third-party packages: Node built-ins only. (adb itself talks to its own local server.)
 * - Runs only the actions listed in ACTIONS; anything else is rejected.
 * - Reads command files, writes results and screenshots to bridge/results/
 *   and recordings to recordings/, and logs every action to bridge/log.txt. Typed text is never logged.
 * - Start the bridge with start_bridge.bat, start_bridge.command or start_bridge.sh. Ctrl+C stops it.
 *
 * bridge/devices.json maps short names to phone serials, for example
 *     { "phone1": "<serial>", "phone2": "<serial>" }
 * An action, or the whole command file, may carry "device": "<name>". With one phone connected no name is
 * needed. With two, an action without a name fails, except record_stop, which then stops every recording.
 * The full command protocol is in the skill's references/bridge.md.
 */
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');

const ROOT = __dirname; // the work folder: everything this script reads or writes is in it
const BRIDGE = path.join(ROOT, 'bridge');
const CMD_DIR = path.join(BRIDGE, 'commands');
const DIRECT_DIR = path.join(BRIDGE, 'direct'); // not CMD_DIR, so that a running bridge never takes these files
const DONE_DIR = path.join(CMD_DIR, 'done');
const RES_DIR = path.join(BRIDGE, 'results');
const REC_DIR = path.join(ROOT, 'recordings');
const LOG_FILE = path.join(BRIDGE, 'log.txt');
const DEVICES_FILE = path.join(BRIDGE, 'devices.json');
const WIN = process.platform === 'win32';
// A copy beside this script or in a scrcpy folder wins over the one on PATH.
function tool(name) {
  const exe = WIN ? name + '.exe' : name;
  for (const dir of [ROOT, path.join(ROOT, 'scrcpy')]) {
    const p = path.join(dir, exe);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }
  return name;
}
const ADB = tool('adb');
const SCRCPY = tool('scrcpy');
const INSTALL_HINT = {
  win32: 'Download the Windows scrcpy zip from https://github.com/Genymobile/scrcpy/releases and unzip it into this folder (it includes adb).',
  darwin: 'Run: brew install scrcpy && brew install --cask android-platform-tools',
  linux: 'Install adb from your package manager (Debian/Ubuntu: sudo apt install adb), and scrcpy from https://github.com/Genymobile/scrcpy/blob/master/doc/linux.md',
}[process.platform] || 'Install adb and scrcpy and put them on PATH.';

const MAX_ACTIONS_PER_FILE = 60;
const POLL_MS = 300;

for (const d of [BRIDGE, CMD_DIR, DIRECT_DIR, DONE_DIR, RES_DIR, REC_DIR]) fs.mkdirSync(d, { recursive: true });

const DIRECT = process.argv[2] === 'run';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function log(msg) {
  const line = new Date().toISOString() + '  ' + msg;
  if (!DIRECT) console.log(line); // direct mode prints only the result
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch (_) { /* ignore */ }
}

// Typed text can hold passwords, so it is kept out of the log and out of commands/done.
function redact(a) {
  if (!a || typeof a !== 'object' || (a.do !== 'text' && a.do !== 'type_slow')) return a;
  const out = { ...a };
  for (const k of ['value', 'text']) if (out[k] !== undefined) out[k] = `<${String(out[k]).length} characters>`;
  return out;
}
function archive(full, id, cmd) {
  const done = path.join(DONE_DIR, `${id}_${Date.now()}.json`);
  const safe = cmd && Array.isArray(cmd.actions) ? { ...cmd, actions: cmd.actions.map(redact) } : { note: 'unreadable command file, content not kept' };
  fs.writeFileSync(done, JSON.stringify(safe, null, 2));
  fs.unlinkSync(full);
}

function run(file, args, timeout = 30000) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout, windowsHide: true },
      (err, stdout, stderr) => {
        if (err && err.code === 'ENOENT') return reject(new Error(`${path.basename(file)} was not found. ${INSTALL_HINT}`));
        if (err) {
          const detail = (stderr && stderr.length ? stderr.toString() : '') || err.message;
          return reject(new Error(detail.trim()));
        }
        resolve(stdout);
      });
  });
}

// ---- input validation -------------------------------------------------------
function int(v, min, max, name) {
  if (!Number.isInteger(v) || v < min || v > max) throw new Error(`${name} must be an integer from ${min} to ${max}`);
  return v;
}
const TEXT_OK = /^[A-Za-z0-9 .,_\-:\/@+=]{1,200}$/; // safe for `adb shell input text`
const PKG_OK = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;
const ACTIVITY_OK = /^\.?[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*$/;
const NAME_OK = /^[A-Za-z0-9_-]{1,40}$/;
const ALIAS_OK = /^[A-Za-z0-9_-]{1,20}$/;
const SERIAL_OK = /^[A-Za-z0-9._:-]{1,64}$/;
const KEYS = {
  HOME: 'KEYCODE_HOME', BACK: 'KEYCODE_BACK', ENTER: 'KEYCODE_ENTER', DEL: 'KEYCODE_DEL',
  TAB: 'KEYCODE_TAB', APP_SWITCH: 'KEYCODE_APP_SWITCH', WAKEUP: 'KEYCODE_WAKEUP',
};
// Explicit launchers: debug builds add a second launcher (LeakCanary), which a plain launcher intent can open instead.
const LAUNCHERS = {
  'org.appdevforall.codeonthego': '.activities.SplashActivity',
  'org.appdevforall.k2go': '.SplashActivity',
};
const MACRO_SIZE = '1080x2400';

// ---- devices ----------------------------------------------------------------
function loadAliases() {
  let raw;
  try { raw = fs.readFileSync(DEVICES_FILE, 'utf8'); } catch (e) { return {}; } // no file = no names
  let obj;
  try { obj = JSON.parse(raw); } catch (e) { throw new Error('bridge/devices.json is not valid JSON'); }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('bridge/devices.json must be an object of name: serial');
  const out = {};
  for (const k of Object.keys(obj)) {
    if (!ALIAS_OK.test(k) || typeof obj[k] !== 'string' || !SERIAL_OK.test(obj[k])) throw new Error('bridge/devices.json: bad entry "' + k + '"');
    out[k] = obj[k];
  }
  return out;
}
async function connectedSerials() {
  const out = (await run(ADB, ['devices'])).toString();
  return out.split(/\r?\n/).slice(1).map((l) => l.trim().split(/\s+/)).filter((p) => p[1] === 'device').map((p) => p[0]);
}
function aliasOf(serial, aliases) {
  for (const k of Object.keys(aliases)) if (aliases[k] === serial) return k;
  return null;
}
// name undefined -> the only connected phone (v4 behaviour); a name -> that phone.
async function resolveDevice(name) {
  const aliases = loadAliases();
  const conn = await connectedSerials();
  if (name === undefined) {
    if (conn.length === 0) throw new Error('No authorized phone found (check cable and USB debugging)');
    if (conn.length > 1) {
      throw new Error(`More than one phone connected (${conn.length}): add a "device" name to the action or the command file. Known names: ` +
        (Object.keys(aliases).join(', ') || 'none (create bridge/devices.json)'));
    }
    return { serial: conn[0], name: aliasOf(conn[0], aliases) || conn[0], explicit: false };
  }
  if (typeof name !== 'string' || !ALIAS_OK.test(name)) throw new Error('device must be 1-20 letters, digits, _ or -');
  const serial = aliases[name];
  if (!serial) throw new Error('unknown device name "' + name + '" (names are set in bridge/devices.json)');
  if (!conn.includes(serial)) throw new Error('device "' + name + '" is not connected');
  return { serial, name, explicit: true };
}
const adb = (ctx, args, timeout) => run(ADB, ['-s', ctx.serial, ...args], timeout);
const sfx = (ctx) => (ctx.explicit ? '_' + ctx.name : '');

async function screenSize(ctx) {
  const t = (await adb(ctx, ['shell', 'wm', 'size'])).toString();
  const m = t.match(/(\d+)x(\d+)/g);
  return m ? m[m.length - 1] : '';
}

// ---- recording (one slot per phone) -----------------------------------------
const recs = new Map(); // serial -> { child, file, exited, label }
async function recordStart(a, ctx) {
  if (recs.has(ctx.serial)) throw new Error('Already recording on ' + ctx.name);
  const take = a.name === undefined ? 'take' : a.name;
  if (!NAME_OK.test(take)) throw new Error('name must be 1-40 letters, digits, _ or -');
  const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const file = path.join(REC_DIR, ctx.explicit ? `${take}_${ctx.name}_${ts}.mkv` : `${take}_${ts}.mkv`);
  const title = ctx.explicit ? `Phone recording ${ctx.name}` : 'Phone recording';
  // scrcpy's messages go to bridge/scrcpy_<phone>.log (overwritten per take) so a failed start can be diagnosed
  const errFd = fs.openSync(path.join(ROOT, 'bridge', `scrcpy_${ctx.explicit ? ctx.name : 'phone'}.log`), 'w');
  const child = spawn(SCRCPY, ['-s', ctx.serial, `--record=${file}`, '--record-format=mkv',
    '--show-touches', '--stay-awake', '--no-audio', `--window-title=${title}`],
  { cwd: ROOT, stdio: ['ignore', 'ignore', errFd] });
  try { fs.closeSync(errFd); } catch (_) { /* child keeps its own copy */ }
  const state = { child, file, exited: false, label: ctx.name };
  recs.set(ctx.serial, state);
  child.on('exit', () => { state.exited = true; });
  child.on('error', (e) => { state.exited = true; state.error = e.message; });
  await sleep(2500);
  if (state.exited) { recs.delete(ctx.serial); throw new Error('scrcpy exited immediately' + (state.error ? ` (${state.error}). ${INSTALL_HINT}` : '; see the scrcpy_*.log file in bridge/')); }
  return { file: path.relative(ROOT, file), device: ctx.name };
}
async function stopOne(serial) {
  const state = recs.get(serial);
  if (!state.exited) {
    if (process.platform === 'win32') {
      // No /F: asks the scrcpy window to close so the file is finalized cleanly.
      await run('taskkill', ['/PID', String(state.child.pid)], 10000).catch(() => {});
    } else {
      state.child.kill('SIGINT'); // scrcpy finalizes the file on SIGINT
    }
    for (let i = 0; i < 24 && !state.exited; i++) await sleep(250);
    if (!state.exited) { state.child.kill(); await sleep(800); }
  }
  recs.delete(serial);
  let bytes = 0;
  try { bytes = fs.statSync(state.file).size; } catch (_) { /* ignore */ }
  return { file: path.relative(ROOT, state.file), bytes, device: state.label };
}
async function recordStop(a, ctx) {
  if (a.device === undefined && ctx.fileDevice !== undefined) a = { ...a, device: ctx.fileDevice };
  if (recs.size === 0) throw new Error('Not recording');
  if (a.device !== undefined) {
    if (typeof a.device !== 'string' || !ALIAS_OK.test(a.device)) throw new Error('device must be 1-20 letters, digits, _ or -');
    const serial = loadAliases()[a.device];
    if (!serial) throw new Error('unknown device name "' + a.device + '"');
    if (!recs.has(serial)) throw new Error('Not recording on ' + a.device);
    return stopOne(serial);
  }
  const stopped = [];
  for (const serial of [...recs.keys()]) stopped.push(await stopOne(serial));
  return stopped.length === 1 ? stopped[0] : { stopped };
}

// ---- macros (fixed sequences of the plain actions below; verified on a Pixel 6a, 1080x2400) ----
// Each macro counts as ONE action in a command file, so screenshot numbering stays simple.
const swipeUp = { do: 'swipe', x1: 540, y1: 1900, x2: 540, y2: 300, ms: 400 };    // scrolls content down
const swipeDown = { do: 'swipe', x1: 540, y1: 300, x2: 540, y2: 1900, ms: 400 };  // scrolls content up
const MACROS = {
  open_drawer: [{ do: 'tap', x: 73, y: 215 }, { do: 'wait', ms: 1200 }],           // IDE: side rail
  open_shell_hooks_prefs: [                                                          // IDE with panel closed
    { do: 'tap', x: 73, y: 215 }, { do: 'wait', ms: 1200 },
    { do: 'tap', x: 73, y: 823 }, { do: 'wait', ms: 1500 },                          // gear = Preferences
    { do: 'tap', x: 152, y: 1549 }, { do: 'wait', ms: 1500 },                        // Shell Hooks entry
  ],
  open_terminal: [{ do: 'tap', x: 73, y: 215 }, { do: 'wait', ms: 1200 }, { do: 'tap', x: 73, y: 676 }, { do: 'wait', ms: 2500 }],
  scroll_to_bottom: [swipeUp, swipeUp, swipeUp, swipeUp, { do: 'wait', ms: 800 }],
  scroll_to_top: [swipeDown, swipeDown, swipeDown, swipeDown, swipeDown, { do: 'wait', ms: 800 }],
  open_bottom_panel: [{ do: 'swipe', x1: 540, y1: 2250, x2: 540, y2: 900, ms: 400 }, { do: 'wait', ms: 1000 }],
  close_bottom_panel: [{ do: 'swipe', x1: 540, y1: 600, x2: 540, y2: 2250, ms: 400 }, { do: 'wait', ms: 900 }],
  save_file: [{ do: 'tap', x: 684, y: 347 }, { do: 'wait', ms: 800 }],               // editor Save icon
  hide_keyboard: [{ do: 'key', name: 'BACK' }, { do: 'wait', ms: 800 }],
};

// ---- actions (the complete list of things this script can do) ---------------
const ACTIONS = {
  async ping(a, ctx) { return { device: ctx.name, serial: ctx.serial }; },
  async info(a, ctx) {
    const size = (await adb(ctx, ['shell', 'wm', 'size'])).toString().trim();
    const model = (await adb(ctx, ['shell', 'getprop', 'ro.product.model'])).toString().trim();
    return { size, model };
  },
  async devices() {
    const aliases = loadAliases();
    const conn = await connectedSerials();
    const list = [];
    for (const serial of conn) {
      const c = { serial };
      const get = async (args) => { try { return (await adb(c, args)).toString().trim(); } catch (e) { return ''; } };
      list.push({
        alias: aliasOf(serial, aliases), serial, connected: true,
        model: await get(['shell', 'getprop', 'ro.product.model']),
        size: await get(['shell', 'wm', 'size']),
        android: await get(['shell', 'getprop', 'ro.build.version.release']),
        density: await get(['shell', 'wm', 'density']),
      });
    }
    for (const k of Object.keys(aliases)) if (!conn.includes(aliases[k])) list.push({ alias: k, serial: aliases[k], connected: false });
    return { count: conn.length, devices: list };
  },
  async tap(a, ctx) {
    await adb(ctx, ['shell', 'input', 'tap', String(int(a.x, 0, 5000, 'x')), String(int(a.y, 0, 5000, 'y'))]);
    return {};
  },
  async long_press(a, ctx) {
    const x = String(int(a.x, 0, 5000, 'x')), y = String(int(a.y, 0, 5000, 'y'));
    const ms = String(a.ms === undefined ? 800 : int(a.ms, 300, 5000, 'ms'));
    await adb(ctx, ['shell', 'input', 'swipe', x, y, x, y, ms]);
    return {};
  },
  async swipe(a, ctx) {
    const v = ['x1', 'y1', 'x2', 'y2'].map((k) => String(int(a[k], 0, 5000, k)));
    const ms = String(a.ms === undefined ? 400 : int(a.ms, 50, 5000, 'ms'));
    await adb(ctx, ['shell', 'input', 'swipe', ...v, ms]);
    return {};
  },
  async drag(a, ctx) {
    const v = ['x1', 'y1', 'x2', 'y2'].map((k) => String(int(a[k], 0, 5000, k)));
    const ms = String(a.ms === undefined ? 1500 : int(a.ms, 300, 5000, 'ms'));
    await adb(ctx, ['shell', 'input', 'draganddrop', ...v, ms]);
    return {};
  },
  async text(a, ctx) {
    const v = a.value !== undefined ? a.value : a.text;
    if (typeof v !== 'string' || !TEXT_OK.test(v)) {
      throw new Error('text may only contain letters, digits, space and . , _ - : / @ + = (max 200 characters)');
    }
    await adb(ctx, ['shell', 'input', 'text', v.replace(/ /g, '%s')]);
    return {};
  },
  async type_slow(a, ctx) {
    const v = a.value !== undefined ? a.value : a.text;
    if (typeof v !== 'string' || !TEXT_OK.test(v)) {
      throw new Error('type_slow may only contain letters, digits, space and . , _ - : / @ + = (max 200 characters)');
    }
    const gap = a.ms === undefined ? 60 : int(a.ms, 0, 500, 'ms');
    const t0 = Date.now();
    const offsets = [];
    for (const ch of v) {
      await adb(ctx, ['shell', 'input', 'text', ch === ' ' ? '%s' : ch]); // one whitelisted character per call
      offsets.push(Date.now() - t0);
      if (gap) await sleep(gap);
    }
    log(`${ctx.id} #${ctx.n}: type_slow ${v.length} chars on ${ctx.name}, ms offsets after the first call started: ${offsets.join(',')}`);
    return { chars: v.length, t0: new Date(t0).toISOString(), offsets_ms: offsets };
  },
  async key(a, ctx) {
    const k = a.name !== undefined ? a.name : a.key;
    if (typeof k !== 'string' || !Object.prototype.hasOwnProperty.call(KEYS, k)) throw new Error('key must be one of: ' + Object.keys(KEYS).join(', '));
    await adb(ctx, ['shell', 'input', 'keyevent', KEYS[k]]);
    return {};
  },
  async launch_app(a, ctx) {
    if (typeof a.package !== 'string' || !PKG_OK.test(a.package)) throw new Error('invalid package name');
    const activity = a.activity === undefined ? LAUNCHERS[a.package] : a.activity;
    if (activity === undefined) {
      await adb(ctx, ['shell', 'monkey', '-p', a.package, '-c', 'android.intent.category.LAUNCHER', '1']);
      return { activity: null };
    }
    if (typeof activity !== 'string' || !ACTIVITY_OK.test(activity)) throw new Error('invalid activity name');
    const out = (await adb(ctx, ['shell', 'am', 'start', '-n', `${a.package}/${activity}`])).toString();
    if (/^Error/m.test(out)) throw new Error(out.trim()); // `am start` exits 0 even when it fails
    return { activity };
  },
  async wait(a) { await sleep(int(a.ms, 0, 30000, 'ms')); return {}; },
  async screenshot(a, ctx) {
    const png = await adb(ctx, ['exec-out', 'screencap', '-p']);
    if (png.length < 8 || png[0] !== 0x89 || png.toString('latin1', 1, 4) !== 'PNG') throw new Error('screenshot was not a valid PNG');
    const f = `${ctx.id}_${ctx.n}${sfx(ctx)}.png`;
    fs.writeFileSync(path.join(RES_DIR, f), png);
    return { file: f, bytes: png.length };
  },
  async uidump(a, ctx) {
    const remote = '/sdcard/claude_ui_dump.xml';
    await adb(ctx, ['shell', 'uiautomator', 'dump', remote], 30000);
    const xml = await adb(ctx, ['exec-out', 'cat', remote]);
    await adb(ctx, ['shell', 'rm', remote]).catch(() => {});
    const f = `${ctx.id}_${ctx.n}${sfx(ctx)}.xml`;
    fs.writeFileSync(path.join(RES_DIR, f), xml);
    return { file: f, bytes: xml.length };
  },
  async macro(a, ctx) {
    if (typeof a.name !== 'string' || !Object.prototype.hasOwnProperty.call(MACROS, a.name)) {
      throw new Error('macro must be one of: ' + Object.keys(MACROS).join(', '));
    }
    const size = await screenSize(ctx);
    if (size !== MACRO_SIZE) throw new Error(`macros hold ${MACRO_SIZE} coordinates; ${ctx.name} reports ${size || 'an unknown size'}`);
    for (const step of MACROS[a.name]) await ACTIONS[step.do](step, ctx);
    return { name: a.name, steps: MACROS[a.name].length };
  },
  record_start: recordStart,
  async record_stop(a, ctx) { return recordStop(a, ctx); },
  async record_start_all(a, ctx) {
    const aliases = loadAliases();
    const conn = await connectedSerials();
    const targets = Object.keys(aliases).filter((k) => conn.includes(aliases[k]));
    if (targets.length === 0) throw new Error('No named phone is connected (see bridge/devices.json)');
    // Start the phones one after another (recordStart waits 2.5 s each): two scrcpy processes started in the
    // same instant sometimes left one phone with an empty file. The log line is written just before each start.
    const out = [];
    for (const k of targets) {
      log(`${ctx.id} #${ctx.n}: ${JSON.stringify({ do: 'record_start', name: a.name === undefined ? 'take' : a.name, device: k, serial: aliases[k], named: true, via: 'record_start_all' })}`);
      out.push(await recordStart(a, { serial: aliases[k], name: k, explicit: true }));
    }
    return { started: out };
  },
};
// actions that do not need one resolved phone
const NO_DEVICE = new Set(['wait', 'devices', 'record_stop', 'record_start_all']);

// ---- command processing -----------------------------------------------------
function writeResult(id, obj) {
  const final = path.join(RES_DIR, id + '.json');
  const tmp = final + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, final);
}

async function handle(fileName) {
  const full = path.join(CMD_DIR, fileName);
  const id = fileName.replace(/\.json$/, '');
  const age = Date.now() - fs.statSync(full).mtimeMs;
  if (age < 700) return; // still being written; try again next poll

  let cmd;
  try {
    cmd = JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch (e) {
    if (age < 4000) return; // maybe partial write; retry
    writeResult(id, { id, ok: false, error: 'Invalid JSON: ' + e.message });
    archive(full, id, cmd);
    log(`${id}: rejected (invalid JSON)`);
    return;
  }
  writeResult(id, await execute(id, cmd));
  archive(full, id, cmd);
}

// Checks and runs one command file's contents. Both ways of working go through here.
async function execute(id, cmd) {
  const actions = cmd && cmd.actions;
  let problem = null;
  if (!Array.isArray(actions) || actions.length === 0) problem = 'actions must be a non-empty list';
  else if (actions.length > MAX_ACTIONS_PER_FILE) problem = `at most ${MAX_ACTIONS_PER_FILE} actions per file`;
  else if (cmd.device !== undefined && (typeof cmd.device !== 'string' || !ALIAS_OK.test(cmd.device))) problem = 'device must be 1-20 letters, digits, _ or -';
  else {
    for (const a of actions) {
      if (!a || typeof a.do !== 'string' || !Object.prototype.hasOwnProperty.call(ACTIONS, a.do)) {
        problem = 'unknown action: ' + (a && a.do); break;
      }
      if (a.device !== undefined && (typeof a.device !== 'string' || !ALIAS_OK.test(a.device))) {
        problem = 'device must be 1-20 letters, digits, _ or -'; break;
      }
    }
  }
  if (problem) {
    log(`${id}: rejected (${problem})`);
    return { id, ok: false, error: problem };
  }

  const results = [];
  const used = new Map(); // serial -> { serial, name, explicit }
  let ok = true;
  for (let i = 0; i < actions.length; i++) {
    const a = actions[i];
    const ctx = { id, n: i + 1, fileDevice: cmd.device };
    try {
      if (!NO_DEVICE.has(a.do)) {
        Object.assign(ctx, await resolveDevice(a.device !== undefined ? a.device : cmd.device));
        used.set(ctx.serial, { serial: ctx.serial, name: ctx.name, explicit: ctx.explicit });
      }
      const shown = ctx.serial ? { ...redact(a), device: ctx.name, serial: ctx.serial, ...(ctx.explicit ? { named: true } : {}) } : redact(a);
      log(`${id} #${i + 1}: ${JSON.stringify(shown)}`);
      const at = new Date().toISOString();
      const out = await ACTIONS[a.do](a, ctx);
      results.push({ do: a.do, ...(ctx.serial ? { device: ctx.name } : {}), ok: true, at, ...out });
    } catch (err) {
      ok = false;
      const typed = (a.do === 'text' || a.do === 'type_slow') && /^Command failed/.test(err.message);
      const e = typed ? new Error('adb could not type the text (is the phone still connected?)') : err;
      results.push({ do: a.do, ok: false, error: e.message });
      log(`${id} #${i + 1}: FAILED ${e.message}`);
      for (let j = i + 1; j < actions.length; j++) results.push({ do: actions[j].do, ok: false, skipped: true });
      break;
    }
  }
  // automatic end-of-command screenshot: one per phone used (or the only phone, as in v4)
  let autoShot = null;
  if (cmd.auto_screenshot !== false) {
    let targets = [...used.values()];
    if (targets.length === 0) {
      try { targets = [await resolveDevice(cmd.device)]; } catch (_) { targets = []; }
    }
    const lastDid = actions[actions.length - 1].do;
    const shots = [];
    for (const t of targets) {
      if (ok && lastDid === 'screenshot' && targets.length === 1) continue;
      try { shots.push((await ACTIONS.screenshot({}, { id, n: 'last', serial: t.serial, name: t.name, explicit: t.explicit })).file); } catch (_) { /* ignore */ }
    }
    autoShot = shots.length === 0 ? null : (shots.length === 1 ? shots[0] : shots);
  }
  log(`${id}: ${ok ? 'done' : 'stopped with an error'}`);
  return { id, ok, finished: new Date().toISOString(), auto_screenshot: autoShot, results };
}

async function runDirect(id) {
  const print = (result) => process.stdout.write(JSON.stringify(result, null, 2) + '\n', () => process.exit(result.ok ? 0 : 1));
  if (!NAME_OK.test(id || '')) return print({ ok: false, error: 'Usage: node phone_bridge.js run <id>, for bridge/direct/<id>.json. An id has 1-40 letters, digits, _ or -' });
  const full = path.join(DIRECT_DIR, id + '.json');
  let cmd;
  try { cmd = JSON.parse(fs.readFileSync(full, 'utf8')); } catch (e) {
    // A JSON error can quote the file, which may hold typed text.
    return print({ id, ok: false, error: e.code === 'ENOENT' ? `bridge/direct/${id}.json does not exist` : `bridge/direct/${id}.json could not be read as JSON` });
  }
  const result = await execute(id, cmd);
  // This process owns the recordings, so none can outlive it.
  if (recs.size) {
    result.ok = false;
    result.error = 'A recording was still running at the end of the file and was stopped. Put record_start and record_stop in the same file.';
    result.stopped = [];
    for (const serial of [...recs.keys()]) result.stopped.push(await stopOne(serial));
    log(`${id}: ${result.error}`);
  }
  writeResult(id, result);
  archive(full, id, cmd);
  print(result);
}

let busy = false;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    const files = fs.readdirSync(CMD_DIR).filter((f) => /^[A-Za-z0-9_-]+\.json$/.test(f)).sort();
    for (const f of files) await handle(f);
  } catch (e) {
    log('loop error: ' + e.message);
  }
  busy = false;
}

async function shutdown() {
  log('stopping...');
  try { for (const s of [...recs.keys()]) await stopOne(s); } catch (_) { /* ignore */ }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

async function start() {
  let missing = false;
  for (const [name, file, args] of [['adb', ADB, ['version']], ['scrcpy', SCRCPY, ['--version']]]) {
    try {
      log(`${name}: ${(await run(file, args, 20000)).toString().split(/\r?\n/)[0]}`);
    } catch (e) {
      missing = true;
      log(`${name} NOT FOUND or not working (${e.message.split('\n')[0]})`);
    }
  }
  if (missing) log(INSTALL_HINT);
  try { log(`phones connected: ${(await connectedSerials()).length}`); } catch (_) { /* adb is missing: already reported */ }
  log(`phone bridge running on ${process.platform}. Watching: ${CMD_DIR}`);
  setInterval(tick, POLL_MS);
}
if (Number(process.versions.node.split('.')[0]) < 20) {
  console.error(`Node 20 or newer is needed; this is ${process.version}. Install the LTS version from https://nodejs.org`);
  process.exit(1);
}
if (DIRECT) runDirect(process.argv[3]);
else if (process.argv[2] !== undefined) {
  console.error(`Unknown command: ${process.argv[2]}. Use no command to start the bridge, or: run <id>`);
  process.exit(1);
} else start();
