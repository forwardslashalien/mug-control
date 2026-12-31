// Runs index.html against a simulated S6 Plus. Usage: node test/test.js [folder for screenshots]
const { chromium, devices } = require('playwright');
const path = require('path'), assert = require('assert');
const shots = process.argv[2];

// Runs inside the page: a pretend navigator.bluetooth with a pretend mug behind it.
function fakeMug() {
  const m = window.sim = {
    s: { flags: 0x10, now: 23.88, target: 48.88, wait: 2, rgb: [0xFF, 0xD1, 0], music: 0x16, batt: 43, night: 0, heatL: 0, chargeL: 0 }, ai: 0, aiLeft: 2505600, both: 'no', litLock: false,
    sent: [], ignore: 0, startResets: false, short: false, odd: false, mute: false, connects: 0, refuse: 0, busy: false, service: true, pick: 'ok',
  };
  const two = v => [Math.floor(v + 1e-6), Math.round((v - Math.floor(v + 1e-6)) * 100)];
  const status = () => {
    const s = m.s; if (m.odd) return [3, 1, 3, 40, 87, 2, 90, 200, 55, 60, 0, 2, 3, 4, 6, 0xFC, 0x20, 0xB8, 0, 0, 0];
    const b = [3, 1, s.flags, ...two(s.now), ...two(s.target), s.wait, ...s.rgb, s.music, s.batt, 0, 6, 0xFC, 0x20, 0xB8, s.heatL, s.chargeL, s.night];
    return m.short ? b.slice(0, 20) : b;
  };
  const rx = new EventTarget(), dev = new EventTarget();
  const say = b => setTimeout(() => { if (!dev.gatt.connected || m.mute) return; const pad = Uint8Array.from([9, 9, ...b]); rx.value = new DataView(pad.buffer, 2); rx.dispatchEvent(new Event('characteristicvaluechanged')); }, 25);
  function obey(b) {
    const s = m.s, op = b[0];
    if (op === 2) return say([2, 1, 1, 0, 0x35, 1, 0, 1]);
    if (op === 3) return say(status());
    if (op === 0x20) return say([0x20, 1, 0, 0, 0, m.aiLeft >> 16, m.aiLeft >> 8 & 255, m.aiLeft & 255]);
    if (m.ignore > 0) { m.ignore--; return; }
    if (op === 4 && !(m.litLock && s.night)) s.target = b[1] + b[2] / 100;
    if (op === 5) s.wait = b[1];
    if (op === 6) { if (b[1]) { s.flags |= 1; if (m.both === 'no' || m.both === 'late') s.night = 0; if (m.startResets) s.target = 54.44; } else s.flags &= ~0x0D; }
    if (op === 7) { s.rgb = [b[1], b[2], b[3]]; s.night = b[4]; if (b[4] && m.both !== 'yes') m.both === 'late' ? setTimeout(() => { s.flags &= ~1; }, 1300) : (s.flags &= ~1); }
    if (op === 9) s.music = b[1];
    if (op === 0x0B) s.heatL = b[1];
    if (op === 0x0C) s.chargeL = b[1];
    if (op === 0x17) m.ai = b[1];
    say([op, 1]);
  }
  const write = async v => {
    if (!dev.gatt.connected) throw new DOMException('GATT Server is disconnected.', 'NetworkError');
    if (m.busy) { m.clash = true; throw new DOMException('GATT operation already in progress.', 'NetworkError'); }
    m.busy = true; await new Promise(r => setTimeout(r, 20)); m.busy = false;
    const b = [...new Uint8Array(v.buffer)]; if (b[0] !== 3) m.sent.push(b.map(x => x.toString(16).padStart(2, '0')).join('')); obey(b);
  };
  rx.startNotifications = async () => rx;
  const tx = { properties: { write: true }, writeValueWithResponse: write };
  const svc = { getCharacteristic: async u => u.startsWith('a301') ? tx : rx };
  Object.assign(dev, { id: 'x1', name: 'S6-PLUS-0000', gatt: {
    connected: false,
    async connect() { m.connects++; if (m.refuse > 0) { m.refuse--; throw new DOMException('Connection failed.', 'NetworkError'); } this.connected = true; return { getPrimaryService: async () => { if (!m.service) throw new DOMException('none', 'NotFoundError'); return svc; } }; },
    disconnect() { if (!this.connected) return; this.connected = false; dev.dispatchEvent(new Event('gattserverdisconnected')); },
  } });
  m.dev = dev;
  Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async o => { m.asked = o; if (m.pick === 'cancel') throw new DOMException('User cancelled', 'NotFoundError'); return dev; } } });
}

(async () => {
  const browser = await chromium.launch();
  let failed = 0;
  const jobs = [], run = (...a) => jobs.push(() => check(...a));
  async function check(name, setup, body, { bt = true } = {}) {
    const ctx = await browser.newContext({ ...devices['iPhone 15'], defaultBrowserType: undefined });
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    if (bt) await page.addInitScript(fakeMug); else await page.addInitScript(() => Object.defineProperty(navigator, 'bluetooth', { value: undefined }));
    await page.goto('file://' + path.resolve(__dirname, '../index.html'));
    const t = {
      page, sim: f => page.evaluate(f), say: x => page.waitForFunction(x => [...document.querySelectorAll('#say,#htitle')].some(e => e.offsetParent && e.textContent === x), x, { timeout: 15000 }),
      connect: async () => { await page.click('#go'); await page.waitForSelector('#ctl:not([hidden])'); await page.evaluate(() => sim.sent.length = 0); },
      idle: () => page.waitForFunction(() => !__mug.current && !__mug.queue.length, null, { timeout: 15000 }),
      sent: () => page.evaluate(() => sim.sent.join(' ')), shot: f => shots && page.screenshot({ path: path.join(shots, f + '.png'), fullPage: true }),
    };
    try {
      if (setup) await page.evaluate(setup);
      await body(t);
      assert.deepStrictEqual(errors, []);
      if (bt) assert(!await page.evaluate(() => sim.clash), 'two writes at once');
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'page scrolls sideways');
      console.log('ok    ' + name);
    } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message.split('\n').slice(0, 6).join('\n      ')); if (shots) await page.screenshot({ path: path.join(shots, 'fail-' + failed + '.png') }); }
    await ctx.close();
  }
  const scrollWheel = (t, row) => t.page.evaluate(r => { const w = document.getElementById('wheel'); w.dispatchEvent(new Event('touchstart')); w.scrollTop = r * 54; }, row);

  run('connects and shows what the mug reports', null, async t => {
    await t.shot('home'); await t.connect(); await t.say('Charging');
    assert.equal(await t.page.textContent('#now'), '75'); assert.equal(await t.page.textContent('#pct'), '43%');
    assert.equal(await t.page.getAttribute('#wheel', 'aria-valuetext'), '120°F');
    await t.page.waitForFunction(() => ainame.textContent === 'Off, 29 days left'); await t.shot('control');
  });
  run('reads a real captured status message', null, async t => {
    const s = await t.page.evaluate(() => { __mug.stage = 'test'; __mug.receive(Uint8Array.from('0301102862362C02FFD10016630006FC20B8000000'.match(/../g), h => parseInt(h, 16))); return __mug.status; });
    assert.deepStrictEqual([s.on, s.empty, s.charging, s.now, s.target, s.wait, s.music, s.battery, s.mv, s.night], [false, false, true, 40.98, 54.44, 2, null, 99, 8376, false]);
  });
  run('wheel and power button start heating at the picked temperature', null, async t => {
    await t.connect(); await scrollWheel(t, 15); await t.page.waitForTimeout(900);
    assert.equal(await t.sent(), '', 'nothing is sent until power is tapped');
    await t.page.click('#power'); await t.say('Heating to 135°F'); await t.idle();
    assert.equal(await t.sent(), '043916 0601'); await t.shot('heating');
  });
  run('fixes the target if starting resets it', () => { sim.startResets = true; }, async t => {
    await t.connect(); await scrollWheel(t, 0); await t.page.waitForTimeout(700); await t.page.click('#power'); await t.say('Heating to 150°F'); await t.idle();
    assert.equal(await t.sim(() => sim.s.target), 65.56);
  });
  run('arrows change the target while heating, sent once', () => { sim.s.flags = 1; sim.s.target = 54.44; }, async t => {
    await t.connect(); for (let i = 0; i < 4; i++) await t.page.click('#up'); await t.page.waitForTimeout(800); await t.idle();
    assert.equal(await t.sent(), '043843'); assert.equal(await t.page.getAttribute('#wheel', 'aria-valuenow'), '134');
  });
  run('a wheel that stops short by itself never changes the target', () => { sim.s.flags = 1; sim.s.target = 60; }, async t => {
    await t.connect(); await t.page.waitForTimeout(400); await t.page.evaluate(() => { wheel.scrollTop -= 130; }); await t.page.waitForTimeout(1300); await t.idle();
    assert.equal(await t.sent(), ''); assert.equal(await t.page.evaluate(() => Math.round(wheel.scrollTop / 54)), 10);
  });
  run('stop turns AI-Heat and heating off', () => { sim.s.flags = 1; }, async t => {
    await t.connect(); await t.page.click('#power'); await t.say('Standby'); assert((await t.sent()).startsWith('1700 0600'));
  });
  run('stop interrupts a start that is still going', () => { sim.ignore = 2; }, async t => {
    await t.connect(); await scrollWheel(t, 10); await t.page.waitForTimeout(300); await t.page.click('#power'); await t.page.waitForTimeout(120); await t.page.click('#power');
    await t.idle(); await t.page.waitForTimeout(1500); assert.equal(await t.sim(() => sim.s.flags & 1), 0); assert(!(await t.sent()).includes('0601'));
  });
  run('sends again when the mug ignores a command', () => { sim.ignore = 1; sim.s.target = 60; }, async t => {
    await t.connect(); await t.page.click('#power'); await t.say('Heating to 140°F'); assert.equal(await t.sent(), '0601 0601');
  });
  run('says so when the mug never obeys', () => { sim.ignore = 99; }, async t => {
    await t.connect(); await t.page.click('#power'); await t.page.waitForSelector('#toast:not([hidden])', { timeout: 20000 });
    assert.match(await t.page.textContent('#toast'), /didn’t start heating/); await t.say('Charging');
  });
  run('stops heating an empty mug after about 3 seconds', () => { sim.s.flags = 1; sim.s.target = 60; }, async t => {
    await t.connect(); await t.sim(() => { sim.s.flags = 5; }); await t.say('The mug is empty'); await t.say('Stopped: the mug was empty');
    assert.equal(await t.sim(() => sim.s.flags & 1), 0); await t.shot('empty');
  });
  run('night light stops heating first, then follows the color', () => { sim.s.flags = 1; sim.s.music = 2; }, async t => {
    await t.connect(); await t.page.click('#nightbtn'); await t.say('Night light on'); await t.idle();
    assert.equal(await t.sent(), '1700 0600 0916 07ffd00001'); await t.page.fill('#hue', '240'); await t.idle();
    assert.deepStrictEqual(await t.sim(() => sim.s.rgb), [0, 0, 255]); await t.shot('night');
    await t.page.click('#nightbtn'); await t.idle(); assert.equal(await t.sim(() => sim.s.night), 0);
  });
  run('starting to heat turns the night light off', () => { sim.s.night = 1; sim.s.target = 60; }, async t => {
    await t.connect(); await t.page.click('#power'); await t.say('Heating to 140°F'); await t.idle(); assert.equal(await t.sent(), '0700000000 0601');
  });
  const purple = '[aria-label="Purple"]', tinted = () => [sim.s.flags & 1, sim.s.night, sim.s.rgb[2] > sim.s.rgb[1]].join(), on = t => t.page.getAttribute('#tint', 'aria-checked');
  const works = t => t.page.waitForFunction(() => tintsay.textContent === 'The mug says both are on', null, { timeout: 15000 });
  run('color while heating: a mug that allows both', () => { sim.both = 'yes'; sim.s.target = 60; }, async t => {
    await t.connect(); await t.page.click(purple); await t.idle(); await t.page.click('#tint'); await t.page.click('#power'); await works(t); await t.idle();
    assert.equal(await t.sim(tinted), '1,1,true'); await t.say('Heating to 140°F'); await t.sim(() => { sim.sent.length = 0; }); await t.shot('tint');
    await t.page.click('[aria-label="Green"]'); await t.idle(); assert.deepStrictEqual(await t.sim(() => sim.s.rgb.map(v => v > 0)), [false, true, false]); assert(!/060/.test(await t.sent()), 'heat left alone');
    await t.page.click('#tint'); await t.idle(); assert.equal(await t.sim(() => [sim.s.flags & 1, sim.s.night].join()), '1,0');
  });
  run('color while heating: needs the heat switched on again', () => { sim.both = 'heatlast'; sim.startResets = true; sim.s.target = 60; }, async t => {
    await t.connect(); await t.page.click(purple); await t.idle(); await t.page.click('#tint'); await t.page.click('#power'); await works(t); await t.idle(); assert.equal(await t.sim(tinted), '1,1,true'); assert.equal(await t.sim(() => sim.s.target), 60);
  });
  for (const kind of ['no', 'late']) run('color while heating: a mug that refuses goes back to heating (' + kind + ')', kind === 'no' ? () => { sim.s.flags = 1; sim.s.target = 60; } : () => { sim.both = 'late'; sim.s.flags = 1; sim.s.target = 60; }, async t => {
    await t.connect(); await t.page.click('#tint'); await t.page.waitForSelector('#toast:not([hidden])', { timeout: 20000 }); assert.match(await t.page.textContent('#toast'), /wouldn’t show a color/); await t.idle(); await t.page.waitForTimeout(1500);
    assert.equal(await t.sim(() => [sim.s.flags & 1, sim.s.night, sim.s.target].join()), '1,0,60'); assert.equal(await on(t), 'false'); await t.say('Heating to 140°F');
  });
  for (const kind of ['yes', 'heatlast']) run('color while heating: changing the temperature when the light blocks it (' + kind + ')', kind === 'yes' ? () => { sim.both = 'yes'; sim.litLock = true; sim.s.flags = 1; sim.s.target = 60; } : () => { sim.both = 'heatlast'; sim.litLock = true; sim.s.flags = 1; sim.s.target = 60; }, async t => {
    await t.connect(); await t.page.click('#tint'); await works(t); await t.idle(); await t.page.click(purple); await works(t); await t.idle(); await t.sim(() => { sim.sent.length = 0; });
    await scrollWheel(t, 0); await t.page.waitForFunction(() => sim.s.target === 65.56, null, { timeout: 9000 }); await t.idle(); await t.say('Heating to 150°F');
    assert.equal(await t.sim(tinted), '1,1,true'); assert.equal(await t.sim(() => sim.s.target), 65.56); assert.equal(await t.page.getAttribute('#wheel', 'aria-valuetext'), '150°F'); assert(await t.page.isHidden('#toast'));
    await t.page.click('#down'); await t.page.waitForTimeout(1500); await t.page.click('#down'); await t.page.click('#down'); await t.page.waitForTimeout(900); await t.page.click('[aria-label="Green"]'); await t.idle();
    assert.equal(await t.sim(() => [sim.s.flags & 1, sim.s.night, sim.s.target, sim.s.rgb[1] > 0 && !sim.s.rgb[2]].join()), '1,1,63.89,true'); assert(await t.page.isHidden('#toast'));
  });
  run('color while heating: a temperature picked during the attempt is kept', () => { sim.litLock = true; sim.s.flags = 1; sim.s.target = 60; }, async t => {
    await t.connect(); await t.page.click('#tint'); await t.page.click('#up'); await t.page.waitForSelector('#toast:not([hidden])', { timeout: 20000 }); await t.idle(); await t.page.waitForTimeout(800); assert.equal(await t.sim(() => [sim.s.flags & 1, sim.s.night, sim.s.target].join()), '1,0,60.56');
  });
  run('color while heating: stop always wins', () => { sim.s.flags = 1; }, async t => {
    await t.connect(); await t.page.click('#tint'); await t.page.waitForTimeout(2100); await t.page.click('#power'); await t.idle(); await t.page.waitForTimeout(3000); assert.equal(await t.sim(() => sim.s.flags & 1), 0);
  });
  run('color while heating: puts a dropped light back, never restarts heat', () => { sim.both = 'yes'; sim.s.flags = 1; }, async t => {
    await t.connect(); await t.page.click('#tint'); await works(t); await t.idle(); await t.sim(() => { sim.s.night = 0; }); await t.page.waitForFunction(() => sim.s.night === 1, null, { timeout: 8000 }); await works(t); await t.idle();
    await t.sim(() => { sim.sent.length = 0; sim.s.flags &= ~1; }); await t.page.waitForSelector('#toast:not([hidden])', { timeout: 8000 }); await t.page.waitForTimeout(2500); assert.equal(await t.sent(), ''); assert.equal(await on(t), 'false');
  });
  run('color while heating: an empty mug still stops', () => { sim.both = 'yes'; sim.s.flags = 1; }, async t => {
    await t.connect(); await t.page.click('#tint'); await works(t); await t.sim(() => { sim.s.flags = 5; }); await t.say('Stopped: the mug was empty'); assert.equal(await t.sim(() => sim.s.flags & 1), 0);
  });
  run('one-tap colors, white and brightness', null, async t => {
    await t.connect(); await t.page.click('[aria-label="Blue"]'); await t.idle(); assert.equal(await t.sim(() => sim.s.night), 1);
    assert.deepStrictEqual(await t.sim(() => sim.s.rgb.map(v => v > 0)), [false, true, true]);
    await t.page.click('[aria-label="White"]'); await t.page.fill('#lum', '40'); await t.idle(); assert.deepStrictEqual(await t.sim(() => sim.s.rgb), [102, 102, 102]);
    await t.page.click('[aria-label="Purple"]'); await t.page.fill('#lum', '90'); await t.idle(); await t.shot('lights');
  });
  run('heating and charging lights', null, async t => {
    await t.connect(); await t.page.click('#heatl'); await t.page.click('#chargel'); await t.idle(); assert.equal(await t.sent(), '0b01 0c01');
    assert.equal(await t.page.getAttribute('#chargel', 'aria-checked'), 'true'); await t.page.click('#heatl'); await t.idle(); assert.equal(await t.sim(() => sim.s.heatL), 0);
  });
  run('music modes', () => { sim.s.flags = 1; }, async t => {
    await t.connect(); await t.page.click('#modes button:nth-child(4)'); await t.idle(); assert.equal(await t.sim(() => sim.s.music), 3); await t.shot('music');
    await t.page.click('#music'); await t.idle(); assert.equal(await t.sim(() => sim.s.music), 0x16);
    await t.page.click('#music'); await t.idle(); assert.equal(await t.page.textContent('#mname'), 'Mode 4');
  });
  run('AI-Heat on, waits on an empty mug, off', null, async t => {
    await t.connect(); await t.page.click('#ai'); await t.idle(); assert.equal(await t.sent(), '1701 0601 20');
    await t.sim(() => { sim.s.flags |= 4; }); await t.say('Waiting for a drink'); await t.page.waitForTimeout(4500); assert.equal(await t.sim(() => sim.s.flags & 1), 1);
    await t.page.click('#ai'); await t.idle(); assert.equal(await t.sim(() => sim.ai + (sim.s.flags & 1)), 0);
  });
  run('AI-Heat with no time left is not switched on', () => { sim.aiLeft = 0; }, async t => {
    await t.connect(); await t.page.waitForFunction(() => __mug.aiLeft === 0); await t.page.click('#ai'); assert.match(await t.page.textContent('#toast'), /no time left/); assert(!(await t.sent()).includes('1701'));
  });
  run('settings and device info', null, async t => {
    await t.connect(); await t.page.click('#dots'); await t.page.click('#menu [data-go=set]'); await t.page.click('#wait [data-v="4"]'); await t.idle(); assert.equal(await t.sim(() => sim.s.wait), 4);
    await t.page.click('#units [data-v=C]'); await t.shot('settings'); await t.page.click('#set [data-go=""]');
    assert.equal(await t.page.textContent('#now'), '24'); assert.equal(await t.page.getAttribute('#wheel', 'aria-valuetext'), '49°C');
    await t.page.click('#dots'); await t.page.click('#menu [data-go=info]'); await t.page.click('#logbox summary'); await t.page.waitForFunction(() => log.textContent); await t.shot('info');
    assert.match(await t.page.textContent('#facts'), /S6-PLUS-0000.*1\.0\.53.*1\.0\.1/); assert.match(await t.page.textContent('#log'), /< 03 01 10/);
  });
  run('opening other pages or switching units never changes the target', () => { sim.s.flags = 1; sim.s.target = 54.44; }, async t => {
    await t.connect();
    for (const p of ['set', 'info', 'set']) {
      await t.page.click('#dots'); await t.page.click(`#menu [data-go=${p}]`); await t.page.waitForTimeout(900);
      if (p === 'set') await t.page.click(`#units [data-v=${await t.page.evaluate(() => wheel.textContent.includes('F') ? 'C' : 'F')}]`);
      await t.page.waitForTimeout(300); await t.page.click(`#${p} [data-go=""]`); await t.page.waitForTimeout(900);
    }
    await t.idle(); assert.equal(await t.sent(), ''); assert.equal(await t.page.getAttribute('#wheel', 'aria-valuetext'), '130°F');
  });
  run('the hottest setting survives switching to Celsius', () => { sim.s.flags = 1; sim.s.target = 65.56; }, async t => {
    await t.connect(); await t.page.click('#dots'); await t.page.click('#menu [data-go=set]'); await t.page.click('#units [data-v=C]'); await t.page.click('#set [data-go=""]'); await t.page.waitForTimeout(1200);
    assert.equal(await t.sent(), ''); assert.equal(await t.page.getAttribute('#wheel', 'aria-valuetext'), '66°C');
  });
  const leave = away => { Object.defineProperty(document, 'hidden', { value: away, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); };
  run('leaving the app and coming back restores the connection', () => { sim.s.flags = 1; }, async t => {
    await t.connect(); await t.page.evaluate(leave, true); await t.sim(() => { sim.connects = 0; sim.dev.gatt.disconnect(); }); await t.page.waitForTimeout(3000);
    assert.equal(await t.sim(() => sim.connects), 0, 'no tries while away'); await t.page.evaluate(leave, false);
    await t.page.waitForFunction(() => __mug.stage === 'ready', null, { timeout: 5000 }); await t.say('Heating to 120°F');
    assert.equal(await t.sim(() => sim.s.flags & 1), 1, 'still heating'); assert(!/0600|0601|^04| 04/.test(await t.sent()), 'nothing changed on the mug');
  });
  run('coming back to a connection that died silently', null, async t => {
    await t.connect(); await t.page.evaluate(leave, true); await t.sim(() => { sim.mute = true; }); await t.page.waitForTimeout(500); await t.page.evaluate(leave, false);
    await t.say('Reconnecting…'); await t.sim(() => { sim.mute = false; }); await t.page.waitForFunction(() => __mug.stage === 'ready', null, { timeout: 15000 });
  });
  run('disconnecting on purpose does not reconnect on return', null, async t => {
    await t.connect(); await t.page.click('#back'); await t.page.evaluate(leave, true); await t.page.evaluate(leave, false); await t.page.waitForTimeout(1500); assert.equal(await t.sim(() => sim.dev.gatt.connected), false);
  });
  run('reconnects by itself after a dropout', () => { sim.s.flags = 1; }, async t => {
    await t.connect(); await t.sim(() => { sim.refuse = 1; sim.dev.gatt.disconnect(); }); await t.say('Reconnecting…'); assert(await t.page.isHidden('#home')); await t.shot('reconnecting'); await t.page.waitForFunction(() => __mug.stage === 'ready', null, { timeout: 15000 }); await t.say('Heating to 120°F');
    await t.sim(() => sim.sent.length = 0); await t.page.click('#power'); await t.idle(); assert.equal(await t.sim(() => sim.s.flags & 1), 0);
  });
  run('notices a mug that goes silent, then offers to reconnect', null, async t => {
    await t.connect(); await t.sim(() => { sim.mute = true; sim.refuse = 99; }); await t.page.waitForFunction(() => go.textContent === 'Reconnect' && !go.disabled, null, { timeout: 40000 }); await t.say('Lost the mug');
    await t.sim(() => { sim.mute = false; sim.refuse = 0; }); await t.connect();
  });
  run('accepts a status message cut to 20 bytes', () => { sim.short = true; }, async t => { await t.connect(); await t.say('Charging'); });
  run('refuses a mug that answers differently', () => { sim.odd = true; }, async t => { await t.page.click('#go'); await t.say('The mug answered in a way this app doesn’t know'); assert(!(await t.sent()).includes('06')); });
  run('refuses a device that is not an S6 Plus', () => { sim.service = false; }, async t => { await t.page.click('#go'); await t.say('That isn’t an S6 Plus'); });
  run('closing the list offers every device', () => { sim.pick = 'cancel'; }, async t => {
    await t.page.click('#go'); await t.say('No mug picked'); await t.sim(() => { sim.pick = 'ok'; }); await t.page.click('#alt'); await t.page.waitForSelector('#ctl:not([hidden])'); assert.equal(await t.sim(() => sim.asked.acceptAllDevices), true);
  });
  run('every device can be listed from the start, and the normal list filters by name only', null, async t => {
    assert.match(await t.page.textContent('#alt'), /Show every device/); await t.connect();
    assert(await t.sim(() => sim.asked.filters.every(f => f.namePrefix && !f.services) && sim.asked.optionalServices.length === 1));
    await t.page.click('#back'); await t.page.click('#alt'); await t.page.waitForSelector('#ctl:not([hidden])'); assert(await t.sim(() => !!sim.asked.filters));
  });
  run('disconnect', null, async t => { await t.connect(); await t.page.click('#back'); await t.say('S6-PLUS-0000'); assert.equal(await t.sim(() => sim.dev.gatt.connected), false); });
  run('Safari on iPhone points to Bluefy', null, async t => { await t.say('Open this page in Bluefy'); assert(await t.page.isVisible('#bluefy')); await t.shot('safari'); }, { bt: false });

  await Promise.all(Array.from({ length: 10 }, async () => { while (jobs.length) await jobs.shift()(); }));
  await browser.close();
  console.log(failed ? failed + ' failed' : 'All passed'); process.exit(failed ? 1 : 0);
})();
