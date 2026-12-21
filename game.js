/* Simon le bougon : petit jeu de plateforme rétro et humoristique.
   HTML5 canvas, aucune dépendance, aucune étape de build.
   Les sprites, la musique et les bruitages sont tous générés par ce code. */
(() => {
  'use strict';

  // ------------------------------------------------------------------ base
  const W = 320, H = 180, TS = 16, ROWS = 11, COLS = 188;
  const GROUND_Y = 9 * TS;
  const ARENA_C0 = 168;           // première colonne du bureau du PDG
  const STEP = 1 / 60;
  const GRAV = 900, MAXFALL = 420, RUN = 90, ACC = 950, FRIC = 1300, JUMPV = 340;

  const canvas = document.getElementById('jeu');
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const overlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  function mkCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    return [c, g];
  }
  function rect(g, x, y, w, h, col) { g.fillStyle = col; g.fillRect(x, y, w, h); }

  // ------------------------------------------------------------------ son
  const Audio = (() => {
    let ac = null, master = null, music = null, sfxBus = null, noiseBuf = null, pulse25 = null, pulse50 = null;
    let muted = false;
    try { muted = window.localStorage.getItem('simonbougon-muet') === '1'; } catch (e) { /* rien */ }
    let song = null, songName = null, step = 0, nextT = 0, pending = null;
    const VOL = 0.45;

    function makePulse(duty) {
      const n = 32, real = new Float32Array(n), imag = new Float32Array(n);
      for (let i = 1; i < n; i++) real[i] = (2 / (i * Math.PI)) * Math.sin(i * Math.PI * duty);
      return ac.createPeriodicWave(real, imag);
    }
    function unlock() {
      if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { ac = new AC(); } catch (e) { ac = null; return; }
      master = ac.createGain(); master.gain.value = muted ? 0 : VOL; master.connect(ac.destination);
      music = ac.createGain(); music.gain.value = 0.55; music.connect(master);
      sfxBus = ac.createGain(); sfxBus.gain.value = 0.8; sfxBus.connect(master);
      const len = ac.sampleRate;
      noiseBuf = ac.createBuffer(1, len, ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      pulse25 = makePulse(0.25); pulse50 = makePulse(0.5);
      if (pending) { const p = pending; pending = null; songName = null; play(p); }
    }
    function tone(t0, dur, f0, f1, wave, vol, dest) {
      const o = ac.createOscillator(), g = ac.createGain();
      if (wave === 'p25') o.setPeriodicWave(pulse25);
      else if (wave === 'p50') o.setPeriodicWave(pulse50);
      else o.type = wave;
      o.frequency.setValueAtTime(f0, t0);
      if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + 0.005);
      g.gain.setValueAtTime(vol, t0 + Math.max(0.006, dur * 0.7));
      g.gain.linearRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(dest || sfxBus);
      o.start(t0); o.stop(t0 + dur + 0.02);
    }
    function noise(t0, dur, vol, hp, dest) {
      const s = ac.createBufferSource(); s.buffer = noiseBuf;
      const f = ac.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp || 1000;
      const g = ac.createGain();
      g.gain.setValueAtTime(vol, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      s.connect(f); f.connect(g); g.connect(dest || sfxBus);
      s.start(t0, Math.random() * 0.5); s.stop(t0 + dur + 0.02);
    }

    const SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    function freq(n) {
      const m = /^([A-G])([#b]?)(\d)$/.exec(n);
      if (!m) throw new Error('Note invalide : ' + n);
      const s = SEMI[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
      const midi = (+m[3] + 1) * 12 + s;
      return 440 * Math.pow(2, (midi - 69) / 12);
    }
    function parse(str) {
      const notes = []; let pos = 0;
      for (const tok of str.trim().split(/\s+/)) {
        if (tok === '|') continue;
        const [n, d] = tok.split(':');
        const dur = +d;
        if (!(dur > 0)) throw new Error('Durée invalide : ' + tok);
        if (n !== 'R') notes.push({ pos, n, dur, f: n === 'x' ? 0 : freq(n) });
        pos += dur;
      }
      return { notes, len: pos };
    }
    const rep = (s, k) => Array(k).fill(s).join(' ');
    const SONGS = {
      titre: { bpm: 110, loop: true, tracks: [
        { wave: 'p25', vol: 0.11, s: 'E5:2 G5:2 A5:4 G5:2 E5:2 D5:4 | C5:2 D5:2 E5:2 G5:2 E5:6 R:2 | E5:2 G5:2 A5:4 C6:2 A5:2 G5:4 | E5:2 D5:2 C5:2 D5:2 C5:6 R:2' },
        { wave: 'triangle', vol: 0.24, s: 'A2:4 E3:4 F2:4 C3:4 | C3:4 G2:4 A2:4 E3:4 | F2:4 C3:4 G2:4 D3:4 | G2:4 G2:4 C3:8' },
      ] },
      niveau: { bpm: 140, loop: true, tracks: [
        { wave: 'p25', vol: 0.1, s: 'C5:2 E5:2 G5:2 E5:2 A5:3 G5:1 E5:2 C5:2 | D5:2 F5:2 A5:2 F5:2 G5:4 R:4 | E5:2 G5:2 C6:2 B5:2 A5:2 G5:2 E5:2 F5:2 | G5:2 E5:2 D5:2 B4:2 C5:6 R:2 | A4:2 C5:2 E5:2 C5:2 F5:3 E5:1 D5:2 C5:2 | B4:2 D5:2 G5:2 D5:2 E5:4 R:4 | F5:2 E5:2 D5:2 C5:2 D5:2 E5:2 F5:2 G5:2 | A5:2 G5:2 F5:2 D5:2 C5:6 R:2' },
        { wave: 'triangle', vol: 0.25, s: 'C3:4 G2:4 C3:4 G2:4 | D3:4 A2:4 G2:4 B2:4 | C3:4 E3:4 A2:4 E3:4 | G2:4 G2:4 C3:8 | A2:4 E3:4 F2:4 C3:4 | G2:4 D3:4 C3:4 G2:4 | F2:4 C3:4 G2:4 D3:4 | G2:4 G2:4 C3:8' },
        { wave: 'noise', vol: 0.05, s: rep('R:2 x:2', 32) },
      ] },
      boss: { bpm: 165, loop: true, tracks: [
        { wave: 'p25', vol: 0.1, s: 'A4:1 A4:1 C5:2 A4:1 A4:1 D5:2 A4:1 A4:1 E5:2 D5:2 C5:2 | G4:1 G4:1 B4:2 G4:1 G4:1 C5:2 G4:1 G4:1 D5:2 C5:2 B4:2 | F4:1 F4:1 A4:2 F4:1 F4:1 C5:2 F4:1 F4:1 D5:2 E5:4 | E5:2 D5:2 C5:2 B4:2 G#4:4 E4:4' },
        { wave: 'triangle', vol: 0.26, s: rep('A2:2 A3:2', 4) + ' ' + rep('G2:2 G3:2', 4) + ' ' + rep('F2:2 F3:2', 4) + ' ' + rep('E2:2 E3:2', 4) },
        { wave: 'noise', vol: 0.06, s: rep('x:2', 32) },
      ] },
      fanfare: { bpm: 150, loop: false, tracks: [
        { wave: 'p25', vol: 0.12, s: 'C5:2 E5:2 G5:2 C6:4 R:2 G5:2 C6:8 R:4' },
        { wave: 'p50', vol: 0.06, s: 'E4:2 G4:2 C5:2 E5:4 R:2 E5:2 E5:8 R:4' },
        { wave: 'triangle', vol: 0.25, s: 'C3:2 C3:2 C3:2 C3:4 R:2 G2:2 C3:8 R:4' },
      ] },
      perdu: { bpm: 100, loop: false, tracks: [
        { wave: 'p25', vol: 0.11, s: 'E5:2 C5:2 A4:2 F4:4 E4:2 D4:4 C4:8' },
        { wave: 'triangle', vol: 0.25, s: 'A2:6 F2:6 G2:4 C2:8' },
      ] },
      rance: { bpm: 90, loop: false, tracks: [
        { wave: 'p50', vol: 0.11, s: 'G4:4 F#4:4 F4:4 E4:12' },
        { wave: 'triangle', vol: 0.22, s: 'G3:4 F#3:4 F3:4 E3:12' },
      ] },
    };
    const COMPILED = {};
    for (const k in SONGS) {
      const def = SONGS[k];
      const tracks = def.tracks.map((t) => {
        const p = parse(t.s), by = {};
        for (const nt of p.notes) (by[nt.pos] = by[nt.pos] || []).push(nt);
        return { wave: t.wave, vol: t.vol, by, len: p.len };
      });
      COMPILED[k] = { bpm: def.bpm, loop: def.loop, tracks, len: Math.max(...tracks.map((t) => t.len)) };
    }

    function play(name) {
      if (!ac) { pending = name; songName = name; return; }
      if (songName === name && song) return;
      songName = name; song = COMPILED[name]; step = 0; nextT = ac.currentTime + 0.06;
    }
    function stop() { song = null; songName = null; pending = null; }
    function tick() {
      if (!ac || !song) return;
      const spb = 60 / song.bpm / 4;
      if (nextT < ac.currentTime - 0.3) nextT = ac.currentTime + 0.02; // onglet mis en veille
      while (nextT < ac.currentTime + 0.2) {
        if (step >= song.len) {
          if (song.loop) step = 0;
          else { song = null; return; }
        }
        for (const tr of song.tracks) {
          const evs = tr.by[step];
          if (!evs) continue;
          for (const e of evs) {
            const d = e.dur * spb;
            if (tr.wave === 'noise') noise(nextT, Math.min(0.05, d), tr.vol, 6000, music);
            else tone(nextT, d * 0.92, e.f, 0, tr.wave, tr.vol, music);
          }
        }
        step++; nextT += spb;
      }
    }
    const SFX = {
      saut: (t) => tone(t, 0.13, 320, 640, 'p25', 0.16),
      lance: (t) => tone(t, 0.08, 900, 450, 'p50', 0.11),
      ecrase: (t) => { tone(t, 0.12, 240, 70, 'p50', 0.2); noise(t, 0.08, 0.15, 800); },
      aie: (t) => tone(t, 0.32, 520, 110, 'p25', 0.2),
      plainte: (t) => { tone(t, 0.06, 988, 0, 'p25', 0.13); tone(t + 0.06, 0.12, 1319, 0, 'p25', 0.13); },
      cafe: (t) => [523, 659, 784, 1047].forEach((f, i) => tone(t + i * 0.06, 0.07, f, 0, 'p25', 0.12)),
      sauvegarde: (t) => [392, 523, 659, 784, 1047].forEach((f, i) => tone(t + i * 0.07, 0.09, f, 0, 'p50', 0.11)),
      bossTouche: (t) => { noise(t, 0.15, 0.25, 300); tone(t, 0.15, 160, 60, 'square', 0.14); },
      piece: (t) => { tone(t, 0.04, 1800, 0, 'square', 0.07); tone(t + 0.07, 0.05, 1500, 0, 'square', 0.07); },
      chute: (t) => { noise(t, 0.18, 0.25, 200); tone(t, 0.12, 140, 60, 'triangle', 0.3); },
      crunch: (t) => { for (let i = 0; i < 4; i++) noise(t + i * 0.09, 0.05, 0.22, 2500); },
      bla: (t) => tone(t, 0.03, rand(500, 700), 0, 'p50', 0.04),
      atterrit: (t) => { noise(t, 0.3, 0.3, 100); tone(t, 0.25, 90, 40, 'triangle', 0.35); },
      papier: (t) => noise(t, 0.08, 0.1, 3000),
      pause: (t) => { tone(t, 0.05, 660, 0, 'p50', 0.1); tone(t + 0.06, 0.08, 880, 0, 'p50', 0.1); },
      mort: (t) => [494, 466, 440, 415, 392].forEach((f, i) => tone(t + i * 0.1, 0.1, f, 0, 'p25', 0.13)),
    };
    function sfx(name) {
      if (!ac || muted) return;
      const f = SFX[name];
      if (f) f(ac.currentTime + 0.005);
    }
    function toggleMute() {
      muted = !muted;
      try { window.localStorage.setItem('simonbougon-muet', muted ? '1' : '0'); } catch (e) { /* rien */ }
      if (master) master.gain.setValueAtTime(muted ? 0 : VOL, ac.currentTime);
      return muted;
    }
    return { unlock, play, stop, tick, sfx, toggleMute, get muted() { return muted; }, get current() { return songName; } };
  })();

  // ------------------------------------------------------------------ clavier
  const KEYMAP = {
    ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'jump', ArrowDown: 'down', Space: 'jump',
    KeyX: 'throw', Enter: 'start', NumpadEnter: 'start', KeyM: 'mute', KeyP: 'pause', Escape: 'pause',
  };
  const down = {}, keys = {}, pressed = {};
  function setKey(code, isDown) {
    const a = KEYMAP[code];
    if (!a) return false;
    if (isDown && !down[code] && !keys[a]) pressed[a] = true;
    down[code] = isDown;
    keys[a] = Object.keys(KEYMAP).some((c) => KEYMAP[c] === a && down[c]);
    return true;
  }
  window.addEventListener('keydown', (e) => { Audio.unlock(); if (setKey(e.code, true)) e.preventDefault(); });
  window.addEventListener('keyup', (e) => { if (setKey(e.code, false)) e.preventDefault(); });
  window.addEventListener('blur', () => { for (const k in down) down[k] = false; for (const k in keys) keys[k] = false; });

  // ------------------------------------------------------------------ police 5x7
  const FONT_SRC = {
    A: '.###./#...#/#...#/#####/#...#/#...#/#...#', B: '####./#...#/#...#/####./#...#/#...#/####.',
    C: '.###./#...#/#..../#..../#..../#...#/.###.', D: '####./#...#/#...#/#...#/#...#/#...#/####.',
    E: '#####/#..../#..../####./#..../#..../#####', F: '#####/#..../#..../####./#..../#..../#....',
    G: '.###./#...#/#..../#.###/#...#/#...#/.####', H: '#...#/#...#/#...#/#####/#...#/#...#/#...#',
    I: '.###./..#../..#../..#../..#../..#../.###.', J: '..###/...#./...#./...#./...#./#..#./.##..',
    K: '#...#/#..#./#.#../##.../#.#../#..#./#...#', L: '#..../#..../#..../#..../#..../#..../#####',
    M: '#...#/##.##/#.#.#/#.#.#/#...#/#...#/#...#', N: '#...#/##..#/#.#.#/#..##/#...#/#...#/#...#',
    O: '.###./#...#/#...#/#...#/#...#/#...#/.###.', P: '####./#...#/#...#/####./#..../#..../#....',
    Q: '.###./#...#/#...#/#...#/#.#.#/#..#./.##.#', R: '####./#...#/#...#/####./#.#../#..#./#...#',
    S: '.####/#..../#..../.###./....#/....#/####.', T: '#####/..#../..#../..#../..#../..#../..#..',
    U: '#...#/#...#/#...#/#...#/#...#/#...#/.###.', V: '#...#/#...#/#...#/#...#/#...#/.#.#./..#..',
    W: '#...#/#...#/#...#/#.#.#/#.#.#/#.#.#/.#.#.', X: '#...#/#...#/.#.#./..#../.#.#./#...#/#...#',
    Y: '#...#/#...#/.#.#./..#../..#../..#../..#..', Z: '#####/....#/...#./..#../.#.../#..../#####',
    0: '.###./#...#/#..##/#.#.#/##..#/#...#/.###.', 1: '..#../.##../..#../..#../..#../..#../.###.',
    2: '.###./#...#/....#/...#./..#../.#.../#####', 3: '####./....#/....#/.###./....#/....#/####.',
    4: '...#./..##./.#.#./#..#./#####/...#./...#.', 5: '#####/#..../####./....#/....#/#...#/.###.',
    6: '.###./#..../#..../####./#...#/#...#/.###.', 7: '#####/....#/...#./..#../.#.../.#.../.#...',
    8: '.###./#...#/#...#/.###./#...#/#...#/.###.', 9: '.###./#...#/#...#/.####/....#/....#/.###.',
    '.': '...../...../...../...../...../...../..#..', ',': '...../...../...../...../...../..#../.#...',
    '!': '..#../..#../..#../..#../..#../...../..#..', '?': '.###./#...#/....#/...#./..#../...../..#..',
    "'": '..#../..#../.#.../...../...../...../.....', ':': '...../..#../...../...../...../..#../.....',
    ';': '...../..#../...../...../..#../.#.../.....', '-': '...../...../...../.###./...../...../.....',
    '$': '..#../.####/#.#../.###./..#.#/####./..#..', '#': '.#.#./.#.#./#####/.#.#./#####/.#.#./.#.#.',
    '/': '....#/....#/...#./..#../.#.../#..../#....', '(': '...#./..#../.#.../.#.../.#.../..#../...#.',
    ')': '.#.../..#../...#./...#./...#./..#../.#...', '%': '##..#/##..#/...#./..#../.#.../#..##/#..##',
    '"': '.#.#./.#.#./...../...../...../...../.....', '+': '...../..#../..#../#####/..#../..#../.....',
    '=': '...../...../#####/...../#####/...../.....', '*': '...../#.#.#/.###./#####/.###./#.#.#/.....',
    '>': '.#.../..#../...#./....#/...#./..#../.#...', '<': '...#./..#../.#.../#..../.#.../..#../...#.',
    '♥': '...../.#.#./#####/#####/.###./..#../.....', '→': '...../..#../...#./#####/...#./..#../.....',
    '←': '...../..#../.#.../#####/.#.../..#../.....', '«': '...../..#.#/.#.#./#.#../.#.#./..#.#/.....',
    '»': '...../#.#../.#.#./..#.#/.#.#./#.#../.....', ' ': '...../...../...../...../...../...../.....',
  };
  const FONT = {};
  for (const k in FONT_SRC) FONT[k] = FONT_SRC[k].split('/');
  const ACCENTS = { 'É': 'E1', 'È': 'E2', 'Ê': 'E3', 'Ë': 'E4', 'À': 'A2', 'Â': 'A3', 'Î': 'I3', 'Ï': 'I4', 'Ô': 'O3', 'Û': 'U3', 'Ù': 'U2', 'Ü': 'U4', 'Ç': 'C5' };
  const MARKS = { 1: ['...#.', '..#..'], 2: ['.#...', '..#..'], 3: ['..#..', '.#.#.'], 4: ['.#.#.', '.....'] };
  const CEDILLE = ['..#..', '.##..'];
  const normText = (t) => String(t).replace(/…/g, '...').replace(/[—–]/g, '-').toLocaleUpperCase('fr-CA');
  const textCache = new Map();
  function textCanvas(t, color) {
    const s = normText(t), key = color + '|' + s;
    let c = textCache.get(key);
    if (c) return c;
    const [cv, g] = mkCanvas(Math.max(1, s.length * 6), 12);
    g.fillStyle = color;
    for (let i = 0; i < s.length; i++) {
      let ch = s[i], mark = 0;
      if (ACCENTS[ch]) { mark = +ACCENTS[ch][1]; ch = ACCENTS[ch][0]; }
      const src = FONT[ch] || FONT['?'];
      const ox = i * 6;
      for (let y = 0; y < 7; y++) for (let x = 0; x < 5; x++) if (src[y][x] === '#') g.fillRect(ox + x, 2 + y, 1, 1);
      const m = mark === 5 ? CEDILLE : MARKS[mark];
      const my = mark === 5 ? 9 : 0;
      if (m) for (let y = 0; y < 2; y++) for (let x = 0; x < 5; x++) if (m[y][x] === '#') g.fillRect(ox + x, my + y, 1, 1);
    }
    textCache.set(key, cv);
    return cv;
  }
  const textWidth = (t, s = 1) => (normText(t).length * 6 - 1) * s;
  function drawText(t, x, y, color = '#fff', o = {}) {
    const s = o.scale || 1;
    const c = textCanvas(t, color);
    const w = textWidth(t, s);
    let dx = x;
    if (o.align === 'center') dx = x - Math.floor(w / 2);
    else if (o.align === 'right') dx = x - w;
    dx = Math.round(dx); y = Math.round(y);
    if (o.shadow) ctx.drawImage(textCanvas(t, o.shadow), dx + s, y + s, c.width * s, c.height * s);
    ctx.drawImage(c, dx, y, c.width * s, c.height * s);
  }
  function wrap(text, max) {
    const out = []; let line = '';
    for (const word of String(text).split(' ')) {
      if (!line) line = word;
      else if ((line + ' ' + word).length <= max) line += ' ' + word;
      else { out.push(line); line = word; }
    }
    if (line) out.push(line);
    return out;
  }

  // ------------------------------------------------------------------ sprites
  function sprite(rows, pal, outline) {
    let grid = rows.map((r) => r.split(''));
    const w0 = grid[0].length;
    grid.forEach((r, i) => { if (r.length !== w0) throw new Error('Sprite : ligne ' + i + ' a ' + r.length + ' au lieu de ' + w0); });
    if (outline) {
      const h = grid.length + 2, w = w0 + 2;
      const g2 = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => (grid[y - 1] && grid[y - 1][x - 1]) || '.'));
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (g2[y][x] !== '.') continue;
        const n = [[0, 1], [0, -1], [1, 0], [-1, 0]].some(([dx, dy]) => {
          const v = g2[y + dy] && g2[y + dy][x + dx];
          return v && v !== '.' && v !== 'o';
        });
        if (n) g2[y][x] = 'o';
      }
      grid = g2;
    }
    const [c, g] = mkCanvas(grid[0].length, grid.length);
    grid.forEach((r, y) => r.forEach((ch, x) => {
      if (ch === '.') return;
      const col = ch === 'o' ? outline : pal[ch];
      if (!col) throw new Error('Sprite : couleur manquante pour « ' + ch + ' »');
      rect(g, x, y, 1, 1, col);
    }));
    return c;
  }
  const flashPal = (pal) => { const o = {}; for (const k in pal) o[k] = '#ffffff'; return o; };
  const OUT = '#16121c';

  // Simon : cheveux bruns courts, lunettes bleues, barbe de quelques jours,
  // polo blanc rayé turquoise et marine, pantalon beige. Air bougon de série.
  const SIMON_TETE = [
    '......HHHH......',
    '....HHHHHHHH....',
    '...HHHHHHHHHH...',
    '..HHHHHHHHHHHH..',
    '..HHHSSSSSSSHH..',
    '..HkkSSSSSSkkH..',
    '..sSSkkSSkkSSs..',
    '..sBBBBBBBBBBs..',
    '..SBWkBSSBWkBS..',
    '..SSBBSSSSBBSS..',
    '...SSSSssSSSS...',
    '...DSSSSSSSSD...',
    '...DDkkkkkkDD...',
    '...DkDDDDDDkD...',
    '....DDDDDDDD....',
    '.....WWSSWW.....',
  ];
  const SIMON_CORPS = {
    haut: ['...WWWWWWWWWW...', '..STTTTTTTTTTS..', '..SWWWWWWWWWWS..', '..SNNNNNNNNNNS..'],
    hautLance: ['...WWWWWWWWWW...', '..STTTTTTTTTTS..', '..SWWWWWWWWWWSSS', '..SNNNNNNNNNNS..'],
    jambes: ['...PPPPPPPPPP...', '...PPPP..PPPP...', '...PPP....PPP...', '..OOOO....OOOO..'],
    marcheA: ['...PPPPPPPPPP...', '..PPPP...PPPP...', '.PPP......PPP...', '.OOO.......OOO..'],
    marcheB: ['...PPPPPPPPPP...', '....PPPPPPP.....', '.....PPPPP......', '....OOOOOO......'],
    saut: ['...PPPPPPPPPP...', '..PPPPPPPPPPPP..', '..OOOP....POOO..', '................'],
  };
  const PAL_SIMON = { H: '#6e4426', S: '#f2c4a0', s: '#d99c78', k: '#2a1c18', B: '#2f5fd8', W: '#f7f7f7', D: '#b98466', T: '#1ba9b8', N: '#1e2a5c', P: '#d8c194', O: '#5a3a22' };
  const LOOKS = {
    normal: {},
    vert: { S: '#b5cf7a', s: '#8fae55', D: '#7f9b4a' },
    rouge: { S: '#f4a08c', s: '#dd7864', D: '#c77258' },
  };
  const SIMON = {};
  for (const look in LOOKS) {
    const pal = Object.assign({}, PAL_SIMON, LOOKS[look]);
    const T = SIMON_TETE, C = SIMON_CORPS;
    SIMON[look] = {
      repos: sprite([...T, ...C.haut, ...C.jambes], pal, OUT),
      marcheA: sprite([...T, ...C.haut, ...C.marcheA], pal, OUT),
      marcheB: sprite([...T, ...C.haut, ...C.marcheB], pal, OUT),
      saut: sprite([...T, ...C.haut, ...C.saut], pal, OUT),
      lance: sprite([...T, ...C.hautLance, ...C.jambes], pal, OUT),
    };
  }

  // Employés du service à la clientèle (casque d'écoute et sourire forcé)
  const AGENT_HAUT = [
    '................',
    '....hhhhhhh.....',
    '...hhhhhhhhh....',
    '..ghhhhhhhhhg...',
    '..gSSSSSSSSSg...',
    '..gSkkSSSkkSg...',
    '..GSSSSSSSSSG...',
    '..GSSSSsSSSSGm..',
    '...SkSSSSSkSm...',
    '...SSkkkkkSm....',
    '....SSSSSS......',
    '.....SSSS.......',
    '...RRRRRRRRRR...',
    '..RRRRWWRRRRRR..',
    '..SRRRRRRRRRRS..',
    '..SRRRRRRRRRRS..',
    '..SRRRRRRRRRRS..',
    '...RRRRRRRRRR...',
    '...KKKKKKKKKK...',
  ];
  const AGENT_JAMBES = {
    A: ['...KKKK..KKKK...', '...KKKK..KKKK...', '...KKK....KKK...', '...KKK....KKK...', '..OOOO....OOOO..'],
    B: ['....KKKKKKKK....', '.....KKKKKK.....', '.....KKKKKK.....', '......KKKK......', '.....OOOOOO.....'],
  };
  const AGENT_BASE = { k: '#222', g: '#9aa0a8', G: '#3d4148', m: '#3d4148', W: '#ffffff', K: '#2c2c3a', O: '#111' };
  const AGENT_PALS = {
    a1: { h: '#2b1d14', S: '#e8b48f', s: '#c98f6b', R: '#c0392b' },
    a2: { h: '#d4ad3a', S: '#f2c9a5', s: '#d6a47f', R: '#c0392b' },
    a3: { h: '#7a3a1c', S: '#a8714f', s: '#8a573a', R: '#c0392b' },
    chef: { h: '#141414', S: '#e3a98a', s: '#c4876a', R: '#7d3c98', K: '#3a2a44' },
  };
  const AGENTS = {};
  for (const k in AGENT_PALS) {
    const pal = Object.assign({}, AGENT_BASE, AGENT_PALS[k]);
    AGENTS[k] = { A: sprite([...AGENT_HAUT, ...AGENT_JAMBES.A], pal, OUT), B: sprite([...AGENT_HAUT, ...AGENT_JAMBES.B], pal, OUT) };
  }

  // Répondeur automatique volant
  const TEL_CORPS = [
    '...BBBBBBBBBB...',
    '..BBWWWWWWWWBB..',
    '..BBWkkWWkkWBB..',
    '..BBWWWWWWWWBB..',
    '..BBWWkkkkWWBB..',
    '..BBBBBBBBBBBB..',
    '..BBYBYBYBYBBB..',
    '..BBBYBYBYBBBB..',
    '...BBBBBBBBBB...',
    '................',
  ];
  const PAL_TEL = { B: '#3a3f4b', W: '#b8f0c8', k: '#1d3a2a', Y: '#f4d03f', g: '#c8c8c8' };
  const TEL = {
    A: sprite(['......gggg......', '.......gg.......', ...TEL_CORPS], PAL_TEL, OUT),
    B: sprite(['....gggggggg....', '.......gg.......', ...TEL_CORPS], PAL_TEL, OUT),
  };

  // Le grand patron : Réjean Rancourt, PDG des Pinottes Royales inc.
  const BOSS_HAUT = [
    '........ssssssss........',
    '......ssssssssssss......',
    '.....ssssssssssssss.....',
    '....GsssssssssssssG.....',
    '....GGSSSSSSSSSSSGG.....',
    '....GSkkkSSSSkkkSSG.....',
    '....SSSkWSSSSkWSSSS.....',
    '...sSSSSSSSssSSSSSSs....',
    '...sSSSSSssssSSSSSSs....',
    '....SMMMMMMMMMMMMMS.....',
    '...MMMMMMMMMMMMMMMMM....',
    '....SSSSkkkkkkSSSSS.....',
    '.....SSSSSSSSSSSSS......',
    '......SSSSSSSSSSS.......',
    '.....CCCWWWWWWWCCC......',
    '...CCCCCWWYYYWWCCCCC....',
    '..CCCCCCCWYYYWCCCCCCC...',
    '.CCCCCCCCCWYWCCCCCCCCC..',
    '.CCCCCCCCCWYWCCCCCCCCC..',
    '.SCCCCCCCCWYWCCCCCCCCS..',
    '.SCCCCCCCCCYCCCCCCCCCS..',
    '..CCCCCCCCCCCCCCCCCCC...',
    '..CCCCCCCCCCCCCCCCCCC...',
    '..KKKKKKKKYKKKKKKKKKK...',
    '..CCCCCCCCCCCCCCCCCCC...',
  ];
  const BOSS_JAMBES = {
    A: ['...CCCCCCCC.CCCCCCCC....', '...CCCCCCC...CCCCCCC....', '...CCCCCC.....CCCCCC....', '...CCCCCC.....CCCCCC....', '...CCCCCC.....CCCCCC....', '..KKKKKKK.....KKKKKKK...', '..KKKKKKK.....KKKKKKK...'],
    B: ['...CCCCCCCC.CCCCCCCC....', '....CCCCCCC.CCCCCCC.....', '....CCCCCC...CCCCCC.....', '.....CCCCC...CCCCC......', '.....CCCCC...CCCCC......', '....KKKKKK...KKKKKK.....', '....KKKKKK...KKKKKK.....'],
  };
  const PAL_BOSS = { s: '#f6c7a2', S: '#e8a47c', G: '#c8c8c8', k: '#222', W: '#fff', M: '#6b6b6b', C: '#2e4d2e', Y: '#e3b23c', K: '#1a1a1a' };
  const PAL_BOSS_FACHE = Object.assign({}, PAL_BOSS, { S: '#e8766a', s: '#f19484' });
  const BOSS = {
    A: sprite([...BOSS_HAUT, ...BOSS_JAMBES.A], PAL_BOSS, OUT),
    B: sprite([...BOSS_HAUT, ...BOSS_JAMBES.B], PAL_BOSS, OUT),
    fA: sprite([...BOSS_HAUT, ...BOSS_JAMBES.A], PAL_BOSS_FACHE, OUT),
    fB: sprite([...BOSS_HAUT, ...BOSS_JAMBES.B], PAL_BOSS_FACHE, OUT),
    flash: sprite([...BOSS_HAUT, ...BOSS_JAMBES.A], flashPal(PAL_BOSS), '#ffffff'),
  };

  const IMG = {
    peanut: sprite(['.HH..HH.', 'HhHHHHhH', 'HHHhHHHH', '.HH..HH.'], { H: '#d9a35b', h: '#a8743a' }, '#3a2410'),
    pourrie: sprite(['.HH..HH.', 'HhHHHHhH', 'HHHhHHHH', '.HH..HH.'], { H: '#9bb54a', h: '#5d7a24' }, '#1f2e0c'),
    papier: sprite(['WWWWW.', 'WkkkWW', 'WWWWWW', 'WkkkkW', 'WWWWWW', 'WkkkkW', 'WWWWWW'], { W: '#ffffff', k: '#8899bb' }, '#333344'),
    plainte: sprite(['WWWWWW..', 'WWWWWWW.', 'WWWRRWWW', 'WWWRRWWW', 'WWWRRWWW', 'WWWWWWWW', 'WWWRRWWW', 'WWWWWWWW'], { W: '#ffffff', R: '#d63030' }, '#222222'),
    cafe: sprite(['..w..w..', '.w..w...', 'WWWWWW..', 'WRRRRWW.', 'WWWWWW.W', 'WWWWWWW.', 'WWWWWW..', '.WWWW...'], { W: '#f5f5f5', R: '#8a5a2b', w: '#cfd8e0' }, '#222222'),
    sac: sprite(['.YYYYYY.', 'YYYYYYYY', 'YRRRRRRY', 'YRHHHHRY', 'YRHhhHRY', 'YRRRRRRY', 'YYYYYYYY'], { Y: '#e8c23a', R: '#c0392b', H: '#d9a35b', h: '#a8743a' }, '#222222'),
    cheque: sprite(['WWWWWWWWWWWW', 'WGGGWWWWWWWW', 'WWWWWWWWGGGW', 'WGGGGGGGWWWW', 'WWWWWWWWWWWW'], { W: '#e9f5e1', G: '#3c8d40' }, '#1d3d1e'),
  };

  // ------------------------------------------------------------------ niveau
  const MAP = Array.from({ length: ROWS }, () => Array(COLS).fill('.'));
  const fill = (x0, x1, y0, y1, ch) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) MAP[y][x] = ch; };
  const sol = (x0, x1) => fill(x0, x1, 9, 10, '#');
  const bloc = (x, y, w, h) => fill(x, x + w - 1, y, y + h - 1, 'X');
  const plate = (x, y, w) => fill(x, x + w - 1, y, y, '-');
  sol(0, 36); sol(39, 80); sol(83, 130); sol(133, COLS - 1);
  bloc(33, 7, 1, 2);
  plate(43, 6, 4);
  bloc(60, 8, 1, 1); bloc(61, 7, 1, 2); bloc(62, 6, 1, 3);
  plate(66, 6, 3); plate(71, 4, 3);
  bloc(90, 7, 1, 2);
  plate(94, 6, 2);
  bloc(98, 6, 2, 3);
  bloc(127, 7, 2, 2);
  plate(156, 6, 3);
  plate(172, 6, 3); plate(182, 6, 3);

  // [type, colonne, rangée] (rangée = dessous des pieds, ou centre pour le répondeur)
  const ENNEMIS = [
    ['agent', 28], ['agent', 46], ['tel', 50, 5], ['agent', 54], ['chef', 70], ['agent', 76],
    ['tel', 88, 4], ['agent', 93], ['tel', 96, 4], ['agent', 112], ['agent', 118], ['agent', 124],
    ['chef', 127.5, 7], ['tel', 140, 5], ['agent', 145], ['agent', 160],
  ];
  const PLAINTES = [
    [24, 7], [25, 7], [26, 7], [36.6, 6], [37.5, 5], [38.4, 6],
    [43, 5], [44, 5], [45, 5], [46, 5], [62, 5], [66, 5], [67, 5], [68, 5], [71, 3], [72, 3], [73, 3],
    [81.5, 6], [85, 8], [86, 8], [87, 8], [90, 6], [98, 5], [99, 5],
    [108, 7], [115, 6], [121, 7], [131.5, 6], [132.5, 6], [138, 8], [139, 8],
    [156, 5], [157, 5], [158, 5], [163, 8], [164, 8], [165, 8],
  ];
  const CAFES = [[35, 8], [75, 8], [94, 5], [149, 8], [177, 5]];

  const SECTIONS = [
    { x0: 22, x1: 61, mur: '#e8dcc0', lambris: '#b89c6e', tapis: '#5a6b8c', tapis2: '#4a5a78' },
    { x0: 61, x1: 106, mur: '#d5dbe0', lambris: '#8fa1b0', tapis: '#6a6f7a', tapis2: '#585d68' },
    { x0: 106, x1: 151, mur: '#dde6cf', lambris: '#9fb28a', tapis: '#7a6a5a', tapis2: '#66584a' },
    { x0: 151, x1: 168, mur: '#cdb79c', lambris: '#7a4e30', tapis: '#7b2d2d', tapis2: '#652424' },
    { x0: 168, x1: COLS, mur: '#c4a57c', lambris: '#5c3a22', tapis: '#8e1f2a', tapis2: '#751822' },
  ];
  const sectionAt = (tx) => SECTIONS.find((s) => tx >= s.x0 && tx < s.x1) || null;

  function makeTile(fn) { const [c, g] = mkCanvas(TS, TS); fn(g); return c; }
  const TILE = {
    trottoirHaut: makeTile((g) => {
      rect(g, 0, 0, 16, 16, '#a3a7ad'); rect(g, 0, 0, 16, 3, '#f4f8ff'); rect(g, 0, 3, 16, 1, '#d8dee8');
      rect(g, 0, 4, 16, 1, '#8d9298'); rect(g, 15, 4, 1, 12, '#8d9298'); rect(g, 3, 9, 1, 1, '#b9bdc2'); rect(g, 10, 12, 1, 1, '#b9bdc2');
    }),
    trottoirBas: makeTile((g) => { rect(g, 0, 0, 16, 16, '#6f747b'); rect(g, 4, 5, 1, 1, '#7d8289'); rect(g, 11, 10, 1, 1, '#7d8289'); }),
    classeur: makeTile((g) => {
      rect(g, 0, 0, 16, 16, '#5d656c'); rect(g, 1, 1, 14, 14, '#8e979f'); rect(g, 1, 7, 14, 1, '#5d656c');
      rect(g, 6, 3, 4, 2, '#4a5056'); rect(g, 6, 10, 4, 2, '#4a5056'); rect(g, 1, 1, 14, 1, '#aeb6bd');
    }),
    bureau: makeTile((g) => { rect(g, 0, 0, 16, 5, '#7a5028'); rect(g, 0, 0, 16, 2, '#c48b50'); rect(g, 0, 2, 16, 2, '#a8723e'); }),
  };
  for (const s of SECTIONS) {
    s.haut = makeTile((g) => {
      rect(g, 0, 0, 16, 16, s.tapis); rect(g, 0, 0, 16, 2, '#2a2a30'); rect(g, 0, 2, 16, 1, s.tapis2);
      for (let i = 0; i < 6; i++) rect(g, (i * 7 + 3) % 16, 5 + ((i * 5) % 10), 1, 1, s.tapis2);
    });
    s.bas = makeTile((g) => { rect(g, 0, 0, 16, 16, s.tapis2); rect(g, 5, 6, 1, 1, s.tapis); rect(g, 12, 12, 1, 1, s.tapis); });
  }

  const T = (tx) => tx * TS;
  const DECOR = [
    { t: 'lampadaire', x: T(1) + 4 },
    { t: 'distrib', x: T(4) },
    { t: 'lampadaire', x: T(11) },
    { t: 'facade', x: T(16) },
    { t: 'affiche', x: T(22) + 4, y: 22, w: 124, txt: 'VOTRE SATISFACTION EST NOTRE PRIORITÉ*', bg: '#fff7d6', fg: '#8a1c1c' },
    { t: 'affiche', x: T(22) + 4, y: 50, w: 124, txt: "*CONDITIONS S'APPLIQUENT", bg: '#fff7d6', fg: '#555' },
    { t: 'accueil', x: T(25) },
    { t: 'plante', x: T(31) },
    { t: 'affiche', x: T(34) + 4, y: 34, w: 76, txt: 'TROU EN RÉNOVATION DEPUIS 2019', bg: '#ffd23f', fg: '#222' },
    { t: 'cones', x: T(36) + 4 }, { t: 'cones', x: T(39) + 4 },
    { t: 'fenetre', x: T(42) },
    { t: 'horloge', x: T(48) + 4, y: 26 },
    { t: 'fenetre', x: T(51) },
    { t: 'affiche', x: T(55), y: 24, w: 72, txt: 'SERVICE À LA CLIENTÈLE →', bg: '#1f3a6b', fg: '#fff' },
    { t: 'cloison', x: T(63) }, { t: 'cloison', x: T(68) + 8 }, { t: 'cloison', x: T(74) },
    { t: 'affiche', x: T(64), y: 20, w: 88, txt: 'EMPLOYÉ DU MOIS : PERSONNE', bg: '#ffffff', fg: '#1f3a6b' },
    { t: 'affiche', x: T(76), y: 26, w: 104, txt: "PAS DE REMBOURSEMENT. PAS D'ÉCHANGE. PAS DE PROBLÈME.", bg: '#ffffff', fg: '#8a1c1c' },
    { t: 'cones', x: T(80) + 4 }, { t: 'cones', x: T(83) + 4 },
    { t: 'fontaine', x: T(85) },
    { t: 'cloison', x: T(91) + 8 },
    { t: 'fenetre', x: T(101) }, { t: 'plante', x: T(104) },
    { t: 'affiche', x: T(107), y: 20, w: 128, txt: "FILE D'ATTENTE - TEMPS ESTIMÉ : 4 H 12", bg: '#2d5a27', fg: '#fff' },
    { t: 'poteaux', x: T(108), x2: T(126) },
    { t: 'affiche', x: T(116), y: 54, w: 96, txt: 'VOTRE APPEL EST IMPORTANT POUR NOUS', bg: '#fff', fg: '#2d5a27' },
    { t: 'cones', x: T(130) + 4 }, { t: 'cones', x: T(133) + 4 },
    { t: 'horloge', x: T(136), y: 28 },
    { t: 'fenetre', x: T(141) },
    { t: 'affiche', x: T(152), y: 26, w: 110, txt: 'NOS PINOTTES : FRAÎCHES DEPUIS 1987 (ENVIRON)', bg: '#f4ead5', fg: '#5c3a22' },
    { t: 'affiche', x: T(160) + 8, y: 30, w: 80, txt: 'BUREAU DU PDG →', bg: '#5c3a22', fg: '#f2c94c' },
    { t: 'plante', x: T(166) },
    { t: 'portrait', x: T(170), y: 22 },
    { t: 'graphique', x: T(176), y: 24 },
    { t: 'affiche', x: T(181) + 8, y: 24, w: 100, txt: 'RÉJEAN RANCOURT PDG', bg: '#2e4d2e', fg: '#e3b23c' },
  ];

  // ------------------------------------------------------------------ textes
  const LIGNES_AGENT = ['VOTRE APPEL EST IMPORTANT POUR NOUS!', 'VEUILLEZ PATIENTER...', 'AVEZ-VOUS ESSAYÉ DE LES REDÉMARRER?', "CE N'EST PAS MON DÉPARTEMENT.", 'JE VOUS TRANSFÈRE!', 'AVEZ-VOUS VOTRE NUMÉRO DE DOSSIER?', "C'EST NORMAL, C'EST LE GOÛT.", 'REMPLISSEZ LE FORMULAIRE 27-B.', 'NOTRE SYSTÈME EST EN PANNE.', 'JE SUIS EN PAUSE.'];
  const LIGNES_CHEF = ['TENEZ, UN FORMULAIRE!', 'EN TRIPLICATA!', 'SIGNEZ ICI, ICI ET ICI.', "C'EST LA POLITIQUE!"];
  const LIGNES_TEL = ['FAITES LE 1 POUR LE FRANÇAIS.', 'FAITES LE 9 POUR RÉPÉTER.', 'BIP... BOUP...', "TEMPS D'ATTENTE : 3 H 47.", 'TOUS NOS AGENTS SONT OCCUPÉS.'];
  const LIGNES_KO = ['PLAINTE TRANSFÉRÉE!', 'DOSSIER FERMÉ!', 'PAUSE CAFÉ!', "JE M'EN VAS EN VACANCES!", 'BON, BON...', 'OUCH!'];
  const LIGNES_AIE = ['TABARNOUCHE!', 'VOYONS DONC!', 'SÉRIEUX, LÀ?', 'AYOYE!', "C'EST PAS VRAI!"];
  const LIGNES_MORT = ['ÇA VA FAIRE!', "J'AI PUS DE PATIENCE!", 'JE REVIENS TANTÔT...'];
  const LIGNES_ATTENTE = ['LES PEANUTS SONT RANCES...', 'ÇA PREND-TU UN NUMÉRO?', 'JE VEUX PARLER AU GÉRANT!', "J'AI PAS TOUTE LA JOURNÉE!"];
  const LIGNES_BOSS_LANCE = ['GOÛTEZ À NOTRE NOUVELLE RECETTE!', 'DES PINOTTES DE COLLECTION!', "C'EST CROQUANT, NON?"];
  const LIGNES_BOSS_AIE = ['AÏE! PAS DANS LE COMPLET!', "J'APPELLE MON AVOCAT!", "C'EST LA FAUTE DU TRANSPORTEUR!", 'AVEZ-VOUS GARDÉ LA FACTURE?', 'OUILLE!'];

  // ------------------------------------------------------------------ état
  const G = {
    state: 'titre', t: 0, clock: 0, flags: {}, paused: false,
    camX: 0, shake: 0, banner: null,
    player: null, enemies: [], shots: [], hostile: [], pickups: [], parts: [], popups: [],
    boss: null, arenaLocked: false, checkpointX: 52, cp: null,
    lives: 3, stats: null, sacRance: null, cheque: null, showCheque: false, enemyTalkCd: 0,
    debug: { invincible: false },
  };
  function setState(s) { G.state = s; G.t = 0; G.flags = {}; }
  function at(time, fn) { if (G.t >= time && !G.flags[time]) { G.flags[time] = true; fn(); } }

  function makePlayer(x) {
    return { x, y: GROUND_Y - 22, w: 10, h: 22, vx: 0, vy: 0, onGround: true, face: 1, coyote: 0, jumpBuf: 0, inv: 0, knock: 0,
      hp: 3, throwCd: 0, throwAnim: 0, anim: 0, bubble: null, frozen: 0, idleT: 0, look: 'normal', steam: 0, holdBag: false, bounce: false };
  }
  function makeEnemy([type, tx, row]) {
    const e = { type, x: tx * TS + 2, y: 0, w: 12, h: 22, vx: 0, vy: 0, dir: -1, face: -1, anim: Math.random(), active: false,
      dead: false, talkCd: rand(0.5, 3), cd: 1.2, throwT: 0, bubble: null, onGround: false };
    if (type === 'tel') { e.w = 14; e.h = 10; e.x0 = e.x; e.y0 = row * TS; e.y = e.y0; }
    else e.y = (row || 9) * TS - e.h;
    e.pal = type === 'chef' ? 'chef' : pick(['a1', 'a2', 'a3']);
    e.speed = tx >= 106 && tx < 130 ? 16 : 28;
    return e;
  }
  function makeBoss() {
    return { x: T(182), y: GROUND_Y - 30, w: 20, h: 30, vx: 0, vy: 0, hp: 14, max: 14, state: 'attente', t: 0, dur: 2, face: -1,
      inv: 0, anim: 0, onGround: true, bubble: null, talkCd: 0, battu: false, flags: {} };
  }
  function newGame() {
    G.player = makePlayer(-24);
    G.enemies = ENNEMIS.map(makeEnemy);
    G.pickups = PLAINTES.map(([tx, ty]) => ({ kind: 'plainte', x: tx * TS + 4, y: ty * TS + 3, w: 8, h: 8, ph: Math.random() * 6 }))
      .concat(CAFES.map(([tx, ty]) => ({ kind: 'cafe', x: tx * TS + 4, y: ty * TS + 4, w: 8, h: 8, ph: 0 })));
    G.boss = makeBoss();
    G.shots = []; G.hostile = []; G.parts = []; G.popups = [];
    G.arenaLocked = false; G.checkpointX = 52; G.cp = { x: T(150), on: false };
    G.lives = 3; G.camX = 0; G.shake = 0; G.banner = null; G.sacRance = null; G.cheque = null; G.showCheque = false; G.paused = false;
    G.stats = { plaintes: 0, total: PLAINTES.length, ko: 0, peanuts: 0, temps: 0, morts: 0 };
  }

  // ------------------------------------------------------------------ physique
  function tileAt(tx, ty) {
    if (tx < 0 || tx >= COLS) return '#';
    if (G.arenaLocked && tx === ARENA_C0 - 1 && ty < ROWS) return '#';
    if (ty < 0 || ty >= ROWS) return '.';
    return MAP[ty][tx];
  }
  const isSolid = (ch) => ch === '#' || ch === 'X';
  function moveBody(e, dt) {
    e.hitWall = false; e.onGround = false;
    e.x += e.vx * dt;
    const top = Math.floor(e.y / TS), bot = Math.floor((e.y + e.h - 0.01) / TS);
    if (e.vx > 0) {
      const tx = Math.floor((e.x + e.w) / TS);
      for (let ty = top; ty <= bot; ty++) if (isSolid(tileAt(tx, ty))) { e.x = tx * TS - e.w - 0.01; e.vx = 0; e.hitWall = true; break; }
    } else if (e.vx < 0) {
      const tx = Math.floor(e.x / TS);
      for (let ty = top; ty <= bot; ty++) if (isSolid(tileAt(tx, ty))) { e.x = (tx + 1) * TS + 0.01; e.vx = 0; e.hitWall = true; break; }
    }
    const prevBottom = e.y + e.h;
    e.y += e.vy * dt;
    const l = Math.floor(e.x / TS), r = Math.floor((e.x + e.w - 0.01) / TS);
    if (e.vy >= 0) {
      const ty = Math.floor((e.y + e.h) / TS);
      for (let tx = l; tx <= r; tx++) {
        const ch = tileAt(tx, ty);
        if (isSolid(ch) || (ch === '-' && prevBottom <= ty * TS + 0.5)) { e.y = ty * TS - e.h; e.vy = 0; e.onGround = true; break; }
      }
    } else {
      const ty = Math.floor(e.y / TS);
      for (let tx = l; tx <= r; tx++) if (isSolid(tileAt(tx, ty))) { e.y = (ty + 1) * TS; e.vy = 0; break; }
    }
  }

  // ------------------------------------------------------------------ effets
  function say(ent, text, dur = 2.2, angry = false) {
    ent.bubble = { lines: wrap(normText(text), 22), t: dur, angry };
    Audio.sfx('bla');
  }
  function popup(x, y, text, color = '#fff') { G.popups.push({ x, y, text, color, t: 1.1 }); }
  function puff(x, y, n = 8, col = '#ffffff') {
    for (let i = 0; i < n; i++) {
      G.parts.push({ x, y, vx: rand(-60, 60), vy: rand(-80, 10), t: rand(0.3, 0.6), max: 0.6, col: i % 2 ? col : '#c9c9c9', s: pick([2, 3]), g: 80 });
    }
  }
  function steamFrom(p) {
    for (const side of [0, 1]) {
      G.parts.push({ x: p.x + (side ? p.w + 1 : -2), y: p.y + 4, vx: side ? rand(10, 30) : rand(-30, -10), vy: rand(-50, -30), t: 0.6, max: 0.6, col: '#f0f0f0', s: 3, g: -20 });
    }
  }
  function banner(text, dur = 1.6, color = '#ffd36b') { G.banner = { text, t: dur, color }; }

  // ------------------------------------------------------------------ joueur
  function updatePlayer(p, dt, controllable) {
    const ctl = controllable && p.frozen <= 0;
    let dir = 0;
    if (ctl && p.knock <= 0) dir = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    if (dir) {
      p.vx += dir * ACC * dt * (Math.sign(p.vx) === -dir ? 2 : 1);
      p.vx = clamp(p.vx, -RUN, RUN);
      p.face = dir;
    } else if (p.knock <= 0) {
      const f = FRIC * dt;
      p.vx = Math.abs(p.vx) <= f ? 0 : p.vx - Math.sign(p.vx) * f;
    }
    p.jumpBuf -= dt;
    if (ctl && pressed.jump) p.jumpBuf = 0.12;
    p.coyote = p.onGround ? 0.1 : p.coyote - dt;
    if (p.jumpBuf > 0 && p.coyote > 0) {
      p.vy = -JUMPV; p.coyote = 0; p.jumpBuf = 0; p.onGround = false; p.bounce = false;
      Audio.sfx('saut');
    }
    if (!keys.jump && p.vy < -140 && !p.bounce) p.vy = -140;
    p.vy = Math.min(p.vy + GRAV * dt, MAXFALL);
    moveBody(p, dt);
    if (p.onGround) p.bounce = false;
    p.throwCd -= dt; p.throwAnim -= dt; p.inv -= dt; p.knock -= dt;
    if (ctl && pressed.throw && p.throwCd <= 0) throwPeanut(p);
    p.anim += Math.abs(p.vx) > 5 ? dt : 0;
    if (p.steam > 0) { p.steam -= dt; if (Math.floor(G.clock * 12) % 2 === 0) steamFrom(p); }
    if (ctl && G.state === 'jeu') {
      p.idleT = Math.abs(p.vx) < 1 && p.onGround ? p.idleT + dt : 0;
      if (p.idleT > 6) { p.idleT = -4; say(p, pick(LIGNES_ATTENTE), 2.2); }
    }
  }
  function throwPeanut(p) {
    G.shots.push({ x: p.face > 0 ? p.x + p.w : p.x - 8, y: p.y + 7, w: 8, h: 4, vx: p.face * 230 + p.vx * 0.3, vy: -70, t: 1.1 });
    p.throwCd = 0.28; p.throwAnim = 0.15;
    G.stats.peanuts++;
    Audio.sfx('lance');
  }
  function hurtPlayer(srcX) {
    const p = G.player;
    if (p.inv > 0 || G.state !== 'jeu' || G.debug.invincible) return;
    p.hp--; p.inv = 1.6; p.knock = 0.25;
    p.vx = (p.x + p.w / 2 < srcX ? -1 : 1) * 140; p.vy = -200; p.onGround = false;
    G.shake = 0.2;
    Audio.sfx('aie');
    if (p.hp <= 0) killPlayer(false);
    else say(p, pick(LIGNES_AIE), 1.4, true);
  }
  function killPlayer(fell) {
    const p = G.player;
    p.hp = 0; p.vx = 0; p.look = 'rouge'; p.steam = 1.5; p.inv = 0;
    G.lives--; G.stats.morts++;
    setState('mort');
    G.fell = fell;
    Audio.stop(); Audio.sfx('mort');
    if (fell) popup(p.x, ROWS * TS - 30, 'AAAAAH!', '#ff6b6b');
    else say(p, pick(LIGNES_MORT), 2, true);
  }
  function respawn() {
    const p = G.player;
    const x = G.checkpointX;
    Object.assign(p, makePlayer(x));
    p.inv = 1.5;
    G.shots = []; G.hostile = [];
    if (!G.boss.battu) {
      G.boss = makeBoss();
      G.arenaLocked = false;
    }
    G.camX = clamp(p.x + p.w / 2 - W * 0.42, 0, COLS * TS - W);
    setState('jeu');
    banner(pick(['ON RECOMMENCE!', 'PRENEZ UN NUMÉRO...', 'DE RETOUR!']), 1.4);
    Audio.play('niveau');
  }

  // ------------------------------------------------------------------ ennemis
  function updateEnemy(e, dt) {
    const p = G.player;
    if (!e.active) { if (Math.abs(e.x - p.x) < W * 0.8) e.active = true; else return; }
    if (Math.abs(e.x - p.x) > W * 1.5) return;
    e.anim += dt;
    const dx = (p.x + p.w / 2) - (e.x + e.w / 2), dy = (p.y + p.h / 2) - (e.y + e.h / 2);
    if (e.type === 'agent') {
      e.vy = Math.min(e.vy + GRAV * dt, MAXFALL);
      e.vx = e.dir * e.speed;
      moveBody(e, dt);
      if (e.hitWall) e.dir *= -1;
      else if (e.onGround) {
        const fx = e.dir > 0 ? e.x + e.w + 1 : e.x - 1;
        const ch = tileAt(Math.floor(fx / TS), Math.floor((e.y + e.h + 2) / TS));
        if (!(isSolid(ch) || ch === '-')) e.dir *= -1;
      }
      e.face = e.dir;
    } else if (e.type === 'chef') {
      e.vy = Math.min(e.vy + GRAV * dt, MAXFALL); e.vx = 0;
      moveBody(e, dt);
      e.face = dx < 0 ? -1 : 1;
      e.cd -= dt; e.throwT -= dt;
      if (e.cd <= 0 && Math.abs(dx) < 170 && Math.abs(dy) < 90) {
        G.hostile.push({ kind: 'papier', x: e.x + 3, y: e.y + 6, w: 6, h: 7, vx: e.face * 95, vy: -120, g: 260, t: 3 });
        e.cd = 2.4; e.throwT = 0.3;
        Audio.sfx('papier');
      }
    } else if (e.type === 'tel') {
      e.x = e.x0 + Math.sin(e.anim * 1.2) * 28;
      e.y = e.y0 + Math.sin(e.anim * 3) * 6;
      e.face = Math.cos(e.anim * 1.2) >= 0 ? 1 : -1;
    }
    e.talkCd -= dt;
    if (e.talkCd <= 0 && G.enemyTalkCd <= 0 && Math.abs(dx) < 120 && !e.bubble) {
      const lines = e.type === 'chef' ? LIGNES_CHEF : e.type === 'tel' ? LIGNES_TEL : LIGNES_AGENT;
      say(e, pick(lines), 2.2);
      e.talkCd = rand(5, 9); G.enemyTalkCd = 1.6;
    }
  }
  function killEnemy(e, how) {
    e.dead = true;
    puff(e.x + e.w / 2, e.y + e.h / 2, 10);
    popup(e.x + e.w / 2, e.y - 4, pick(LIGNES_KO), how === 'stomp' ? '#ffd36b' : '#9fe3ff');
    G.stats.ko++;
    Audio.sfx('ecrase');
  }

  // ------------------------------------------------------------------ boss
  function setBoss(b, s) { b.state = s; b.t = 0; b.thrown = false; b.jumped = false; b.dur = rand(1.2, 2.2); }
  function startBoss() {
    G.arenaLocked = true;
    const p = G.player;
    setBoss(G.boss, 'intro');
    p.frozen = 4.3; p.vx = 0;
    G.hostile = [];
    Audio.play('boss');
  }
  function updateBoss(b, dt) {
    if (b.state === 'attente') return;
    const p = G.player;
    b.t += dt; b.inv -= dt; b.anim += dt; b.talkCd -= dt;
    const dx = (p.x + p.w / 2) - (b.x + b.w / 2);
    const angry = b.hp <= b.max / 2;
    switch (b.state) {
      case 'intro':
        b.face = dx < 0 ? -1 : 1; b.vx = 0;
        if (b.t > 0.3 && !b.flags.s1) { b.flags.s1 = true; say(b, 'AH. MONSIEUR SIMON. NOS PINOTTES SONT 100 % FRAÎCHES.', 2.4); }
        if (b.t > 2.9 && !b.flags.s2) { b.flags.s2 = true; say(b, '... SELON NOS STANDARDS.', 1.5); say(p, 'GRRRR!', 1.2, true); p.steam = 1.2; }
        if (b.t > 4.4) setBoss(b, 'marche');
        break;
      case 'marche':
        if (Math.abs(dx) > 6) b.face = dx < 0 ? -1 : 1;
        b.vx = b.face * (angry ? 62 : 42);
        if (b.t > b.dur) setBoss(b, Math.random() < 0.55 ? 'lance' : 'saute');
        break;
      case 'lance':
        b.vx = 0; b.face = dx < 0 ? -1 : 1;
        if (!b.thrown && b.t > 0.45) {
          b.thrown = true;
          const n = angry ? 4 : 3;
          for (let i = 0; i < n; i++) {
            G.hostile.push({ kind: 'pourrie', x: b.x + b.w / 2 - 4, y: b.y + 8, w: 8, h: 4, vx: b.face * (60 + i * 45), vy: -(210 + i * 20), g: 520, t: 4 });
          }
          Audio.sfx('lance');
          if (b.talkCd <= 0 && Math.random() < 0.6) { say(b, pick(LIGNES_BOSS_LANCE), 1.6); b.talkCd = 3; }
        }
        if (b.t > 1.1) setBoss(b, 'marche');
        break;
      case 'saute':
        if (!b.jumped) { b.jumped = true; b.vy = -390; b.vx = clamp(dx / 0.85, -150, 150); b.onGround = false; }
        else if (b.onGround && b.t > 0.2) {
          G.shake = 0.35; Audio.sfx('atterrit');
          puff(b.x + 2, b.y + b.h, 5, '#d8c194'); puff(b.x + b.w - 2, b.y + b.h, 5, '#d8c194');
          b.vx = 0; setBoss(b, 'marche');
        }
        break;
      case 'battu':
        b.vx = 0;
        if (Math.floor(b.t * 4) % 2 === 0 && b.t < 12) G.parts.push({ x: b.x + rand(0, b.w), y: b.y + 2, vx: rand(-20, 20), vy: -40, t: 0.5, max: 0.5, col: '#7fc8f8', s: 2, g: 200 });
        break;
      default: break;
    }
    b.vy = Math.min(b.vy + GRAV * dt, MAXFALL);
    moveBody(b, dt);
    const minX = T(ARENA_C0) + 2, maxX = COLS * TS - b.w - 2;
    if (b.x < minX) { b.x = minX; b.vx = 0; }
    if (b.x > maxX) { b.x = maxX; b.vx = 0; }
  }
  function damageBoss(n) {
    const b = G.boss;
    if (b.inv > 0 || b.state === 'battu' || b.state === 'intro' || b.state === 'attente') return false;
    b.hp -= n;
    b.inv = n > 1 ? 0.7 : 0.15;
    Audio.sfx('bossTouche');
    popup(b.x + b.w / 2, b.y - 6, '-' + n, '#ff6b6b');
    if (b.hp <= 0) { defeatBoss(); return true; }
    if (b.talkCd <= 0 && Math.random() < 0.45) { say(b, pick(LIGNES_BOSS_AIE), 1.5); b.talkCd = 2.5; }
    return true;
  }
  function defeatBoss() {
    const b = G.boss;
    b.hp = 0; b.battu = true; setBoss(b, 'battu'); b.bubble = null;
    G.hostile = []; G.shots = [];
    G.shake = 0.5;
    Audio.stop();
    G.player.vx = 0;
    setState('victoire');
  }

  // ------------------------------------------------------------------ partie
  function updatePlay(dt) {
    if (pressed.pause) { G.paused = !G.paused; Audio.sfx('pause'); }
    if (G.paused) return;
    G.stats.temps += dt;
    const p = G.player;
    p.frozen -= dt;
    updatePlayer(p, dt, true);
    if (p.y > ROWS * TS + 30) { killPlayer(true); return; }

    G.enemyTalkCd -= dt;
    for (const e of G.enemies) if (!e.dead) updateEnemy(e, dt);
    updateBoss(G.boss, dt);

    // peanuts de Simon
    for (const s of G.shots) {
      s.t -= dt; s.vy += 260 * dt; s.x += s.vx * dt; s.y += s.vy * dt;
      if (isSolid(tileAt(Math.floor((s.x + 4) / TS), Math.floor((s.y + 2) / TS)))) { s.t = 0; puff(s.x + 4, s.y + 2, 3, '#d9a35b'); continue; }
      for (const e of G.enemies) {
        if (!e.dead && e.active && overlap(s, e)) { killEnemy(e, 'peanut'); s.t = 0; break; }
      }
      if (s.t > 0 && overlap(s, G.boss) && G.boss.state !== 'attente') {
        if (!damageBoss(1)) puff(s.x + 4, s.y + 2, 3, '#d9a35b');
        s.t = 0;
        if (G.state !== 'jeu') return;
      }
      for (const h of G.hostile) if (s.t > 0 && h.t > 0 && overlap(s, h)) { h.t = 0; s.t = 0; puff(h.x, h.y, 4); }
    }
    G.shots = G.shots.filter((s) => s.t > 0);

    // projectiles ennemis
    for (const h of G.hostile) {
      h.t -= dt; h.vy += h.g * dt; h.x += h.vx * dt; h.y += h.vy * dt;
      if (h.y > ROWS * TS + 20) h.t = 0;
      else if (isSolid(tileAt(Math.floor((h.x + h.w / 2) / TS), Math.floor((h.y + h.h / 2) / TS)))) { h.t = 0; puff(h.x + h.w / 2, h.y + h.h / 2, 3, h.kind === 'pourrie' ? '#9bb54a' : '#ffffff'); }
      else if (overlap(h, p)) { h.t = 0; hurtPlayer(h.x + h.w / 2); if (G.state !== 'jeu') return; }
    }
    G.hostile = G.hostile.filter((h) => h.t > 0);

    // contact avec les ennemis
    for (const e of G.enemies) {
      if (e.dead || !e.active || !overlap(p, e)) continue;
      if (p.vy > 0 && p.y + p.h - e.y < 10) {
        killEnemy(e, 'stomp');
        p.vy = keys.jump ? -340 : -250; p.bounce = true;
      } else {
        hurtPlayer(e.x + e.w / 2);
        if (G.state !== 'jeu') return;
      }
    }
    G.enemies = G.enemies.filter((e) => !e.dead);

    const b = G.boss;
    if (b.state !== 'attente' && b.state !== 'intro' && b.state !== 'battu' && overlap(p, b)) {
      if (p.vy > 0 && p.y + p.h - b.y < 12) {
        damageBoss(2);
        p.vy = -340; p.bounce = true; p.inv = Math.max(p.inv, 0.3);
        if (G.state !== 'jeu') return;
      } else if (b.inv < 0.4) {
        hurtPlayer(b.x + b.w / 2);
        if (G.state !== 'jeu') return;
      }
    }

    // objets
    for (const it of G.pickups) {
      if (it.got || !overlap(p, it)) continue;
      it.got = true;
      if (it.kind === 'plainte') { G.stats.plaintes++; Audio.sfx('plainte'); popup(it.x + 4, it.y - 2, '+1 PLAINTE', '#ffffff'); }
      else { p.hp = Math.min(3, p.hp + 1); Audio.sfx('cafe'); popup(it.x + 4, it.y - 2, '+1 PATIENCE', '#ffd36b'); }
    }
    G.pickups = G.pickups.filter((it) => !it.got);

    // point de sauvegarde
    if (!G.cp.on && p.x > G.cp.x) {
      G.cp.on = true; G.checkpointX = G.cp.x;
      Audio.sfx('sauvegarde');
      banner('POINT DE SAUVEGARDE!', 1.6);
      say(p, 'MON NUMÉRO : 42. ON M\'APPELLE QUAND?', 2.4);
    }

    if (!G.arenaLocked && !G.boss.battu && p.x > T(ARENA_C0 + 2)) startBoss();
    updateCamera(dt);
  }
  function updateCamera(dt) {
    const p = G.player;
    if (G.arenaLocked) G.camX += (T(ARENA_C0) - G.camX) * Math.min(1, dt * 6);
    else G.camX = clamp(p.x + p.w / 2 - W * 0.42, 0, COLS * TS - W);
  }

  function updateDeath(dt) {
    const p = G.player;
    if (!G.fell) { p.vy = Math.min(p.vy + GRAV * dt, MAXFALL); p.vx = 0; moveBody(p, dt); }
    if (p.steam > 0) { p.steam -= dt; if (Math.floor(G.clock * 12) % 2 === 0) steamFrom(p); }
    for (const e of G.enemies) if (e.type === 'tel') e.anim += dt;
    at(2.3, () => {
      if (G.lives > 0) respawn();
      else { setState('perdu'); Audio.play('perdu'); }
    });
  }

  function updateIntro(dt) {
    const p = G.player;
    if (pressed.start || pressed.pause) { startLevel(); return; }
    if (p.x < 52) { p.x = Math.min(52, p.x + 60 * dt); p.anim += dt; p.vx = 60; } else p.vx = 0;
    p.y = GROUND_Y - p.h; p.face = 1;
    if (p.steam > 0) { p.steam -= dt; if (Math.floor(G.clock * 12) % 2 === 0) steamFrom(p); }
    at(1.6, () => { Audio.sfx('piece'); popup(T(4) + 26, GROUND_Y - 34, 'CLINK!', '#ffd36b'); });
    at(2.3, () => { Audio.sfx('chute'); popup(T(4) + 14, GROUND_Y - 14, 'BONG!', '#ffffff'); p.holdBag = true; });
    at(2.9, () => say(p, 'ENFIN! MA COLLATION!', 1.6));
    at(4.6, () => { Audio.sfx('crunch'); popup(p.x + 5, p.y - 8, 'CRUNCH', '#d9a35b'); });
    at(5.3, () => { p.look = 'vert'; Audio.play('rance'); G.shake = 0.3; popup(p.x + 5, p.y - 10, '!!!', '#9bb54a'); });
    at(6.4, () => { p.look = 'rouge'; p.steam = 6; say(p, 'VOYONS DONC! LES PEANUTS SONT RANCES!', 2.9, true); });
    at(9.4, () => {
      say(p, "JE M'EN VAS ME PLAINDRE AU SERVICE À LA CLIENTÈLE!", 3.1, true);
      p.holdBag = false; G.sacRance = { x: p.x + 16, y: GROUND_Y - 9 }; Audio.sfx('papier');
    });
    at(12.6, () => startLevel());
  }
  function startLevel() {
    const p = G.player;
    p.x = Math.max(p.x, 52); p.vx = 0; p.look = 'normal'; p.holdBag = false; p.bubble = null; p.steam = 1.5;
    if (!G.sacRance) G.sacRance = { x: 68, y: GROUND_Y - 9 };
    setState('jeu');
    banner("C'EST PARTI!", 1.5);
    Audio.play('niveau');
  }

  function updateVictory(dt) {
    const p = G.player, b = G.boss;
    if (pressed.start || pressed.pause) {
      if (G.t < 6.6) G.t = 6.6;
      else if (G.t < 15) { startEpilogue(); return; }
    }
    updatePlayer(p, dt, false);
    updateBoss(b, dt);
    if (G.camX !== T(ARENA_C0)) updateCamera(dt);
    at(0.3, () => say(b, "BON, BON, BON! J'ABANDONNE!", 2.4));
    at(2.8, () => say(b, 'VOICI UNE COMPENSATION POUR VOTRE... DÉSAGRÉMENT.', 2.8));
    at(5.6, () => { G.cheque = { x0: b.x + b.w / 2, y0: b.y, t: 0 }; Audio.sfx('papier'); });
    if (G.cheque) {
      G.cheque.t += dt;
      const k = Math.min(1, G.cheque.t);
      G.cheque.x = G.cheque.x0 + ((p.x + p.w / 2) - G.cheque.x0) * k;
      G.cheque.y = G.cheque.y0 + ((p.y - 4) - G.cheque.y0) * k - Math.sin(k * Math.PI) * 40;
    }
    at(6.6, () => { G.cheque = null; G.showCheque = true; Audio.play('fanfare'); p.look = 'normal'; b.bubble = null; });
    at(11.8, () => { G.showCheque = false; say(p, '... 2,49 $?! BON. C\'EST UN DÉBUT.', 3); });
    at(15, () => startEpilogue());
  }
  function startEpilogue() {
    const p = G.player;
    G.showCheque = false; G.cheque = null;
    Object.assign(p, makePlayer(52));
    G.camX = 0; G.arenaLocked = false; G.enemies = []; G.hostile = []; G.shots = []; G.parts = []; G.popups = [];
    setState('epilogue');
    Audio.stop();
  }
  function updateEpilogue(dt) {
    const p = G.player;
    if (pressed.start || pressed.pause) { setState('fin'); Audio.play('titre'); return; }
    p.vx = 0; p.y = GROUND_Y - p.h; p.face = 1;
    if (p.steam > 0) { p.steam -= dt; if (Math.floor(G.clock * 12) % 2 === 0) steamFrom(p); }
    at(2.2, () => { Audio.sfx('piece'); popup(T(4) + 26, GROUND_Y - 34, 'COUPON!', '#ffd36b'); });
    at(2.8, () => { Audio.sfx('chute'); p.holdBag = true; });
    at(3.4, () => say(p, 'AH! DES PINOTTES GRATUITES!', 1.8));
    at(5.4, () => { Audio.sfx('crunch'); popup(p.x + 5, p.y - 8, 'CRUNCH', '#d9a35b'); });
    at(6.0, () => { p.look = 'vert'; Audio.play('rance'); G.shake = 0.3; });
    at(7.0, () => { p.look = 'rouge'; p.steam = 4; say(p, '... ELLES SONT RANCES AUSSI!!', 2.8, true); });
    at(10.2, () => { setState('fin'); Audio.play('titre'); });
  }

  function update(dt) {
    G.clock += dt;
    G.t += dt;
    if (pressed.mute) Audio.toggleMute();
    switch (G.state) {
      case 'titre':
        at(0, () => Audio.play('titre'));
        if (pressed.start || pressed.jump) { newGame(); setState('intro'); Audio.stop(); }
        break;
      case 'intro': updateIntro(dt); break;
      case 'jeu': updatePlay(dt); break;
      case 'mort': updateDeath(dt); break;
      case 'perdu':
        if (G.t > 1 && (pressed.start || pressed.jump)) { G.lives = 3; respawn(); }
        break;
      case 'victoire': updateVictory(dt); break;
      case 'epilogue': updateEpilogue(dt); break;
      case 'fin':
        if (G.t > 1.5 && (pressed.start || pressed.jump)) { setState('titre'); }
        break;
      default: break;
    }
    if (!G.paused) {
      for (const pt of G.parts) { pt.t -= dt; pt.vy += pt.g * dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt; }
      G.parts = G.parts.filter((pt) => pt.t > 0);
      for (const pp of G.popups) { pp.t -= dt; pp.y -= 22 * dt; }
      G.popups = G.popups.filter((pp) => pp.t > 0);
      const ents = [G.player, G.boss, ...G.enemies];
      for (const e of ents) if (e && e.bubble) { e.bubble.t -= dt; if (e.bubble.t <= 0) e.bubble = null; }
      if (G.shake > 0) G.shake -= dt;
      if (G.banner) { G.banner.t -= dt; if (G.banner.t <= 0) G.banner = null; }
    }
    for (const k in pressed) pressed[k] = false;
  }

  // ------------------------------------------------------------------ dessin
  function drawSprite(img, x, y, flip) {
    x = Math.round(x); y = Math.round(y);
    if (flip) { ctx.save(); ctx.translate(x + img.width, y); ctx.scale(-1, 1); ctx.drawImage(img, 0, 0); ctx.restore(); }
    else ctx.drawImage(img, x, y);
  }

  const BUILDINGS = [[0, 40, 70, '#7c8aa5'], [44, 30, 95, '#6d7b96'], [78, 50, 60, '#8796af'], [132, 36, 105, '#71809b'], [172, 44, 80, '#7c8aa5'], [220, 30, 66, '#8796af'], [254, 52, 98, '#6d7b96'], [310, 40, 75, '#7c8aa5']];
  function drawBackground(cx) {
    rect(ctx, 0, 0, W, H, '#15151c');
    const outsideEnd = T(22) - cx;
    if (outsideEnd > 0) {
      rect(ctx, 0, 0, W, 50, '#79c4ef'); rect(ctx, 0, 50, W, 50, '#95d1f2'); rect(ctx, 0, 100, W, 44, '#b7e0f5');
      const par = Math.round(cx * 0.4);
      for (let rep = 0; rep < 2; rep++) {
        for (const [bx, bw, bh, col] of BUILDINGS) {
          const x = bx + rep * 360 - par;
          rect(ctx, x, GROUND_Y - bh, bw, bh, col);
          rect(ctx, x, GROUND_Y - bh, bw, 2, '#eef4ff');
          for (let wy = GROUND_Y - bh + 8; wy < GROUND_Y - 10; wy += 12) for (let wx = x + 5; wx < x + bw - 6; wx += 10) rect(ctx, wx, wy, 4, 5, '#a9bcd6');
        }
      }
      for (let i = 0; i < 40; i++) {
        const sx = ((i * 73 + Math.sin(G.clock + i) * 10 + G.clock * 8) % (W + 20) + W + 20) % (W + 20) - 10;
        const sy = (i * 37 + G.clock * (18 + (i % 5) * 4)) % (GROUND_Y + 10) - 5;
        if (sx < outsideEnd) rect(ctx, Math.round(sx), Math.round(sy), i % 3 ? 1 : 2, i % 3 ? 1 : 2, '#ffffff');
      }
    }
    for (const s of SECTIONS) {
      const x0 = T(s.x0) - cx, x1 = T(s.x1) - cx;
      if (x1 < 0 || x0 > W) continue;
      const x = Math.max(0, x0), w = Math.min(W, x1) - x;
      rect(ctx, x, 0, w, GROUND_Y, s.mur);
      rect(ctx, x, 0, w, 10, s.lambris);
      rect(ctx, x, 108, w, 2, '#00000033');
      rect(ctx, x, 110, w, 34, s.lambris);
      rect(ctx, x, 110, w, 2, '#ffffff40');
      const first = Math.ceil((cx + x) / 80) * 80;
      for (let lx = first; lx < cx + x + w; lx += 80) rect(ctx, lx - cx, 10, 26, 3, '#fffbe6');
    }
  }

  function drawDecor(cx) {
    for (const d of DECOR) {
      const x = Math.round(d.x - cx);
      if (x > W + 10 || x < -140) continue;
      switch (d.t) {
        case 'lampadaire':
          rect(ctx, x, GROUND_Y - 70, 3, 70, '#3d4450'); rect(ctx, x - 4, GROUND_Y - 74, 11, 5, '#3d4450');
          rect(ctx, x - 2, GROUND_Y - 69, 7, 2, '#ffe9a8'); rect(ctx, x - 4, GROUND_Y - 76, 11, 2, '#ffffff');
          break;
        case 'distrib': {
          const y = GROUND_Y - 52;
          rect(ctx, x - 1, y - 1, 34, 53, OUT); rect(ctx, x, y, 32, 52, '#a4222b'); rect(ctx, x + 28, y, 4, 52, '#7d1820');
          rect(ctx, x + 2, y + 2, 24, 9, '#f2c94c');
          drawText('MIAM', x + 14, y + 1, '#7d1820', { align: 'center' });
          rect(ctx, x + 3, y + 13, 20, 26, '#bfe3f0');
          const snacks = ['#e67e22', '#e8c23a', '#8e44ad', '#27ae60', '#e8c23a', '#c0392b', '#e8c23a', '#2980b9', '#e67e22'];
          for (let i = 0; i < 9; i++) rect(ctx, x + 5 + (i % 3) * 6, y + 15 + Math.floor(i / 3) * 8, 4, 5, snacks[i]);
          for (let i = 0; i < 3; i++) rect(ctx, x + 3, y + 21 + i * 8, 20, 1, '#8fb3c2');
          rect(ctx, x + 4, y + 14, 1, 20, '#ffffff');
          rect(ctx, x + 24, y + 14, 4, 10, '#333'); rect(ctx, x + 25, y + 15, 1, 1, '#ccc'); rect(ctx, x + 25, y + 18, 1, 1, '#ccc'); rect(ctx, x + 25, y + 21, 1, 1, '#ccc');
          rect(ctx, x + 25, y + 27, 2, 4, '#111');
          rect(ctx, x + 4, y + 42, 18, 6, '#2b0a0d');
          break;
        }
        case 'facade': {
          rect(ctx, x, 0, 96, GROUND_Y, '#9c4a35');
          for (let by = 0; by < GROUND_Y; by += 6) {
            rect(ctx, x, by, 96, 1, '#7d3a2a');
            for (let bx = (by / 6) % 2 ? 6 : 0; bx < 96; bx += 12) rect(ctx, x + bx, by, 1, 6, '#7d3a2a');
          }
          rect(ctx, x + 6, 18, 84, 30, '#c9a227'); rect(ctx, x + 8, 20, 80, 26, '#1f3a2a');
          rect(ctx, x + 6, 16, 84, 2, '#ffffff');
          drawText('PINOTTES', x + 48, 21, '#f2c94c', { align: 'center' });
          drawText('ROYALES INC.', x + 48, 33, '#f2c94c', { align: 'center' });
          rect(ctx, x + 8, GROUND_Y - 44, 20, 26, '#5d6b78'); rect(ctx, x + 10, GROUND_Y - 42, 16, 22, '#9fd3ea');
          rect(ctx, x + 68, GROUND_Y - 44, 20, 26, '#5d6b78'); rect(ctx, x + 70, GROUND_Y - 42, 16, 22, '#9fd3ea');
          rect(ctx, x + 34, GROUND_Y - 50, 28, 50, '#3b2a1f'); rect(ctx, x + 37, GROUND_Y - 47, 22, 47, '#1b1410');
          drawText('ENTRÉE', x + 48, GROUND_Y - 62, '#ffffff', { align: 'center', shadow: '#3b2a1f' });
          break;
        }
        case 'affiche': {
          const lines = wrap(normText(d.txt), Math.floor((d.w - 6) / 6));
          const h = lines.length * 10 + 5;
          rect(ctx, x - 1, d.y - 1, d.w + 2, h + 2, '#333333'); rect(ctx, x, d.y, d.w, h, d.bg);
          lines.forEach((ln, i) => drawText(ln, x + d.w / 2, d.y + 1 + i * 10, d.fg, { align: 'center' }));
          break;
        }
        case 'accueil':
          rect(ctx, x, GROUND_Y - 30, 56, 30, '#8a5a34'); rect(ctx, x - 2, GROUND_Y - 33, 60, 4, '#b07a48');
          rect(ctx, x + 10, GROUND_Y - 25, 36, 13, '#f4ead5');
          drawText('FERMÉ', x + 28, GROUND_Y - 26, '#c0392b', { align: 'center' });
          rect(ctx, x + 46, GROUND_Y - 37, 6, 4, '#d4af37'); rect(ctx, x + 48, GROUND_Y - 39, 2, 2, '#d4af37');
          break;
        case 'plante':
          rect(ctx, x + 6, GROUND_Y - 30, 3, 20, '#2e7d32'); rect(ctx, x, GROUND_Y - 28, 8, 5, '#43a047'); rect(ctx, x + 8, GROUND_Y - 24, 8, 5, '#43a047');
          rect(ctx, x + 2, GROUND_Y - 34, 10, 5, '#66bb6a'); rect(ctx, x + 2, GROUND_Y - 10, 12, 10, '#b5652d'); rect(ctx, x + 1, GROUND_Y - 11, 14, 2, '#8d4a1e');
          break;
        case 'fenetre':
          rect(ctx, x, 26, 40, 52, '#7a7a7a'); rect(ctx, x + 3, 29, 34, 46, '#a9dcf2'); rect(ctx, x + 19, 29, 2, 46, '#7a7a7a');
          rect(ctx, x + 6, 33, 2, 8, '#ffffff'); rect(ctx, x + 8, 31, 2, 4, '#ffffff'); rect(ctx, x + 3, 66, 34, 9, '#eef6ff');
          break;
        case 'horloge':
          rect(ctx, x, d.y, 14, 14, '#333'); rect(ctx, x + 1, d.y + 1, 12, 12, '#fff');
          rect(ctx, x + 7, d.y + 3, 1, 5, '#000'); rect(ctx, x + 7, d.y + 7, 4, 1, '#c0392b');
          break;
        case 'cones':
          rect(ctx, x + 3, GROUND_Y - 12, 2, 3, '#ff7a1a'); rect(ctx, x + 2, GROUND_Y - 9, 4, 3, '#ffffff');
          rect(ctx, x + 1, GROUND_Y - 6, 6, 3, '#ff7a1a'); rect(ctx, x, GROUND_Y - 3, 8, 3, '#e0601a');
          break;
        case 'fontaine':
          rect(ctx, x + 2, GROUND_Y - 40, 10, 12, '#7fc8f8'); rect(ctx, x + 4, GROUND_Y - 42, 6, 2, '#5aa9de');
          rect(ctx, x, GROUND_Y - 28, 14, 28, '#e8e8e8'); rect(ctx, x + 3, GROUND_Y - 22, 3, 2, '#2980b9'); rect(ctx, x + 8, GROUND_Y - 22, 3, 2, '#c0392b');
          break;
        case 'cloison':
          rect(ctx, x + 18, GROUND_Y - 46, 16, 11, '#2c3e50'); rect(ctx, x + 20, GROUND_Y - 44, 12, 7, '#5dade2');
          rect(ctx, x, GROUND_Y - 36, 52, 36, '#9aa5b1'); rect(ctx, x, GROUND_Y - 37, 52, 2, '#6c7782');
          rect(ctx, x + 4, GROUND_Y - 30, 10, 8, '#ffffff'); rect(ctx, x + 6, GROUND_Y - 28, 6, 1, '#888'); rect(ctx, x + 6, GROUND_Y - 26, 5, 1, '#888');
          break;
        case 'poteaux': {
          const x2 = Math.round(d.x2 - cx);
          for (let px = x; px <= x2; px += 48) {
            if (px + 48 <= x2) { rect(ctx, px + 2, GROUND_Y - 21, 46, 2, '#b0283a'); rect(ctx, px + 14, GROUND_Y - 19, 22, 2, '#b0283a'); }
            rect(ctx, px, GROUND_Y - 24, 2, 24, '#c9a227'); rect(ctx, px - 2, GROUND_Y - 2, 6, 2, '#8a6d12'); rect(ctx, px - 1, GROUND_Y - 26, 4, 2, '#e3c04a');
          }
          break;
        }
        case 'portrait':
          rect(ctx, x, d.y, 32, 40, '#c9a227'); rect(ctx, x + 3, d.y + 3, 26, 34, '#5d3b2a');
          ctx.drawImage(BOSS.A, 0, 0, 26, 22, x + 3, d.y + 6, 26, 22);
          rect(ctx, x + 3, d.y + 28, 26, 9, '#2e4d2e');
          break;
        case 'graphique':
          rect(ctx, x - 1, d.y - 1, 54, 42, '#333'); rect(ctx, x, d.y, 52, 40, '#ffffff');
          drawText('PROFITS', x + 26, d.y, '#2e4d2e', { align: 'center' });
          for (let i = 0; i < 6; i++) rect(ctx, x + 4 + i * 8, d.y + 36 - (i + 1) * 4, 6, (i + 1) * 4, '#3c8d40');
          rect(ctx, x + 2, d.y + 36, 48, 1, '#333');
          break;
        default: break;
      }
    }
    if (G.sacRance) {
      const sx = G.sacRance.x - cx;
      if (sx > -20 && sx < W + 20) {
        ctx.drawImage(IMG.sac, Math.round(sx), G.sacRance.y);
        if (Math.floor(G.clock * 2) % 2 === 0) rect(ctx, Math.round(sx) + 4, G.sacRance.y - 4, 1, 2, '#9bb54a');
        else rect(ctx, Math.round(sx) + 6, G.sacRance.y - 5, 1, 2, '#9bb54a');
      }
    }
  }

  function drawTiles(cx) {
    const c0 = Math.max(0, Math.floor(cx / TS)), c1 = Math.min(COLS - 1, Math.floor((cx + W) / TS));
    for (let tx = c0; tx <= c1; tx++) {
      const x = T(tx) - cx;
      const sec = sectionAt(tx);
      for (let ty = 0; ty < ROWS; ty++) {
        const ch = MAP[ty][tx];
        if (ch === '.') continue;
        const y = T(ty);
        if (ch === '#') {
          const topTile = ty === 0 || MAP[ty - 1][tx] !== '#';
          const img = sec ? (topTile ? sec.haut : sec.bas) : (topTile ? TILE.trottoirHaut : TILE.trottoirBas);
          ctx.drawImage(img, x, y);
          if (ty === ROWS - 1) ctx.drawImage(sec ? sec.bas : TILE.trottoirBas, x, y + TS);
        } else if (ch === 'X') ctx.drawImage(TILE.classeur, x, y);
        else if (ch === '-') {
          ctx.drawImage(TILE.bureau, x, y);
          const left = MAP[ty][tx - 1] !== '-', right = MAP[ty][tx + 1] !== '-';
          if (left) rect(ctx, x + 2, y + 5, 2, GROUND_Y - y - 5, '#6b4423');
          if (right) rect(ctx, x + 12, y + 5, 2, GROUND_Y - y - 5, '#6b4423');
        }
      }
      if (MAP[9][tx] === '.') {
        rect(ctx, x, GROUND_Y, TS, H - GROUND_Y, '#0d0d12');
        if (MAP[9][tx - 1] === '#') rect(ctx, x, GROUND_Y, 2, H - GROUND_Y, '#2a2a30');
      }
    }
  }

  function drawCheckpoint(cx) {
    const x = Math.round(G.cp.x - cx);
    if (x < -80 || x > W + 80) return;
    rect(ctx, x - 40, GROUND_Y - 76, 96, 13, '#333'); rect(ctx, x - 39, GROUND_Y - 75, 94, 11, '#fff7d6');
    drawText('PRENEZ UN NUMÉRO', x + 8, GROUND_Y - 76, '#8a1c1c', { align: 'center' });
    rect(ctx, x + 6, GROUND_Y - 40, 3, 40, '#555');
    rect(ctx, x - 1, GROUND_Y - 53, 18, 16, OUT); rect(ctx, x, GROUND_Y - 52, 16, 14, '#d62f2f');
    rect(ctx, x + 2, GROUND_Y - 50, 12, 6, '#111');
    if (G.cp.on) drawText('42', x + 8, GROUND_Y - 52, '#ff5050', { align: 'center' });
    else if (Math.floor(G.clock * 2) % 2) drawText('--', x + 8, GROUND_Y - 52, '#ff5050', { align: 'center' });
    rect(ctx, x + 4, GROUND_Y - 38, 8, 5, '#ffffff');
  }

  function drawPickups(cx) {
    for (const it of G.pickups) {
      const x = it.x - cx;
      if (x < -16 || x > W + 16) continue;
      const bob = Math.round(Math.sin(G.clock * 4 + it.ph) * 1.5);
      ctx.drawImage(it.kind === 'plainte' ? IMG.plainte : IMG.cafe, Math.round(x) - 1, Math.round(it.y) - 1 + bob);
    }
  }
  function drawEnemies(cx) {
    for (const e of G.enemies) {
      const x = e.x - cx;
      if (x < -30 || x > W + 30) continue;
      if (e.type === 'tel') drawSprite(Math.floor(e.anim * 12) % 2 ? TEL.A : TEL.B, x - 2, e.y - 2, e.face < 0);
      else {
        const set = AGENTS[e.pal];
        const walking = e.type === 'agent' && Math.floor(e.anim * 6) % 2;
        drawSprite(walking ? set.B : set.A, x - 3, e.y - 3, e.face < 0);
        if (e.type === 'chef') {
          const hx = e.face > 0 ? x + 11 : x - 5;
          if (e.throwT > 0) ctx.drawImage(IMG.papier, Math.round(hx), Math.round(e.y + 2));
          else { rect(ctx, Math.round(hx + 1), Math.round(e.y + 12), 7, 9, '#8d6e63'); rect(ctx, Math.round(hx + 2), Math.round(e.y + 13), 5, 7, '#ffffff'); }
        }
      }
    }
  }
  function drawBoss(cx) {
    const b = G.boss;
    if (!b) return;
    const x = b.x - cx;
    if (x < -40 || x > W + 40) return;
    let img;
    if (b.inv > 0 && Math.floor(G.clock * 20) % 2) img = BOSS.flash;
    else {
      const walk = Math.abs(b.vx) > 1 && Math.floor(b.anim * 6) % 2;
      const angry = b.hp <= b.max / 2 || b.state === 'battu';
      img = angry ? (walk ? BOSS.fB : BOSS.fA) : (walk ? BOSS.B : BOSS.A);
    }
    drawSprite(img, x - 3, b.y - 3, b.face < 0);
  }
  function drawPlayer(cx) {
    const p = G.player;
    if (!p) return;
    if (p.inv > 0 && G.state === 'jeu' && Math.floor(G.clock * 20) % 2) return;
    const set = SIMON[p.look] || SIMON.normal;
    let img;
    if (!p.onGround && (G.state === 'jeu' || G.state === 'victoire')) img = set.saut;
    else if (p.throwAnim > 0) img = set.lance;
    else if (Math.abs(p.vx) > 8) img = [set.marcheA, set.repos, set.marcheB, set.repos][Math.floor(p.anim * 10) % 4];
    else img = set.repos;
    const x = p.x - cx;
    drawSprite(img, x - 4, p.y - 3, p.face < 0);
    if (p.holdBag) ctx.drawImage(IMG.sac, Math.round(p.face > 0 ? x + 9 : x - 7), Math.round(p.y + 10));
  }
  function drawProjectiles(cx) {
    for (const s of G.shots) drawSprite(IMG.peanut, s.x - cx - 1, s.y - 1, Math.floor(G.clock * 16) % 2 === 0);
    for (const h of G.hostile) drawSprite(h.kind === 'pourrie' ? IMG.pourrie : IMG.papier, h.x - cx - 1, h.y - 1, Math.floor(G.clock * 10) % 2 === 0);
    if (G.cheque) ctx.drawImage(IMG.cheque, Math.round(G.cheque.x - cx - 7), Math.round(G.cheque.y));
  }
  function drawParticles(cx) {
    for (const pt of G.parts) {
      ctx.globalAlpha = clamp(pt.t / pt.max, 0, 1);
      rect(ctx, Math.round(pt.x - cx), Math.round(pt.y), pt.s, pt.s, pt.col);
    }
    ctx.globalAlpha = 1;
    for (const pp of G.popups) drawText(pp.text, pp.x - cx, pp.y, pp.color, { align: 'center', shadow: '#000' });
  }
  function drawBubble(ent, cx) {
    const bb = ent.bubble;
    if (!bb) return;
    const n = bb.lines.length;
    const bw = Math.max(...bb.lines.map((l) => l.length)) * 6 + 5, bh = n * 10 + 3;
    const sx = Math.round(ent.x + ent.w / 2 - cx);
    const bx = clamp(Math.round(sx - bw / 2), 2, W - bw - 2);
    const by = Math.max(16, Math.round(ent.y - bh - 10));
    const border = bb.angry ? '#c0392b' : '#111111';
    rect(ctx, bx - 1, by - 1, bw + 2, bh + 2, border);
    rect(ctx, bx, by, bw, bh, '#ffffff');
    const tx = clamp(sx, bx + 4, bx + bw - 5);
    rect(ctx, tx - 3, by + bh, 7, 1, '#ffffff'); rect(ctx, tx - 4, by + bh, 1, 2, border); rect(ctx, tx + 4, by + bh, 1, 2, border);
    rect(ctx, tx - 2, by + bh + 1, 5, 1, '#ffffff'); rect(ctx, tx - 3, by + bh + 2, 1, 1, border); rect(ctx, tx + 3, by + bh + 2, 1, 1, border);
    rect(ctx, tx - 1, by + bh + 2, 3, 1, '#ffffff'); rect(ctx, tx - 2, by + bh + 3, 1, 1, border); rect(ctx, tx + 2, by + bh + 3, 1, 1, border);
    rect(ctx, tx, by + bh + 3, 1, 1, '#ffffff'); rect(ctx, tx - 1, by + bh + 4, 3, 1, border);
    bb.lines.forEach((ln, i) => drawText(ln, bx + 3, by + i * 10, bb.angry ? '#8a1010' : '#111111'));
  }

  function drawWorld() {
    const cx = Math.round(G.camX);
    const sh = G.shake > 0 ? 2 : 0;
    ctx.save();
    ctx.translate(Math.round(rand(-sh, sh)), Math.round(rand(-sh, sh)));
    drawBackground(cx);
    drawDecor(cx);
    drawTiles(cx);
    if (G.cp) drawCheckpoint(cx);
    drawPickups(cx);
    drawEnemies(cx);
    drawBoss(cx);
    drawPlayer(cx);
    drawProjectiles(cx);
    drawParticles(cx);
    for (const e of G.enemies) drawBubble(e, cx);
    if (G.boss) drawBubble(G.boss, cx);
    if (G.player) drawBubble(G.player, cx);
    ctx.restore();
  }

  function fmtTime(s) { s = Math.floor(s); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function drawSpeaker(x, y) {
    rect(ctx, x, y + 3, 3, 4, '#ffffff'); rect(ctx, x + 3, y + 2, 1, 6, '#ffffff'); rect(ctx, x + 4, y + 1, 1, 8, '#ffffff');
    if (Audio.muted) { rect(ctx, x + 7, y + 3, 1, 1, '#ff5050'); rect(ctx, x + 8, y + 4, 1, 1, '#ff5050'); rect(ctx, x + 9, y + 5, 1, 1, '#ff5050'); rect(ctx, x + 9, y + 3, 1, 1, '#ff5050'); rect(ctx, x + 7, y + 5, 1, 1, '#ff5050'); }
    else { rect(ctx, x + 7, y + 3, 1, 4, '#ffffff'); rect(ctx, x + 9, y + 2, 1, 6, '#ffffff'); }
  }
  function drawHUD() {
    rect(ctx, 0, 0, W, 13, 'rgba(10,10,20,0.78)');
    const p = G.player;
    drawText('SIMON x' + Math.max(0, G.lives), 4, 0, '#ffffff');
    drawText('PATIENCE', 62, 0, '#ffd36b');
    for (let i = 0; i < 3; i++) drawText('♥', 112 + i * 7, 0, i < p.hp ? '#ff4d5e' : '#555566');
    drawText('PLAINTES ' + G.stats.plaintes, 144, 0, '#ffffff');
    drawText(fmtTime(G.stats.temps), 296, 0, '#ffffff', { align: 'right' });
    drawSpeaker(304, 2);
    const b = G.boss;
    if (G.arenaLocked && b && b.state !== 'attente' && !b.battu) {
      drawText('PDG', 96, 15, '#ffffff', { shadow: '#000' });
      rect(ctx, 116, 18, 102, 6, '#000000'); rect(ctx, 117, 19, 100, 4, '#552222');
      rect(ctx, 117, 19, Math.round(100 * Math.max(0, b.hp) / b.max), 4, '#e74c3c');
    }
  }
  function drawBanner() {
    if (!G.banner) return;
    drawText(G.banner.text, W / 2, 64, G.banner.color, { align: 'center', scale: 2, shadow: '#000' });
  }
  function drawLetterbox(hint) {
    rect(ctx, 0, 0, W, 14, '#000'); rect(ctx, 0, H - 14, W, 14, '#000');
    if (hint) drawText(hint, W - 4, H - 13, '#888', { align: 'right' });
  }
  function drawCheque() {
    rect(ctx, 0, 0, W, H, 'rgba(0,0,0,0.55)');
    const x = 40, y = 40, w = 240, h = 92;
    rect(ctx, x - 2, y - 2, w + 4, h + 4, '#1d3d1e'); rect(ctx, x, y, w, h, '#e3f1dc');
    for (let i = 0; i < 9; i++) rect(ctx, x, y + 8 + i * 10, w, 1, '#d2e6c8');
    drawText('PINOTTES ROYALES INC.', x + 6, y + 3, '#2f5d30');
    drawText('NO 000001', x + w - 6, y + 3, '#2f5d30', { align: 'right' });
    drawText("PAYEZ À L'ORDRE DE : SIMON", x + 6, y + 20, '#111');
    drawText('LA SOMME DE : DEUX DOLLARS ET 49/100', x + 6, y + 34, '#111');
    rect(ctx, x + w - 86, y + 47, 80, 20, '#2f5d30'); rect(ctx, x + w - 85, y + 48, 78, 18, '#ffffff');
    drawText('2,49 $', x + w - 46, y + 49, '#111', { align: 'center', scale: 2 });
    drawText('MÉMO : DÉSOLÉ POUR', x + 6, y + 52, '#444');
    drawText('LES PINOTTES', x + 6, y + 62, '#444');
    rect(ctx, x + w - 92, y + 84, 86, 1, '#111');
    for (let i = 0; i < 40; i++) rect(ctx, x + w - 88 + i * 2, y + 80 - Math.round(Math.abs(Math.sin(i * 0.9)) * 5), 2, 1, '#1f3a8a');
    drawText('+ UN COUPON POUR UN SAC GRATUIT!', W / 2, y + h + 8, '#ffd36b', { align: 'center', shadow: '#000' });
  }

  function drawFallingNuts() {
    for (let i = 0; i < 16; i++) {
      const x = (i * 53 + 7) % W;
      const y = ((G.clock * (24 + (i % 4) * 6) + i * 37) % (H + 20)) - 10;
      drawSprite(IMG.peanut, x, y, i % 2 === 0);
    }
  }
  function drawTitle() {
    rect(ctx, 0, 0, W, H, '#1b1f3a');
    rect(ctx, 0, H - 24, W, 24, '#141830');
    drawFallingNuts();
    const look = Math.floor(G.clock * 1.5) % 3 === 0 ? 'rouge' : 'normal';
    const sp = SIMON[look].repos;
    ctx.drawImage(sp, 22, 44, sp.width * 3, sp.height * 3);
    if (Math.floor(G.clock * 8) % 2 === 0) { rect(ctx, 22, 50, 6, 6, '#e8e8e8'); rect(ctx, 22 + sp.width * 3 - 6, 50, 6, 6, '#e8e8e8'); }
    else { rect(ctx, 18, 44, 5, 5, '#e8e8e8'); rect(ctx, 22 + sp.width * 3 - 1, 44, 5, 5, '#e8e8e8'); }
    drawText('SIMON', 200, 6, '#ffd36b', { align: 'center', scale: 4, shadow: '#7d1820' });
    drawText('LE BOUGON', 200, 50, '#ffffff', { align: 'center', scale: 2, shadow: '#7d1820' });
    drawText('CONTRE LE SERVICE À LA CLIENTÈLE', 200, 76, '#9fe3ff', { align: 'center' });
    const cx = 114;
    rect(ctx, cx - 4, 92, 180, 58, 'rgba(0,0,0,0.35)');
    drawText('← →', cx, 94, '#ffd36b'); drawText('BOUGER', cx + 50, 94, '#ffffff');
    drawText('ESPACE', cx, 105, '#ffd36b'); drawText('SAUTER (ET ÉCRASER)', cx + 50, 105, '#ffffff');
    drawText('X', cx, 116, '#ffd36b'); drawText('LANCER DES PEANUTS', cx + 50, 116, '#ffffff');
    drawText('M / P', cx, 127, '#ffd36b'); drawText('SON / PAUSE', cx + 50, 127, '#ffffff');
    drawText('ENTRÉE', cx, 138, '#ffd36b'); drawText('PASSER LES SCÈNES', cx + 50, 138, '#ffffff');
    if (Math.floor(G.clock * 2) % 2 === 0) drawText('APPUIE SUR ENTRÉE POUR JOUER', W / 2, 158, '#ffffff', { align: 'center', shadow: '#000' });
    drawSpeaker(304, 2);
  }
  function drawGameOver() {
    rect(ctx, 0, 0, W, H, '#0d0d14');
    drawText('GAME OVER', W / 2, 30, '#ff5050', { align: 'center', scale: 3, shadow: '#5a0000' });
    const sp = SIMON.vert.repos;
    ctx.drawImage(sp, W / 2 - sp.width, 72, sp.width * 2, sp.height * 2);
    drawText('TA PLAINTE A ÉTÉ FERMÉE SANS SUITE.', W / 2, 132, '#ffffff', { align: 'center' });
    if (G.t > 1 && Math.floor(G.clock * 2) % 2 === 0) drawText('ENTRÉE : RÉESSAYER', W / 2, 152, '#ffd36b', { align: 'center' });
  }
  function drawEnd() {
    rect(ctx, 0, 0, W, H, '#1b1f3a');
    drawFallingNuts();
    drawText('FÉLICITATIONS, SIMON!', W / 2, 8, '#ffd36b', { align: 'center', scale: 2, shadow: '#7d1820' });
    drawText('TA PLAINTE A ÉTÉ TRAITÉE... EN QUELQUE SORTE.', W / 2, 34, '#9fe3ff', { align: 'center' });
    rect(ctx, 34, 50, 252, 66, 'rgba(0,0,0,0.4)');
    const s = G.stats;
    const rows = [
      ['PLAINTES RAMASSÉES', s.plaintes + ' / ' + s.total],
      ['EMPLOYÉS TRANSFÉRÉS', String(s.ko)],
      ['PEANUTS LANCÉES', String(s.peanuts)],
      ['TEMPS', fmtTime(s.temps)],
      ['COMPENSATION', '2,49 $ + 1 COUPON'],
    ];
    rows.forEach(([k, v], i) => { drawText(k, 42, 53 + i * 12, '#ffffff'); drawText(v, 278, 53 + i * 12, '#ffd36b', { align: 'right' }); });
    drawText('FIN?', W / 2, 122, '#ffffff', { align: 'center', scale: 2, shadow: '#000' });
    drawText("AUCUNE PINOTTE N'A ÉTÉ MALTRAITÉE... SAUF CELLES-LÀ.", W / 2, 146, '#888', { align: 'center' });
    if (G.t > 1.5 && Math.floor(G.clock * 2) % 2 === 0) drawText('ENTRÉE : REJOUER', W / 2, 162, '#ffffff', { align: 'center', shadow: '#000' });
  }

  function render() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    switch (G.state) {
      case 'titre': drawTitle(); return;
      case 'perdu': drawGameOver(); return;
      case 'fin': drawEnd(); return;
      default: break;
    }
    drawWorld();
    if (G.state === 'intro') drawLetterbox('ENTRÉE : PASSER');
    else if (G.state === 'epilogue') {
      drawLetterbox('ENTRÉE : PASSER');
      if (G.t < 2) { ctx.globalAlpha = clamp(2 - G.t, 0, 1); rect(ctx, 0, 0, W, H, '#000'); ctx.globalAlpha = 1; drawText('PLUS TARD...', W / 2, 80, '#ffffff', { align: 'center', scale: 2 }); }
    } else {
      drawHUD();
      if (G.state === 'victoire' && G.showCheque) drawCheque();
    }
    drawBanner();
    if (G.paused) {
      rect(ctx, 0, 0, W, H, 'rgba(0,0,0,0.6)');
      drawText('PAUSE', W / 2, 60, '#ffffff', { align: 'center', scale: 3, shadow: '#000' });
      drawText('P : CONTINUER', W / 2, 104, '#ffd36b', { align: 'center' });
    }
  }

  // ------------------------------------------------------------------ boucle
  function fit() {
    const s = Math.max(1, Math.floor(Math.min((window.innerWidth - 16) / W, (window.innerHeight - 60) / H)));
    canvas.style.width = W * s + 'px';
    canvas.style.height = H * s + 'px';
  }
  window.addEventListener('resize', fit);
  fit();
  canvas.addEventListener('mousedown', (e) => {
    Audio.unlock();
    const r = canvas.getBoundingClientRect();
    const x = (e.clientX - r.left) * W / r.width, y = (e.clientY - r.top) * H / r.height;
    if (x > 296 && y < 16) Audio.toggleMute();
  });

  let last = performance.now(), acc = 0;
  function frame(now) {
    acc += Math.min(0.1, (now - last) / 1000);
    last = now;
    while (acc >= STEP) { update(STEP); acc -= STEP; }
    render();
    Audio.tick();
    window.requestAnimationFrame(frame);
  }
  window.requestAnimationFrame(frame);

  // Point d'accès pour les tests automatisés (sans effet sur le jeu).
  window.__simon = { G, keys, pressed, setKey, update, render, tileAt, MAP, TS, COLS, ROWS, GROUND_Y, Audio, newGame, setState, SPR: { SIMON, AGENTS, TEL, BOSS, IMG } };
})();
