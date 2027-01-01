/* Simon le bougon : petit jeu de plateforme rétro et humoristique.
   HTML5 canvas, aucune dépendance, aucune étape de build.
   Les sprites, la musique et les bruitages sont tous générés par ce code. */
(() => {
  'use strict';

  // ------------------------------------------------------------------ base
  const W = 320, H = 180, TS = 16, ROWS = 11;
  const GROUND_Y = 9 * TS;
  let COLS = 188;                 // largeur du niveau courant (en tuiles)
  let ARENA_C0 = 168;             // première colonne du bureau du patron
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
      niveau2: { bpm: 150, loop: true, tracks: [
        { wave: 'p25', vol: 0.1, s: 'A4:2 C5:2 E5:2 A5:2 G5:3 E5:1 D5:2 C5:2 | D5:2 E5:2 G5:2 E5:2 A5:4 R:4 | F5:2 E5:2 D5:2 C5:2 B4:2 C5:2 D5:2 E5:2 | E5:2 D5:2 C5:2 B4:2 A4:6 R:2 | C5:2 E5:2 G5:2 C6:2 B5:3 G5:1 E5:2 G5:2 | A5:2 G5:2 F5:2 E5:2 D5:4 R:4 | F5:2 A5:2 G5:2 F5:2 E5:2 D5:2 C5:2 B4:2 | C5:2 B4:2 G#4:2 B4:2 A4:6 R:2' },
        { wave: 'triangle', vol: 0.25, s: 'A2:4 E3:4 A2:4 E3:4 | D3:4 A2:4 F2:4 C3:4 | D3:4 A2:4 G2:4 D3:4 | E2:4 E3:4 A2:8 | C3:4 G2:4 C3:4 G2:4 | F2:4 C3:4 G2:4 D3:4 | F2:4 C3:4 G2:4 D3:4 | E2:4 E3:4 A2:8' },
        { wave: 'noise', vol: 0.05, s: rep('x:1 R:1 x:2', 32) },
      ] },
      final: { bpm: 175, loop: true, tracks: [
        { wave: 'p25', vol: 0.1, s: 'E5:1 E5:1 G5:2 E5:1 E5:1 A5:2 E5:1 E5:1 B5:2 A5:2 G5:2 | D5:1 D5:1 F5:2 D5:1 D5:1 G5:2 D5:1 D5:1 A5:2 G5:2 F5:2 | C5:1 C5:1 E5:2 C5:1 C5:1 F5:2 C5:1 C5:1 G5:2 A5:4 | B5:2 A5:2 G5:2 F5:2 E5:4 B4:4' },
        { wave: 'triangle', vol: 0.26, s: rep('E2:2 E3:2', 4) + ' ' + rep('D2:2 D3:2', 4) + ' ' + rep('C2:2 C3:2', 4) + ' ' + rep('B1:2 B2:2', 4) },
        { wave: 'noise', vol: 0.06, s: rep('x:2', 32) },
      ] },
      crispo: { bpm: 120, loop: true, tracks: [
        { wave: 'p50', vol: 0.08, s: 'E4:2 R:1 G4:1 R:2 A4:2 R:2 G4:1 F#4:1 E4:4 | E4:2 R:1 G4:1 R:2 A4:2 R:2 C5:1 B4:1 A4:4' },
        { wave: 'triangle', vol: 0.22, s: 'E2:2 R:2 E2:2 R:2 E2:2 R:2 B1:2 R:2 | E2:2 R:2 E2:2 R:2 A1:2 R:2 B1:2 R:2' },
      ] },
      niveau3: { bpm: 132, loop: true, tracks: [
        { wave: 'p25', vol: 0.1, s: 'G4:2 C5:2 E5:2 G5:2 E5:2 C5:2 D5:4 | F4:2 A4:2 D5:2 F5:2 E5:2 D5:2 C5:4 | E4:2 G4:2 C5:2 E5:2 D5:2 C5:2 B4:2 A4:2 | G4:2 B4:2 D5:2 G5:2 F5:4 R:4 | C5:2 E5:2 G5:2 C6:2 B5:2 G5:2 A5:4 | F5:2 E5:2 D5:2 C5:2 D5:2 E5:2 F5:4 | E5:2 D5:2 C5:2 A4:2 B4:2 C5:2 D5:4 | G4:2 B4:2 D5:2 B4:2 C5:6 R:2' },
        { wave: 'triangle', vol: 0.25, s: 'C3:4 G2:4 C3:4 G2:4 | D3:4 A2:4 D3:4 A2:4 | C3:4 E3:4 A2:4 E3:4 | G2:4 D3:4 G2:8 | C3:4 G2:4 A2:4 E3:4 | F2:4 C3:4 F2:4 C3:4 | C3:4 A2:4 G2:4 D3:4 | G2:4 G2:4 C3:8' },
        { wave: 'noise', vol: 0.05, s: rep('x:1 R:1 R:2', 32) },
      ] },
      // Milhouse danse : basse disco en octaves, charleston sur le contretemps
      milhouse: { bpm: 124, loop: true, tracks: [
        { wave: 'p25', vol: 0.1, s: 'E5:2 R:2 E5:2 D5:2 E5:4 G5:2 E5:2 | D5:2 R:2 D5:2 C5:2 D5:4 E5:2 D5:2 | C5:2 R:2 C5:2 B4:2 C5:4 D5:2 E5:2 | A4:4 B4:4 C5:4 D5:4' },
        { wave: 'triangle', vol: 0.27, s: rep('A2:2 A3:2', 4) + ' ' + rep('G2:2 G3:2', 4) + ' ' + rep('F2:2 F3:2', 4) + ' ' + rep('E2:2 E3:2', 4) },
        { wave: 'noise', vol: 0.06, s: rep('R:2 x:2', 16) },
      ] },
      retraite: { bpm: 84, loop: true, tracks: [
        { wave: 'p50', vol: 0.08, s: 'E5:4 D5:2 C5:2 D5:4 E5:4 | G5:4 E5:4 D5:8 | C5:4 D5:2 E5:2 G5:4 A5:4 | G5:8 E5:4 R:4' },
        { wave: 'triangle', vol: 0.22, s: 'C3:8 G2:8 | A2:8 E2:8 | F2:8 C3:8 | G2:8 C3:8' },
      ] },
      // niveau 4 : le club de golf, un air de dimanche matin
      golf: { bpm: 128, loop: true, tracks: [
        { wave: 'p25', vol: 0.1, s: 'G4:2 B4:2 D5:2 G5:2 F#5:2 D5:2 E5:4 | C5:2 E5:2 G5:2 C6:2 B5:2 G5:2 A5:4 | G5:2 E5:2 D5:2 B4:2 C5:2 D5:2 E5:2 F#5:2 | G5:4 D5:4 G4:4 R:4 | E5:2 G5:2 E5:2 C5:2 D5:3 B4:1 G4:4 | A4:2 C5:2 E5:2 A5:2 G5:2 F#5:2 E5:4 | D5:2 F#5:2 A5:2 F#5:2 G5:2 E5:2 C5:2 A4:2 | B4:2 D5:2 C5:2 A4:2 G4:6 R:2' },
        { wave: 'triangle', vol: 0.25, s: 'G2:4 D3:4 G2:4 D3:4 | C3:4 G2:4 A2:4 E3:4 | C3:4 G2:4 D3:4 A2:4 | G2:4 D3:4 G2:8 | C3:4 G2:4 E2:4 B2:4 | A2:4 E3:4 A2:4 C3:4 | D3:4 A2:4 C3:4 D3:4 | G2:4 D3:4 G2:8' },
        { wave: 'noise', vol: 0.05, s: rep('x:2 R:2', 32) },
      ] },
      // le Marshal : une petite marche qui nargue
      marshal: { bpm: 160, loop: true, tracks: [
        { wave: 'p25', vol: 0.1, s: 'D5:1 D5:1 F5:2 D5:1 D5:1 G5:2 D5:1 D5:1 A5:2 G5:2 F5:2 | C5:1 C5:1 E5:2 C5:1 C5:1 F5:2 C5:1 C5:1 G5:2 F5:2 E5:2 | A#4:1 A#4:1 D5:2 A#4:1 A#4:1 F5:2 A#4:1 A#4:1 G5:2 A5:4 | A5:2 G5:2 F5:2 E5:2 C#5:4 A4:4' },
        { wave: 'triangle', vol: 0.26, s: rep('D2:2 D3:2', 4) + ' ' + rep('C2:2 C3:2', 4) + ' ' + rep('A#1:2 A#2:2', 4) + ' ' + rep('A1:2 A2:2', 4) },
        { wave: 'noise', vol: 0.06, s: rep('x:2', 32) },
      ] },
      // la toute fin : Simon dans le plâtre, pas content
      platre: { bpm: 92, loop: true, tracks: [
        { wave: 'p50', vol: 0.08, s: 'C5:4 A#4:2 A4:2 G4:8 | F4:4 G4:2 A4:2 G4:8 | C5:4 A#4:2 A4:2 G4:4 A4:4 | F4:12 R:4' },
        { wave: 'triangle', vol: 0.22, s: 'F2:8 C3:8 | A#1:8 C3:8 | F2:8 D#2:8 | F2:16' },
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
      rire: (t) => { for (let i = 0; i < 5; i++) tone(t + i * 0.12, 0.08, 620 - i * 45, 470 - i * 45, 'p50', 0.12); },
      masque: (t) => { noise(t, 0.35, 0.25, 1500); tone(t, 0.3, 200, 900, 'p25', 0.12); },
      cles: (t) => { for (let i = 0; i < 6; i++) tone(t + i * 0.05, 0.04, i % 2 ? 1800 : 2300, 0, 'square', 0.06); },
      furie: (t) => { tone(t, 0.5, 90, 260, 'square', 0.16); noise(t, 0.45, 0.2, 400); },
      approuve: (t) => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(t + i * 0.06, 0.08, f, 0, 'p25', 0.12)),
      tampon: (t) => { noise(t, 0.06, 0.25, 600); tone(t, 0.06, 200, 120, 'square', 0.12); },
      note: (t) => { tone(t, 0.07, 1047, 0, 'p50', 0.08); tone(t + 0.08, 0.07, 1319, 0, 'p50', 0.08); },
      danse: (t) => { tone(t, 0.05, 700, 0, 'p25', 0.08); tone(t + 0.07, 0.05, 940, 0, 'p25', 0.08); },
      sonnerie: (t) => { for (let i = 0; i < 8; i++) tone(t + i * 0.07, 0.06, i % 2 ? 1400 : 1700, 0, 'square', 0.06); },
      plouf: (t) => { noise(t, 0.45, 0.3, 300); tone(t, 0.3, 300, 80, 'triangle', 0.25); },
      honk: (t) => { tone(t, 0.12, 330, 250, 'p25', 0.13); tone(t + 0.15, 0.12, 330, 250, 'p25', 0.13); },
      fore: (t) => { tone(t, 0.05, 1200, 0, 'square', 0.08); noise(t, 0.06, 0.18, 4000); },
      bipbip: (t) => { tone(t, 0.08, 880, 0, 'square', 0.08); tone(t + 0.14, 0.08, 880, 0, 'square', 0.08); },
      crac: (t) => { noise(t, 0.14, 0.45, 1500); tone(t, 0.25, 420, 50, 'square', 0.18); noise(t + 0.15, 0.3, 0.2, 200); },
      censure: (t) => tone(t, 0.6, 1000, 0, 'square', 0.1),
      arrose: (t) => noise(t, 0.5, 0.12, 5000),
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
    Digit2: 'lvl2', Numpad2: 'lvl2', Digit3: 'lvl3', Numpad3: 'lvl3', Digit4: 'lvl4', Numpad4: 'lvl4',
  };
  function debloque(n) {
    try { return window.localStorage.getItem('simonbougon-niveau' + n) === '1'; } catch (e) { return false; }
  }
  function debloquer(n) {
    try { window.localStorage.setItem('simonbougon-niveau' + n, '1'); } catch (e) { /* rien */ }
  }
  const niveau2Debloque = () => debloque(2);
  // Raccourci pour tester : ?niveau=4 dans l'adresse débloque les niveaux 2 à 4 à l'écran titre.
  try {
    const m = /[?&#]niveau=?([234])/.exec(window.location.search + window.location.hash);
    if (m) for (let n = 2; n <= +m[1]; n++) debloquer(n);
  } catch (e) { /* rien */ }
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
    '»': '...../#.#../.#.#./..#.#/.#.#./#.#../.....', '♪': '..##./..#.#/..#../..#../.##../###../.#...', ' ': '...../...../...../...../...../...../.....',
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
    ouvrier: { h: '#e9eef2', S: '#e8b48f', s: '#c98f6b', R: '#d8e2e6', W: '#2f6fb3', K: '#3c4a5a' },
    cariste: { h: '#f4c430', S: '#c98f6b', s: '#a8714f', R: '#ff7f1a', W: '#f4f4a0', K: '#2c3a55' },
    sondeuse: { h: '#b03a7a', S: '#f2c9a5', s: '#d6a47f', R: '#2e8b57', K: '#2a2a3a' },
    cadre: { h: '#5a5a5a', S: '#e8b48f', s: '#c98f6b', R: '#4a4f5a', W: '#c0392b', K: '#2a2d34' },
    // niveau 3 : l'équipe TI (coton ouaté), les RH et le gestionnaire de processus
    ti: { h: '#3b2a1a', S: '#e8b48f', s: '#c98f6b', R: '#6b7b8c', W: '#d8dee6', K: '#2c3e50' },
    ti2: { h: '#d4ad3a', S: '#a8714f', s: '#8a573a', R: '#27ae60', W: '#a5e3bd', K: '#34495e' },
    rh: { h: '#a0522d', S: '#f2c9a5', s: '#d6a47f', R: '#e07aa0', W: '#ffffff', K: '#3a2a44' },
    gp: { h: '#222222', S: '#e3a98a', s: '#c4876a', R: '#2e86c1', W: '#f4d03f', K: '#2a2d34' },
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

  // Crispo : crâne dégarni, cheveux foncés sur les côtés, très longue barbe noire et grise,
  // habit noir, chemise blanche, regard de côté et sourire en coin. Narquois de série.
  const CRISPO_TETE = [
    '.......SSSSSS.......',
    '.....SSSSSSSSSS.....',
    '....SSSSSSSSSSSS....',
    '...HSSSSSSSSSSSSH...',
    '...HSSSSSSSSSkkSH...',
    '..HHSSkkkSSSSSSSHH..',
    '..HHSSSSSSSSSSSSHH..',
    '..HSSSWkkSSSWkkSSH..',
    '..HSSSSSSSSSSSSSSH..',
    '..sSSSSSSSssSSSSSs..',
    '..BSSSSSSSssSSSSSB..',
    '..BBSBBBBBBBBBBSBB..',
    '..BBBBBBBBBkkkBBBB..',
    '..BBBBBBBBBBBBBBBB..',
  ];
  const CRISPO_RIRE = CRISPO_TETE.slice();
  CRISPO_RIRE[7] = '..HSSSkkkSSSkkkSSH..';
  CRISPO_RIRE[12] = '..BBBBBkkkkkkBBBBB..';
  CRISPO_RIRE[13] = '..BBBBBkRRRkBBBBBB..';
  // Le masque de caoutchouc de « Gontran Lachance » : cheveux blonds, verres fumés, grand sourire.
  // La barbe dépasse quand même en dessous.
  const MASQUE_TETE = [
    '......YYYYYYYY......',
    '....YYYYYYYYYYYY....',
    '...YYYYYYYYYYYYYY...',
    '..YYYYmmmmmmYYYYYY..',
    '..YYmmmmmmmmmmmmYY..',
    '..Ymmmmmmmmmmmmmmm..',
    '..mmkkkkkmmkkkkkmm..',
    '..mmkkkkkkkkkkkkmm..',
    '..mmmkkkmmmmkkkmmm..',
    '..mmmmmmmnnmmmmmmm..',
    '..mmWWWWWWWWWWWWmm..',
    '..mmkWWWWWWWWWWkmm..',
    '..BmmkkkkkkkkkkmmB..',
    '..BBmmmmmmmmmmmmBB..',
  ];
  const CRISPO_CORPS = [
    '.JJBBBBBBBBBBBBBBJJ.',
    'JJJBBbBBBBBBBBbBBJJJ',
    'JJJWBBBBbBBbBBBBWJJJ',
    'JjJWBbBBBBBBBBbBWJjJ',
    'JjJWWBBbBBBBbBBWWJjJ',
    'SjJWWBBBgBBgBBBWWJjS',
    'SJJJWWbBBggBBbWWJJJS',
    '.JJJJWWbBggBbWWJJJJ.',
    '.JJJJJWWgbbgWWJJJJJ.',
    '.JJJJJJWWggWWJJJJJJ.',
    '.JJJJJJJWTTWJJJJJJJ.',
    '.JJJJJJJJJJJJJJJJJJ.',
  ];
  const CRISPO_JAMBES = {
    A: ['..PPPPPPP..PPPPPPP..', '..PPPPPP....PPPPPP..', '..PPPPP......PPPPP..', '..PPPPP......PPPPP..', '.OOOOOO......OOOOOO.'],
    B: ['...PPPPPP..PPPPPP...', '....PPPPP..PPPPP....', '.....PPPP..PPPP.....', '.....PPPP..PPPP.....', '....OOOOO..OOOOO....'],
  };
  const PAL_CRISPO = {
    S: '#efc6b0', s: '#d7a38b', H: '#2b2622', k: '#16110f', W: '#ffffff', B: '#1d1a19', b: '#5a5450', g: '#a9a39d',
    J: '#18181f', j: '#34343f', T: '#0b0b0b', P: '#202028', O: '#0b0b0d', Y: '#f0d060', m: '#e8a070', n: '#c98058', R: '#c0392b',
  };
  const CRISPO = {};
  for (const [nom, tete] of [['', CRISPO_TETE], ['r', CRISPO_RIRE], ['m', MASQUE_TETE]]) {
    CRISPO[nom + 'A'] = sprite([...tete, ...CRISPO_CORPS, ...CRISPO_JAMBES.A], PAL_CRISPO, OUT);
    CRISPO[nom + 'B'] = sprite([...tete, ...CRISPO_CORPS, ...CRISPO_JAMBES.B], PAL_CRISPO, OUT);
  }
  CRISPO.flash = sprite([...CRISPO_TETE, ...CRISPO_CORPS, ...CRISPO_JAMBES.A], flashPal(PAL_CRISPO), '#ffffff');
  CRISPO.mflash = sprite([...MASQUE_TETE, ...CRISPO_CORPS, ...CRISPO_JAMBES.A], flashPal(PAL_CRISPO), '#ffffff');
  CRISPO.masque = sprite(MASQUE_TETE.slice(0, 12), PAL_CRISPO, OUT);

  // Agent virtuel « Pinotto 3000 » : un robot conversationnel qui saute partout
  const ROBOT_HAUT = [
    '......rr......',
    '.......a......',
    '..GGGGGGGGGG..',
    '..GddddddddG..',
    '..GdccddccdG..',
    '..GdccddccdG..',
    '..GddddddddG..',
    '..GdcddddcdG..',
    '..GddccccddG..',
    '..GGGGGGGGGG..',
    '...LLLLLLLL...',
  ];
  const PAL_ROBOT = { r: '#ff4d4d', a: '#777777', G: '#c9ced6', d: '#1d2b3a', c: '#5ff2e0', L: '#8a93a0', w: '#f4d03f', O: '#444444' };
  const ROBOT = {
    A: sprite([...ROBOT_HAUT, '..LLLwwwwLLL..', '...LL....LL...', '..OOO....OOO..'], PAL_ROBOT, OUT),
    B: sprite([...ROBOT_HAUT, '..LLLwwwwLLL..', '...LLLLLLLL...', '..OOOOOOOOOO..'], PAL_ROBOT, OUT),
  };

  // Drone de livraison qui largue des pinottes pas fraîches
  const DRONE_CORPS = [
    '..g..........g..',
    '..gggggggggggg..',
    '...gGGGGGGGGg...',
    '....GkGGGGkG....',
    '.......gg.......',
    '.....bbbbbb.....',
    '.....bBYYBb.....',
    '.....bBBBBb.....',
  ];
  const PAL_DRONE = { r: '#dfe6ee', g: '#555b66', G: '#2f6fb3', k: '#ff4040', b: '#7a5230', B: '#b07a48', Y: '#e8c23a' };
  const DRONE = {
    A: sprite(['rrrrr......rrrrr', ...DRONE_CORPS], PAL_DRONE, OUT),
    B: sprite(['.rrr........rrr.', ...DRONE_CORPS], PAL_DRONE, OUT),
  };

  // Courriel « répondre à tous » qui vole et largue des enveloppes
  const COURRIEL_CORPS = [
    '.WWWWWWWWWWWW.',
    '.WkWWWWWWWWkW.',
    '.WWkWWWWWWkWW.',
    '.WWWkWWWWkWWW.',
    '.WWWWkkkkWWWW.',
    '.WWWWWWWWWWWW.',
    '..RRR.........',
  ];
  const PAL_COURRIEL = { W: '#f4f4f4', k: '#9aa3ad', R: '#e74c3c', a: '#9fe3ff' };
  const COURRIEL = {
    A: sprite(['aa..........aa', ...COURRIEL_CORPS], PAL_COURRIEL, OUT),
    B: sprite(['..aa......aa..', ...COURRIEL_CORPS], PAL_COURRIEL, OUT),
  };

  // Milhouse : le collègue le plus déterminé de l'équipe TI. Cheveux bruns frisés, moustache,
  // chemise menthe à manches courtes, cravate rouge, cordon de badge, espadrilles blanches pour danser.
  const MIL_TETE = [
    '.....HHHHHHH......',
    '...HHHHHHHHHHH....',
    '..HHHHHhHHHhHHH...',
    '..HHhHHHHHHHHHHH..',
    '..HHSSSSSSSSSSHH..',
    '..HSkkSSSSSSkkSH..',
    '..SSSSSSSSSSSSSS..',
    '..SSWkSSSSSSWkSS..',
    '.sSSSSSSssSSSSSSs.',
    '..SSSSSSssSSSSSS..',
    '..SSSMMMMMMMMSSS..',
    '..SSSSkWWWWkSSSS..',
    '...SSSSkkkkSSSS...',
    '.....SSSSSSSS.....',
  ];
  const MIL_CORPS = [
    '..GGGGGGrrGGGGGG..',
    '.GGGGGGGrrGGGGGGG.',
    'GGGGGGGGrrGGGGGGGG',
    'GGGGLGGGrrGGGLGGGG',
    'SSGGGLGGrrGGLGGGSS',
    'SSGGGGLGrrGLGGGGSS',
    'SS.GGGGLrrLGGGG.SS',
    '...GGGGGwwGGGGG...',
    '...GGGGGwwGGGGG...',
    '...GGGGGGGGGGGG...',
    '...KKKKKKKKKKKK...',
    '...PPPPPPPPPPPP...',
  ];
  const MIL_JAMBES = {
    A: ['...PPPPP..PPPPP...', '...PPPP....PPPP...', '...PPPP....PPPP...', '...PPPP....PPPP...', '..OOOOO....OOOOO..'],
    B: ['...PPPPPPPPPPPPP..', '...PPPP....PPPPPP.', '...PPPP......PPOO.', '...PPPP...........', '..OOOOO...........'],
  };
  const PAL_MIL = {
    H: '#4a2c17', h: '#6b4226', S: '#f0c19e', s: '#d9a07c', k: '#1d1410', W: '#ffffff', M: '#4a2c17',
    G: '#9ee0b8', r: '#c0392b', L: '#2f6fb3', w: '#e8f4ff', K: '#2b2b2b', P: '#5d6670', O: '#f4f4f4',
  };
  const PAL_MIL_FACHE = Object.assign({}, PAL_MIL, { S: '#f19484', s: '#e8766a' });
  const MILHOUSE = {
    A: sprite([...MIL_TETE, ...MIL_CORPS, ...MIL_JAMBES.A], PAL_MIL, OUT),
    B: sprite([...MIL_TETE, ...MIL_CORPS, ...MIL_JAMBES.B], PAL_MIL, OUT),
    fA: sprite([...MIL_TETE, ...MIL_CORPS, ...MIL_JAMBES.A], PAL_MIL_FACHE, OUT),
    fB: sprite([...MIL_TETE, ...MIL_CORPS, ...MIL_JAMBES.B], PAL_MIL_FACHE, OUT),
    flash: sprite([...MIL_TETE, ...MIL_CORPS, ...MIL_JAMBES.A], flashPal(PAL_MIL), '#ffffff'),
  };

  // Niveau 4 : les golfeurs (casquette à visière à la place du casque d'écoute)
  const GOLF_HAUT = AGENT_HAUT.map((r, i) => {
    if (i === 3) return '..hhhhhhhhhhhhh.';
    return r.replace(/g/g, '.').replace(/G/g, 'S').replace(/m/g, '.');
  });
  const GOLF_PALS = {
    golfeur: { h: '#f4f4f4', S: '#f2c9a5', s: '#d6a47f', R: '#ff7fb0', W: '#ffffff', K: '#c2a878' },
    golfeur2: { h: '#1f3a6b', S: '#e8b48f', s: '#c98f6b', R: '#8fd3ff', W: '#1f3a6b', K: '#e74c3c' },
    golfeuse: { h: '#e8c23a', S: '#f2c9a5', s: '#d6a47f', R: '#b2f0a0', W: '#2e7d32', K: '#f4f4f4' },
    prepose: { h: '#1f5d3a', S: '#a8714f', s: '#8a573a', R: '#1f5d3a', W: '#f2c94c', K: '#2c2c3a' },
  };
  for (const k in GOLF_PALS) {
    const pal = Object.assign({}, AGENT_BASE, GOLF_PALS[k]);
    AGENTS[k] = { A: sprite([...GOLF_HAUT, ...AGENT_JAMBES.A], pal, OUT), B: sprite([...GOLF_HAUT, ...AGENT_JAMBES.B], pal, OUT) };
  }
  // Bernache du Canada : elle garde le terrain mieux que le Marshal
  const BERNACHE_RANGS = [
    '..........kk....',
    '.........kkkk...',
    '.........kWkkkk.',
    '.........kWWk...',
    '..........kk....',
    '..........kk....',
    '..........kk....',
    '...bbbbbbbkk....',
    '..bBBBBBBBBbb...',
    '.bBBbbbBBBBBBb..',
    'bBBBBBBBBBBBBb..',
    '.bbBBBBBBBBbb...',
    '...WWWWWWWW.....',
  ];
  const PAL_BERNACHE = { k: '#1a1a1a', W: '#f4f4f4', b: '#5b4a3c', B: '#8c7a66', O: '#2a2a2a' };
  const BERNACHE = {
    A: sprite([...BERNACHE_RANGS, '.....OO..OO.....'], PAL_BERNACHE, OUT),
    B: sprite([...BERNACHE_RANGS, '....OO....OO....'], PAL_BERNACHE, OUT),
  };
  // Le Marshal (Gaétan) : casquette blanche, verres fumés, grosse moustache grise,
  // polo jaune fluo, insigne, bermuda kaki, bas blancs. Il a toujours raison (selon lui).
  const MARSHAL_TETE = [
    '.....WWWWWWWW.....',
    '....WWWWWWWWWW....',
    '....WWWRRRRWWW....',
    '...WWWWWWWWWWWWWW.',
    '....HSSSSSSSSH....',
    '....SSSSSSSSSS....',
    '...SkkkkkSkkkkkS..',
    '...SkkkkkSkkkkkS..',
    '....SSSSssSSSS....',
    '...sSSSSssSSSSs...',
    '....SGGGGGGGGS....',
    '....SSSkkkkSSS....',
    '.....SSSSSSSS.....',
    '......SSSSSS......',
  ];
  const MARSHAL_RIRE = MARSHAL_TETE.slice();
  MARSHAL_RIRE[11] = '....SSkRRRRkSS....';
  const MARSHAL_CORPS = [
    '...YYYYYWWYYYYY...',
    '..YYYYYYWWYYYYYY..',
    '.YYYYYYYYYYYYYYYY.',
    'YYYYYYYYYYYYYYYYYY',
    'SSYYYYYYYYYYYYYYSS',
    'SSYYYYYYYYYYBBYYSS',
    'SS.YYYYYYYYYBBY.SS',
    '...YYYYYYYYYYYY...',
    '...YYYYYYYYYYYY...',
    '...KKKKKKKKKKKK...',
    '...PPPPkkPPPPPP...',
    '...PPPPkkPPPPPP...',
  ];
  const MARSHAL_JAMBES = {
    A: ['....SSS....SSS....', '....WWW....WWW....', '....WWW....WWW....', '....WWW....WWW....', '...OOOO...OOOOO...'],
    B: ['....SSS...SSS.....', '....WWW...WWW.....', '.....WWW.WWW......', '.....WWW.WWW......', '....OOOO.OOOO.....'],
  };
  const PAL_MARSHAL = {
    W: '#ffffff', R: '#c0392b', H: '#bdbdbd', S: '#f4b08c', s: '#d98a6a', k: '#111111', G: '#d9d9d9',
    Y: '#d8f03c', B: '#2f6fb3', K: '#3b2a1f', P: '#c2a878', O: '#7a4a2a',
  };
  const PAL_MARSHAL_FACHE = Object.assign({}, PAL_MARSHAL, { S: '#f0786a', s: '#d65a4e' });
  const MARSHAL = {};
  for (const [nom, tete] of [['', MARSHAL_TETE], ['r', MARSHAL_RIRE]]) {
    MARSHAL[nom + 'A'] = sprite([...tete, ...MARSHAL_CORPS, ...MARSHAL_JAMBES.A], PAL_MARSHAL, OUT);
    MARSHAL[nom + 'B'] = sprite([...tete, ...MARSHAL_CORPS, ...MARSHAL_JAMBES.B], PAL_MARSHAL, OUT);
    MARSHAL['f' + nom + 'A'] = sprite([...tete, ...MARSHAL_CORPS, ...MARSHAL_JAMBES.A], PAL_MARSHAL_FACHE, OUT);
    MARSHAL['f' + nom + 'B'] = sprite([...tete, ...MARSHAL_CORPS, ...MARSHAL_JAMBES.B], PAL_MARSHAL_FACHE, OUT);
  }
  MARSHAL.flash = sprite([...MARSHAL_TETE, ...MARSHAL_CORPS, ...MARSHAL_JAMBES.A], flashPal(PAL_MARSHAL), '#ffffff');
  // La main de Simon, pour la toute fin (de dos, le majeur bien levé)
  const MAIN_DOIGT = sprite([
    '......oo......',
    '.....oSSo.....',
    '.....oSSo.....',
    '.....oSSo.....',
    '.....oSso.....',
    '.....oSSo.....',
    '..oo.oSSo.oo..',
    '.oSSooSSooSSo.',
    '.oSsooSSooSso.',
    '.oSSSSSSSSSSoo',
    'ooSSSSSSSSSSSo',
    'oSSoSSSSSSSSSo',
    'oSSSoSSSSSSSSo',
    '.oSSSSSSSSSSo.',
    '..oSSSSSSSSo..',
    '...oSSSSSSo...',
    '...oWWWWWWo...',
    '...oTTTTTTo...',
  ], { S: '#f2c4a0', s: '#d99c78', W: '#f7f7f7', T: '#1ba9b8' }, OUT);

  // Simon content (pour la toute fin) : on inverse la bouche
  const SIMON_TETE_CONTENT = SIMON_TETE.slice();
  SIMON_TETE_CONTENT[12] = '...DkDDDDDDkD...';
  SIMON_TETE_CONTENT[13] = '...DDkkkkkkDD...';
  SIMON.content = {};
  for (const pose of ['repos', 'marcheA', 'marcheB', 'saut', 'lance']) {
    const corps = { repos: ['haut', 'jambes'], marcheA: ['haut', 'marcheA'], marcheB: ['haut', 'marcheB'], saut: ['haut', 'saut'], lance: ['hautLance', 'jambes'] }[pose];
    SIMON.content[pose] = sprite([...SIMON_TETE_CONTENT, ...SIMON_CORPS[corps[0]], ...SIMON_CORPS[corps[1]]], PAL_SIMON, OUT);
  }
  // Simon, la jambe dans le plâtre (finale du niveau 4)
  SIMON.platre = sprite([...SIMON_TETE, ...SIMON_CORPS.haut, '...PPPPPPPCCCC..', '...PPPP..CCCCC..', '...PPP...CCCcC..', '..OOOO...CCCCC..'],
    Object.assign({}, PAL_SIMON, LOOKS.rouge, { C: '#f7f7f7', c: '#9aa3ad' }), OUT);

  const IMG = {
    peanut: sprite(['.HH..HH.', 'HhHHHHhH', 'HHHhHHHH', '.HH..HH.'], { H: '#d9a35b', h: '#a8743a' }, '#3a2410'),
    pourrie: sprite(['.HH..HH.', 'HhHHHHhH', 'HHHhHHHH', '.HH..HH.'], { H: '#9bb54a', h: '#5d7a24' }, '#1f2e0c'),
    papier: sprite(['WWWWW.', 'WkkkWW', 'WWWWWW', 'WkkkkW', 'WWWWWW', 'WkkkkW', 'WWWWWW'], { W: '#ffffff', k: '#8899bb' }, '#333344'),
    plainte: sprite(['WWWWWW..', 'WWWWWWW.', 'WWWRRWWW', 'WWWRRWWW', 'WWWRRWWW', 'WWWWWWWW', 'WWWRRWWW', 'WWWWWWWW'], { W: '#ffffff', R: '#d63030' }, '#222222'),
    cafe: sprite(['..w..w..', '.w..w...', 'WWWWWW..', 'WRRRRWW.', 'WWWWWW.W', 'WWWWWWW.', 'WWWWWW..', '.WWWW...'], { W: '#f5f5f5', R: '#8a5a2b', w: '#cfd8e0' }, '#222222'),
    sac: sprite(['.YYYYYY.', 'YYYYYYYY', 'YRRRRRRY', 'YRHHHHRY', 'YRHhhHRY', 'YRRRRRRY', 'YYYYYYYY'], { Y: '#e8c23a', R: '#c0392b', H: '#d9a35b', h: '#a8743a' }, '#222222'),
    cles: sprite(['.YY.....', 'Y..YYYYY', '.YY..Y.Y'], { Y: '#f2c94c' }, '#5c3a10'),
    sondage: sprite(['WWWWWWW', 'WkWgggW', 'WWWWWWW', 'WkWgggW', 'WWWWWWW'], { W: '#ffffff', k: '#2e8b57', g: '#999999' }, '#2a2a3a'),
    cheque: sprite(['WWWWWWWWWWWW', 'WGGGWWWWWWWW', 'WWWWWWWWGGGW', 'WGGGGGGGWWWW', 'WWWWWWWWWWWW'], { W: '#e9f5e1', G: '#3c8d40' }, '#1d3d1e'),
    billet: sprite(['YYYYYYY', 'YkkkkYY', 'YYYYYYY', 'YkkYkkY', 'YYYYYYY', 'YRRRRRY'], { Y: '#fff3a8', k: '#7a6a2a', R: '#e74c3c' }, '#3a3010'),
    enveloppe: sprite(['WWWWWWW', 'WkWWWkW', 'WWkWkWW', 'WWWkWWW', 'WWWWWWW'], { W: '#f4f4f4', k: '#9aa3ad' }, '#2a2a3a'),
    badge: sprite(['..LL..', 'WWWWWW', 'WSSWkW', 'WSSWWW', 'WWWkkW', 'WWWWWW'], { L: '#2f6fb3', W: '#ffffff', S: '#f2c4a0', k: '#555555' }, '#222222'),
    telephone: sprite(['kkkkk', 'kGGGk', 'kGGGk', 'kkkkk', 'kWkWk', 'kkkkk', 'kWkWk', 'kkkkk'], { k: '#222222', G: '#9fe3ff', W: '#888888' }, '#000000'),
  };

  // ------------------------------------------------------------------ niveaux
  // Chaque niveau décrit sa carte, ses ennemis, ses objets, ses sections et son décor.
  // La carte courante est dans MAP ; loadLevel(n) la reconstruit.
  let MAP = [];
  const fill = (x0, x1, y0, y1, ch) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) MAP[y][x] = ch; };
  const sol = (x0, x1) => fill(x0, x1, 9, 10, '#');
  const bloc = (x, y, w, h, ch = 'X') => fill(x, x + w - 1, y, y + h - 1, ch);
  const plate = (x, y, w) => fill(x, x + w - 1, y, y, '-');
  const T = (tx) => tx * TS;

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
    caisse: makeTile((g) => {
      rect(g, 0, 0, 16, 16, '#6b4a26'); rect(g, 1, 1, 14, 14, '#b9864a'); rect(g, 1, 1, 14, 2, '#d6a364');
      rect(g, 1, 7, 14, 2, '#8c6234'); for (let i = 0; i < 14; i++) rect(g, 1 + i, 1 + i, 1, 1, '#8c6234');
      rect(g, 3, 10, 10, 3, '#e8d7b0'); rect(g, 4, 11, 8, 1, '#c0392b');
    }),
    passerelle: makeTile((g) => {
      rect(g, 0, 0, 16, 5, '#3d434c'); rect(g, 0, 0, 16, 1, '#9aa3ad');
      for (let i = 0; i < 16; i += 4) { rect(g, i, 1, 2, 2, '#f4c430'); rect(g, i + 2, 1, 2, 2, '#1d1d1d'); }
      rect(g, 0, 3, 16, 1, '#5b626c');
    }),
    // pile de cartables de documentation (jamais lue)
    doc: makeTile((g) => {
      rect(g, 0, 0, 16, 16, '#2a2a30');
      const cols = ['#c0392b', '#2e86c1', '#27ae60', '#f39c12', '#8e44ad'];
      for (let i = 0; i < 5; i++) { rect(g, 1 + i * 3, 1, 3, 15, cols[i]); rect(g, 1 + i * 3, 4, 3, 2, '#f4f4f4'); rect(g, 1 + i * 3, 12, 1, 3, '#00000055'); }
      rect(g, 0, 0, 16, 1, '#55555f');
    }),
    // porte du comité d'approbation des changements
    porte: makeTile((g) => {
      rect(g, 0, 0, 16, 16, '#5d656c'); rect(g, 2, 0, 12, 16, '#8e979f');
      for (let i = 0; i < 16; i += 4) { rect(g, 2, i, 12, 2, '#c0392b'); rect(g, 2, i + 2, 12, 2, '#f4f4f4'); }
      rect(g, 0, 0, 2, 16, '#3d4148'); rect(g, 14, 0, 2, 16, '#3d4148');
    }),
    // niveau 4 : haie taillée au carré, bunker de sable, filet de protection
    haie: makeTile((g) => {
      rect(g, 0, 0, 16, 16, '#2e6b2e'); rect(g, 1, 1, 14, 14, '#3f8f3c');
      for (let i = 0; i < 9; i++) rect(g, (i * 7 + 2) % 14 + 1, (i * 5 + 3) % 13 + 1, 2, 2, i % 2 ? '#5bbf55' : '#2e6b2e');
      rect(g, 1, 1, 14, 1, '#6fd16a');
    }),
    sable: makeTile((g) => {
      rect(g, 0, 0, 16, 16, '#d9bf7a'); rect(g, 0, 0, 16, 3, '#f1dfa4'); rect(g, 0, 3, 16, 1, '#c9ac66');
      for (let i = 0; i < 7; i++) rect(g, (i * 5 + 2) % 15, 5 + (i * 3) % 10, 1, 1, '#b8985a');
    }),
    filet: makeTile((g) => {
      for (let i = 0; i < 16; i += 4) { rect(g, i + 1, 0, 1, 16, '#1d3a1d'); rect(g, 0, i + 1, 16, 1, '#1d3a1d'); }
      rect(g, 7, 0, 2, 16, '#6b4423');
    }),
  };

  const LEVELS = {
    1: {
      num: 1, cols: 188, arena: 168, outside: 22, cp: 150, cpNum: 42, music: 'niveau', slow: [106, 130],
      titre: 'NIVEAU 1', nomBoss: 'PDG',
      cpLigne: "MON NUMÉRO : 42. ON M'APPELLE QUAND?",
      ciel: { bandes: ['#79c4ef', '#95d1f2', '#b7e0f5'], bat: ['#7c8aa5', '#6d7b96', '#8796af', '#71809b'], fen: '#a9bcd6', toit: '#eef4ff', etoiles: false, neige: '#ffffff' },
      pals: ['a1', 'a2', 'a3'],
      build() {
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
      },
      // [type, colonne, rangée, palette] (rangée = dessous des pieds, ou centre pour ce qui vole)
      ennemis: [
        ['agent', 28], ['agent', 46], ['tel', 50, 5], ['agent', 54], ['chef', 70], ['agent', 76],
        ['tel', 88, 4], ['agent', 93], ['tel', 96, 4], ['agent', 112], ['agent', 118], ['agent', 124],
        ['chef', 127.5, 7], ['tel', 140, 5], ['agent', 145], ['agent', 160],
      ],
      plaintes: [
        [24, 7], [25, 7], [26, 7], [36.6, 6], [37.5, 5], [38.4, 6],
        [43, 5], [44, 5], [45, 5], [46, 5], [62, 5], [66, 5], [67, 5], [68, 5], [71, 3], [72, 3], [73, 3],
        [81.5, 6], [85, 8], [86, 8], [87, 8], [90, 6], [98, 5], [99, 5],
        [108, 7], [115, 6], [121, 7], [131.5, 6], [132.5, 6], [138, 8], [139, 8],
        [156, 5], [157, 5], [158, 5], [163, 8], [164, 8], [165, 8],
      ],
      cafes: [[35, 8], [75, 8], [94, 5], [149, 8], [177, 5]],
      sections: [
        { x0: 22, x1: 61, mur: '#e8dcc0', lambris: '#b89c6e', tapis: '#5a6b8c', tapis2: '#4a5a78' },
        { x0: 61, x1: 106, mur: '#d5dbe0', lambris: '#8fa1b0', tapis: '#6a6f7a', tapis2: '#585d68' },
        { x0: 106, x1: 151, mur: '#dde6cf', lambris: '#9fb28a', tapis: '#7a6a5a', tapis2: '#66584a' },
        { x0: 151, x1: 168, mur: '#cdb79c', lambris: '#7a4e30', tapis: '#7b2d2d', tapis2: '#652424' },
        { x0: 168, x1: 188, mur: '#c4a57c', lambris: '#5c3a22', tapis: '#8e1f2a', tapis2: '#751822' },
      ],
      decor: [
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
      ],
    },

    // Niveau 2 : l'usine, l'entrepôt, le centre d'appels « 2.0 » et l'étage de la direction.
    2: {
      num: 2, cols: 196, arena: 176, outside: 20, cp: 160, cpNum: 43, music: 'niveau2', slow: null,
      titre: 'NIVEAU 2', nomBoss: 'PRÉSIDENT',
      cpLigne: 'NUMÉRO 43. AU MOINS, ÇA AVANCE!',
      ciel: { bandes: ['#2b1d4a', '#6a2c5e', '#d0606a'], bat: ['#3a2f4d', '#2f2742', '#463956', '#352b48'], fen: '#f7d774', toit: '#ff9e7a', etoiles: true, neige: '#ffe9f2' },
      pals: ['ouvrier'],
      build() {
        sol(0, 33); sol(36, 70); sol(73, 112); sol(115, 140); sol(143, COLS - 1);
        fill(22, 29, 9, 9, '>');                       // convoyeur au sol (pousse vers la droite)
        bloc(31, 8, 1, 1, 'C');
        plate(39, 6, 4);
        fill(46, 50, 6, 6, '>');                       // convoyeur en hauteur
        bloc(54, 8, 1, 1, 'C'); bloc(55, 7, 1, 2, 'C'); bloc(56, 6, 1, 3, 'C');
        fill(60, 66, 9, 9, '<');                       // convoyeur qui pousse vers la gauche
        bloc(68, 7, 2, 2, 'C');
        plate(76, 6, 3); plate(81, 4, 3);
        bloc(87, 8, 1, 1, 'C'); bloc(88, 6, 2, 3, 'C');
        plate(98, 6, 3);
        bloc(104, 8, 2, 1, 'C');
        plate(117, 6, 4); plate(124, 4, 3);
        bloc(138, 7, 2, 2, 'C');
        plate(156, 6, 3);
        plate(180, 6, 3); plate(190, 6, 3);
      },
      ennemis: [
        ['agent', 40, 9, 'ouvrier'], ['agent', 48, 9, 'ouvrier'], ['cariste', 64], ['agent', 76, 6, 'ouvrier'],
        ['drone', 80, 4], ['cariste', 92], ['drone', 96, 4], ['agent', 101, 9, 'ouvrier'],
        ['robot', 110], ['robot', 119], ['sondeuse', 125, 4], ['robot', 130], ['sondeuse', 136], ['drone', 146, 4],
        ['agent', 152, 9, 'cadre'], ['agent', 168, 9, 'cadre'],
      ],
      plaintes: [
        [24, 7], [26, 7], [28, 7], [34.5, 6], [35.5, 6], [39, 5], [40, 5], [41, 5], [42, 5],
        [46, 5], [47, 5], [48, 5], [49, 5], [50, 5], [54, 7], [55, 6], [56, 5],
        [62, 8], [63, 8], [64, 8], [68, 6], [69, 6], [71.5, 6], [72.5, 6],
        [76, 5], [77, 5], [78, 5], [81, 3], [83, 3], [88, 5], [89, 5], [98, 5], [99, 5], [100, 5],
        [113.5, 6], [117, 5], [118, 5], [119, 5], [120, 5], [124, 3], [126, 3], [138, 6], [139, 6], [141.5, 6],
        [150, 8], [156, 5], [158, 5], [171, 8], [172, 8], [173, 8],
      ],
      cafes: [[33, 8], [82, 3], [107, 8], [125, 3], [157, 5], [185, 5]],
      sections: [
        { x0: 20, x1: 62, mur: '#8e9399', lambris: '#f4c430', rayures: true, tapis: '#4f555d', tapis2: '#3f444b', metal: true },
        { x0: 62, x1: 104, mur: '#a3684a', lambris: '#4a3a30', briques: true, tapis: '#5a5048', tapis2: '#48403a' },
        { x0: 104, x1: 146, mur: '#2c2550', lambris: '#18e0c8', neon: true, tapis: '#35306b', tapis2: '#2a2655' },
        { x0: 146, x1: 176, mur: '#e9e4dc', lambris: '#c9a227', tapis: '#1f3a6b', tapis2: '#183056' },
        { x0: 176, x1: 196, mur: '#2a2a2e', lambris: '#c9a227', tapis: '#141418', tapis2: '#0e0e12', marbre: true },
      ],
      decor: [
        { t: 'lampadaire', x: T(1) + 4 },
        { t: 'camion', x: T(5) + 8 },
        { t: 'lampadaire', x: T(10) + 8 },
        { t: 'usine', x: T(13) },
        { t: 'affiche', x: T(21), y: 22, w: 80, txt: 'JOURS SANS ACCIDENT : 0', bg: '#1d1d1d', fg: '#f4c430' },
        { t: 'cuve', x: T(33) },
        { t: 'affiche', x: T(42), y: 20, w: 100, txt: 'DATE DE PÉREMPTION : OPTIONNELLE', bg: '#ffffff', fg: '#8a1c1c' },
        { t: 'cuve', x: T(51) },
        { t: 'affiche', x: T(57), y: 24, w: 92, txt: 'CONTRÔLE DE QUALITÉ : EN PAUSE DEPUIS 1987', bg: '#f4c430', fg: '#1d1d1d' },
        { t: 'etagere', x: T(63) }, { t: 'etagere', x: T(71) },
        { t: 'affiche', x: T(74), y: 22, w: 80, txt: 'STOCK DE 1987 À ÉCOULER', bg: '#e8d7b0', fg: '#5c3a22' },
        { t: 'etagere', x: T(91) },
        { t: 'affiche', x: T(93), y: 70, w: 64, txt: 'NE PAS OUVRIR (ODEUR)', bg: '#ffd23f', fg: '#222' },
        { t: 'affiche', x: T(105), y: 18, w: 112, txt: 'NOUVEAU! SERVICE 100 % AUTOMATISÉ', bg: '#18e0c8', fg: '#2c2550' },
        { t: 'ecran', x: T(111), y: 40, txt: 'BONJOUR!' }, { t: 'ecran', x: T(121) + 8, y: 30, txt: '404' },
        { t: 'affiche', x: T(128), y: 22, w: 100, txt: 'PARLER À UN HUMAIN : OPTION RETIRÉE', bg: '#ff4d8d', fg: '#fff' },
        { t: 'serveurs', x: T(140) + 4 },
        { t: 'ascenseur', x: T(147) },
        { t: 'affiche', x: T(150) + 8, y: 20, w: 96, txt: 'ÉTAGE DE LA DIRECTION', bg: '#1f3a6b', fg: '#f2c94c' },
        { t: 'plante', x: T(163) },
        { t: 'affiche', x: T(169) + 8, y: 30, w: 80, txt: 'SALLE DU CONSEIL →', bg: '#141418', fg: '#f2c94c' },
        { t: 'portrait2', x: T(178), y: 20 },
        { t: 'graphique', x: T(184), y: 24 },
        { t: 'affiche', x: T(189) + 8, y: 22, w: 100, txt: 'GONTRAN LACHANCE PRÉSIDENT DU CONSEIL', bg: '#141418', fg: '#e3b23c' },
      ],
    },

    // Niveau 3 : le siège social. Hall d'accueil, open space de l'équipe TI (lent), porte du comité
    // d'approbation, salle des serveurs, corridor de la direction et salle de réunion 4B.
    3: {
      num: 3, cols: 196, arena: 176, outside: 20, cp: 151, cpNum: 44, music: 'niveau3', slow: [62, 108],
      gate: 102, garde: 155,
      titre: 'NIVEAU 3', nomBoss: 'MILHOUSE',
      cpLigne: 'NUMÉRO 44. MÊME POUR ALLER AU BUREAU?',
      ciel: { bandes: ['#ff9f6b', '#ffc48f', '#ffe3bf'], bat: ['#8a7f9c', '#7a6f8c', '#998eab', '#847996'], fen: '#fff2c4', toit: '#ffffff', etoiles: false, neige: '#ffffff' },
      pals: ['ti', 'ti2'],
      build() {
        sol(0, 33); sol(36, 72); sol(75, 118); sol(121, 146); sol(149, COLS - 1);
        plate(26, 6, 3);
        bloc(31, 7, 1, 2, 'D');
        plate(40, 6, 4);
        bloc(46, 8, 1, 1, 'D'); bloc(47, 7, 1, 2, 'D'); bloc(48, 6, 1, 3, 'D');
        plate(52, 4, 3); plate(57, 6, 3);
        plate(64, 6, 3);
        bloc(70, 7, 2, 2, 'X');
        plate(78, 6, 3); plate(83, 4, 3);
        bloc(88, 8, 1, 1, 'D'); bloc(89, 7, 1, 2, 'D');
        plate(93, 6, 4);
        fill(102, 102, 0, 8, 'A');                     // la porte du comité (toute la hauteur)
        plate(110, 6, 3);
        bloc(114, 7, 2, 2, 'X');
        plate(124, 6, 3); plate(129, 4, 3);
        bloc(135, 8, 2, 1, 'D');
        plate(139, 6, 3);
        plate(160, 6, 3); plate(166, 6, 3);
        plate(180, 6, 3); plate(190, 6, 3);
      },
      ennemis: [
        ['agent', 27, 9, 'rh'], ['agent', 41, 6, 'rh'], ['gp', 50], ['agent', 58, 9, 'rh'],
        ['agent', 66, 9, 'ti'], ['chaise', 77], ['agent', 81, 9, 'ti2'], ['gp', 89, 7], ['courriel', 94, 4], ['agent', 98, 9, 'ti'],
        ['chaise', 112], ['courriel', 118, 4], ['agent', 126, 9, 'ti'], ['gp', 135.5, 8], ['courriel', 141, 4], ['agent', 144, 9, 'ti2'],
        ['agent', 163, 9, 'ti'], ['chaise', 170],
      ],
      plaintes: [
        [24, 7], [26, 5], [27, 5], [28, 5], [34.5, 6], [35.5, 6], [40, 5], [41, 5], [42, 5], [43, 5],
        [47, 6], [48, 5], [52, 3], [53, 3], [54, 3], [57, 5], [58, 5], [59, 5],
        [64, 5], [65, 5], [66, 5], [70, 6], [71, 6], [73.5, 6], [78, 5], [79, 5], [80, 5], [83, 3], [84, 3], [85, 3],
        [89, 6], [93, 5], [94, 5], [95, 5], [96, 5],
        [110, 5], [111, 5], [112, 5], [114, 6], [115, 6], [119.5, 6], [124, 5], [125, 5], [126, 5], [129, 3], [130, 3], [131, 3],
        [135, 7], [136, 7], [139, 5], [140, 5], [141, 5], [147.5, 6],
        [160, 5], [161, 5], [162, 5], [166, 5], [167, 5], [168, 5], [172, 8], [173, 8],
      ],
      cafes: [[33, 8], [68, 8], [100, 8], [122, 8], [150, 8], [185, 5]],
      sections: [
        { x0: 20, x1: 62, mur: '#efe6d2', lambris: '#3c8d40', tapis: '#6a6f7a', tapis2: '#585d68' },
        { x0: 62, x1: 108, mur: '#d9dee4', lambris: '#8a99a8', tapis: '#4f5d6b', tapis2: '#43505c' },
        { x0: 108, x1: 148, mur: '#1d2433', lambris: '#18e0c8', neon: true, tapis: '#2b3245', tapis2: '#232a3b' },
        { x0: 148, x1: 176, mur: '#e4dccb', lambris: '#7a4e30', tapis: '#7b2d2d', tapis2: '#652424' },
        { x0: 176, x1: 196, mur: '#cfd8dc', lambris: '#455a64', tapis: '#37474f', tapis2: '#263238' },
      ],
      decor: [
        { t: 'lampadaire', x: T(1) + 4 },
        { t: 'tour', x: T(5) },
        { t: 'lampadaire', x: T(15) + 8 },
        { t: 'affiche', x: T(21), y: 20, w: 100, txt: 'BIENVENUE AU SIÈGE SOCIAL! (ASCENSEUR EN PANNE)', bg: '#3c8d40', fg: '#fff' },
        { t: 'accueil', x: T(22) + 8 },
        { t: 'affiche', x: T(33) + 4, y: 34, w: 80, txt: 'BALISE FERMANTE MANQUANTE', bg: '#ffd23f', fg: '#222' },
        { t: 'cones', x: T(33) + 4 }, { t: 'cones', x: T(36) + 4 },
        { t: 'affiche', x: T(39) + 8, y: 20, w: 96, txt: 'FORMATION OBLIGATOIRE : 47 MODULES', bg: '#ffffff', fg: '#3c8d40' },
        { t: 'plante', x: T(45) },
        { t: 'horloge', x: T(50) + 4, y: 24 },
        { t: 'affiche', x: T(55), y: 22, w: 72, txt: 'ÉQUIPE TI →', bg: '#1f3a6b', fg: '#fff' },
        { t: 'fontaine', x: T(60) },
        { t: 'cloison', x: T(63) },
        { t: 'tableau', x: T(67), y: 24 },
        { t: 'cloison', x: T(72) + 8 },
        { t: 'imprimante', x: T(76) + 4 },
        { t: 'affiche', x: T(75), y: 20, w: 120, txt: 'COPILOT : ACCÈS REFUSÉ (DEMANDE EN COURS DEPUIS 2023)', bg: '#ffffff', fg: '#8a1c1c' },
        { t: 'affiche', x: T(86) + 8, y: 20, w: 92, txt: 'TEMPS DE RÉPONSE MOYEN : 3 SPRINTS', bg: '#ffffff', fg: '#1f3a6b' },
        { t: 'cloison', x: T(90) },
        { t: 'affiche', x: T(95) + 8, y: 18, w: 104, txt: "COMITÉ D'APPROBATION DES CHANGEMENTS", bg: '#7d1820', fg: '#fff' },
        { t: 'serveurs', x: T(108) + 6 },
        { t: 'ecran', x: T(117), y: 40, txt: 'ERREUR' },
        { t: 'affiche', x: T(121), y: 20, w: 96, txt: 'LIGNE 1 : FIN DE FICHIER INATTENDUE', bg: '#18e0c8', fg: '#1d2433' },
        { t: 'ecran', x: T(127) + 8, y: 30, txt: 'XML?!' },
        { t: 'serveurs', x: T(132) },
        { t: 'affiche', x: T(137) + 8, y: 20, w: 96, txt: 'SURVEILLANCE DES SYSTÈMES : 24/7', bg: '#ff4d8d', fg: '#fff' },
        { t: 'ecran', x: T(143), y: 40, txt: 'OK?' },
        { t: 'affiche', x: T(152) + 8, y: 20, w: 80, txt: 'BUREAU DU PDG : CRISPO', bg: '#5c3a22', fg: '#f2c94c' },
        { t: 'plante', x: T(158) },
        { t: 'affiche', x: T(163), y: 22, w: 100, txt: 'SALLE 4B : RÉUNION SUR LE XML (14E PARTIE)', bg: '#ffffff', fg: '#455a64' },
        { t: 'affiche', x: T(170) + 8, y: 30, w: 80, txt: 'SALLE 4B →', bg: '#455a64', fg: '#fff' },
        { t: 'tableau', x: T(177) + 8, y: 34 },
        { t: 'disco', x: T(185), y: 32 },
        { t: 'affiche', x: T(189) + 8, y: 30, w: 100, txt: 'ORDRE DU JOUR : 1. LE XML 2. LE XML 3. DANSE', bg: '#ffffff', fg: '#455a64' },
      ],
    },

    // Niveau 4 : le club de golf Le Bogey Doré. Trou 1, le trou 2 (le groupe lent qui putte derrière le filet),
    // les bunkers et les étangs, le casse-croûte (où passe le Marshal) et le 18e trou.
    4: {
      num: 4, cols: 196, arena: 176, outside: 0, cp: 151, cpNum: 45, music: 'golf', slow: [62, 108],
      gate: 102, garde: 155, golf: true,
      titre: 'NIVEAU 4', nomBoss: 'MARSHAL',
      cpLigne: 'NUMÉRO 45. MÊME POUR LE CASSE-CROÛTE?',
      ciel: { bandes: ['#5fb3ea', '#86c8f0', '#b7e0f5'], bat: ['#4f8f4a'], fen: '#ffffff', toit: '#ffffff', etoiles: false, neige: '#ffffff' },
      pals: ['golfeur', 'golfeur2', 'golfeuse'],
      build() {
        sol(0, 33); sol(36, 72); sol(75, 118); sol(121, 146); sol(149, COLS - 1);
        plate(26, 6, 3);
        bloc(31, 7, 1, 2, 'H');
        plate(40, 6, 4);
        bloc(46, 8, 1, 1, 'H'); bloc(47, 7, 1, 2, 'H'); bloc(48, 6, 1, 3, 'H');
        plate(52, 4, 3); plate(57, 6, 3);
        plate(64, 6, 3);
        bloc(70, 7, 2, 2, 'H');
        plate(78, 6, 3); plate(83, 4, 3);
        bloc(88, 8, 1, 1, 'H'); bloc(89, 7, 1, 2, 'H');
        fill(91, 96, 9, 9, 'Z');                       // bunker du trou 2
        plate(93, 6, 4);
        fill(102, 102, 0, 8, 'A');                     // le filet devant le vert (toute la hauteur)
        plate(110, 6, 3);
        fill(108, 113, 9, 9, 'Z');                     // bunker du trou 3
        bloc(114, 7, 2, 2, 'H');
        plate(124, 6, 3); plate(129, 4, 3);
        bloc(135, 8, 2, 1, 'H');
        fill(137, 143, 9, 9, 'Z');                     // bunker du trou 7 (le plus long au monde)
        plate(139, 6, 3);
        plate(160, 6, 3); plate(166, 6, 3);
        plate(180, 6, 3); plate(190, 6, 3);
      },
      ennemis: [
        ['agent', 27, 9, 'golfeur'], ['bernache', 41, 6], ['frappeur', 51], ['agent', 58, 6, 'golfeuse'],
        ['agent', 66, 9, 'golfeur'], ['voiturette', 77], ['agent', 81, 9, 'golfeur2'], ['frappeur', 89, 7], ['bernache', 94], ['agent', 98, 9, 'golfeuse'],
        ['voiturette', 110], ['agent', 126, 9, 'golfeur2'], ['bernache', 131], ['frappeur', 135.5, 8], ['bernache', 141], ['agent', 144, 9, 'golfeur'],
        ['agent', 163, 9, 'golfeur'], ['voiturette', 170],
      ],
      plaintes: [
        [24, 7], [26, 5], [27, 5], [28, 5], [34.5, 6], [35.5, 6], [40, 5], [41, 5], [42, 5], [43, 5],
        [47, 6], [48, 5], [52, 3], [53, 3], [54, 3], [57, 5], [58, 5], [59, 5],
        [64, 5], [65, 5], [66, 5], [70, 6], [71, 6], [73.5, 6], [78, 5], [79, 5], [80, 5], [83, 3], [84, 3], [85, 3],
        [89, 6], [93, 5], [94, 5], [95, 5], [96, 5],
        [110, 5], [111, 5], [112, 5], [114, 6], [115, 6], [119.5, 6], [124, 5], [125, 5], [126, 5], [129, 3], [130, 3], [131, 3],
        [135, 7], [136, 7], [139, 5], [140, 5], [141, 5], [147.5, 6],
        [160, 5], [161, 5], [162, 5], [166, 5], [167, 5], [168, 5], [172, 8], [173, 8],
      ],
      cafes: [[33, 8], [68, 8], [100, 8], [122, 8], [150, 8], [185, 5]],
      sections: [
        { x0: 20, x1: 62, herbe: true, tapis: '#58b24f', tapis2: '#7fd06a', terre: '#7a5232' },
        { x0: 62, x1: 108, herbe: true, tapis: '#4fa647', tapis2: '#76c862', terre: '#74502f' },
        { x0: 108, x1: 148, herbe: true, tapis: '#5ab851', tapis2: '#86d672', terre: '#7a5232' },
        { x0: 148, x1: 176, herbe: true, tapis: '#4fa647', tapis2: '#76c862', terre: '#74502f' },
        { x0: 176, x1: 196, herbe: true, tapis: '#6fd16a', tapis2: '#9be38a', terre: '#7a5232' },
      ],
      decor: [
        { t: 'clubhouse', x: T(2) },
        { t: 'drapeau', x: T(22) + 4, n: 1 },
        { t: 'affiche', x: T(21) + 12, y: 22, w: 112, txt: 'TROU 1 : PAR 4. RYTHME DE JEU : 4 H 30 (HA HA)', bg: '#1f5d3a', fg: '#fff' },
        { t: 'arbre', x: T(29) },
        { t: 'affiche', x: T(33) + 4, y: 46, w: 76, txt: 'ÉTANG : 2 847 BALLES PERDUES', bg: '#ffd23f', fg: '#222' },
        { t: 'affiche', x: T(39) + 8, y: 20, w: 96, txt: 'NE PAS NOURRIR LES BERNACHES', bg: '#ffffff', fg: '#1f5d3a' },
        { t: 'laveballes', x: T(44) },
        { t: 'arbre', x: T(50) },
        { t: 'affiche', x: T(55), y: 22, w: 72, txt: 'TROU 2 →', bg: '#1f5d3a', fg: '#fff' },
        { t: 'arbre', x: T(60) + 4 },
        { t: 'affiche', x: T(63) + 8, y: 20, w: 100, txt: 'GROUPE EN AVANT : 11 COUPS, 2 HEURES', bg: '#ffffff', fg: '#8a1c1c' },
        { t: 'voiturette', x: T(67) },
        { t: 'arbre', x: T(73) },
        { t: 'affiche', x: T(76), y: 18, w: 112, txt: 'LAISSEZ PASSER LES GROUPES PLUS RAPIDES (SAUF SIMON)', bg: '#ffffff', fg: '#1f5d3a' },
        { t: 'arbre', x: T(86) },
        { t: 'affiche', x: T(89) + 8, y: 24, w: 84, txt: 'BUNKER : RATEAU EN RETARD', bg: '#ffd23f', fg: '#222' },
        { t: 'affiche', x: T(95) + 8, y: 14, w: 100, txt: 'SILENCE SVP : ON LIT LE VERT', bg: '#7d1820', fg: '#fff' },
        { t: 'drapeau', x: T(106), n: 2 },
        { t: 'arbre', x: T(111) },
        { t: 'affiche', x: T(117), y: 20, w: 96, txt: 'ATTENTION AUX BALLES. ON CRIE « FORE! » (DES FOIS)', bg: '#ffffff', fg: '#8a1c1c' },
        { t: 'arbre', x: T(124) },
        { t: 'drapeau', x: T(127) + 8, n: 7 },
        { t: 'affiche', x: T(131) + 8, y: 20, w: 92, txt: 'VOITURETTES SEULEMENT SUR LE SENTIER', bg: '#1f5d3a', fg: '#fff' },
        { t: 'arbre', x: T(144) },
        { t: 'cassecroute', x: T(157) },
        { t: 'affiche', x: T(159) + 8, y: 20, w: 100, txt: 'MARSHAL EN SERVICE (EN THÉORIE)', bg: '#d8f03c', fg: '#1f3a1f' },
        { t: 'arbre', x: T(167) },
        { t: 'affiche', x: T(170) + 8, y: 30, w: 80, txt: '18E TROU →', bg: '#1f5d3a', fg: '#fff' },
        { t: 'arbre', x: T(177) + 8 },
        { t: 'drapeau', x: T(187), n: 18 },
        { t: 'affiche', x: T(189) + 8, y: 24, w: 100, txt: 'GAÉTAN, MARSHAL DEPUIS 1987. IL A TOUJOURS RAISON.', bg: '#d8f03c', fg: '#1f3a1f' },
      ],
    },
  };

  // tuiles du sol de chaque section (tapis, ou plancher de métal)
  for (const n in LEVELS) for (const s of LEVELS[n].sections) {
    if (s.herbe) {
      // gazon du terrain de golf, terre en dessous
      s.haut = makeTile((g) => {
        rect(g, 0, 0, 16, 16, s.terre); rect(g, 0, 0, 16, 6, s.tapis); rect(g, 0, 0, 16, 1, s.tapis2);
        for (let i = 0; i < 6; i++) rect(g, (i * 5 + 1) % 16, 1 + (i % 3), 1, 2, s.tapis2);
        rect(g, 0, 6, 16, 1, '#00000033');
        rect(g, 4, 10, 1, 1, '#5a3c22'); rect(g, 11, 13, 1, 1, '#5a3c22');
      });
      s.bas = makeTile((g) => { rect(g, 0, 0, 16, 16, s.terre); rect(g, 5, 6, 1, 1, '#5a3c22'); rect(g, 12, 12, 1, 1, '#5a3c22'); });
      continue;
    }
    s.haut = makeTile((g) => {
      rect(g, 0, 0, 16, 16, s.tapis); rect(g, 0, 0, 16, 2, s.marbre ? '#c9a227' : '#2a2a30'); rect(g, 0, 2, 16, 1, s.tapis2);
      if (s.metal) for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) rect(g, i * 4 + (j % 2) * 2 + 1, 5 + j * 4, 2, 1, '#6c737c');
      else for (let i = 0; i < 6; i++) rect(g, (i * 7 + 3) % 16, 5 + ((i * 5) % 10), 1, 1, s.tapis2);
    });
    s.bas = makeTile((g) => { rect(g, 0, 0, 16, 16, s.tapis2); rect(g, 5, 6, 1, 1, s.tapis); rect(g, 12, 12, 1, 1, s.tapis); });
  }

  let LV = LEVELS[1], SECTIONS = LV.sections, DECOR = LV.decor;
  function loadLevel(n) {
    LV = LEVELS[n];
    COLS = LV.cols; ARENA_C0 = LV.arena;
    MAP = Array.from({ length: ROWS }, () => Array(COLS).fill('.'));
    LV.build();
    SECTIONS = LV.sections; DECOR = LV.decor;
  }
  loadLevel(1);
  const sectionAt = (tx) => SECTIONS.find((s) => tx >= s.x0 && tx < s.x1) || null;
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
  const LIGNES_OUVRIER = ['ÇA SENT LE RANCE? NON, ÇA SENT LE PROFIT!', 'MA PAUSE EST DANS 4 MINUTES.', "C'EST PAS MOI, C'EST LA MACHINE.", 'ON RECYCLE LES VIEILLES!', 'METS TON FILET!'];
  const LIGNES_CARISTE = ['BIP! BIP! BIP!', 'ATTENTION, JE RECULE!', "J'AI PAS MA CARTE DE CARISTE!", 'TASSE-TOÉ!'];
  const LIGNES_ROBOT = ['BONJOUR! JE SUIS PINOTTO 3000!', "JE N'AI PAS COMPRIS. REFORMULEZ.", 'AVEZ-VOUS CONSULTÉ NOTRE FAQ?', 'VOULEZ-VOUS UN HUMAIN? NON.', 'ÉVALUEZ CETTE CONVERSATION!'];
  const LIGNES_SONDEUSE = ['AVEZ-VOUS UNE MINUTE POUR UN SONDAGE?', 'DE 1 À 10, ÊTES-VOUS SATISFAIT?', 'SEULEMENT 47 QUESTIONS!', 'COCHEZ « TRÈS SATISFAIT ».'];
  const LIGNES_DRONE = ['LIVRAISON EXPRESS!', 'VOTRE COLIS EST EN ROUTE!', 'BZZZZZ...'];
  const LIGNES_CADRE = ['AVEZ-VOUS UN RENDEZ-VOUS?', 'LA DIRECTION EST EN RÉUNION.', 'ON VA METTRE ÇA À L\'ORDRE DU JOUR.', 'SYNERGIE!'];
  const LIGNES_PRES_AIE = ['AÏE! MON BEAU MASQUE... EUH, MON BEAU VISAGE!', 'MOTION REJETÉE!', "C'EST NOTÉ AU PROCÈS-VERBAL!", 'OUCH!'];
  const LIGNES_CRISPO_LANCE = ['MANGE DES PINOTTES!', 'GOÛTE-MOI ÇA, LOSER!', 'Y EN A EN MASSE!'];
  const LIGNES_CRISPO_AIE = ['AYOYE! PAS LA BARBE!', 'HEILLE! MON HABIT DU DIMANCHE!', 'T\'ES CHANCEUX, LOSER!', 'OUCH! OK, C\'EST PAS DRÔLE!', 'OUILLE!'];
  // niveau 3
  const LIGNES_TI = ['LE XML MARCHE PAS. ON REDÉMARRE LE SERVEUR?', "C'EST QUOI, ÇA, COPILOT?", "L'IA? C'EST JUSTE UNE MODE.", "J'AI IMPRIMÉ LE XML POUR MIEUX LE LIRE.", 'ÇA MARCHAIT SUR MON POSTE.', "J'AI PAS LES ACCÈS.", 'UNE BALISE FERMANTE? ÇA SERT À QUOI?', 'ON VA FAIRE UNE RÉUNION LÀ-DESSUS.'];
  const LIGNES_RH = ['TON ORDI ARRIVE DANS 6 SEMAINES.', 'AS-TU FAIT TA FORMATION OBLIGATOIRE?', "SIGNE LE CODE D'ÉTHIQUE!", 'TON ACCÈS VA ÊTRE PRÊT LUNDI... PROCHAIN.', 'BIENVENUE DANS LA FAMILLE!'];
  const LIGNES_GP = ['AS-TU OUVERT UN BILLET?', "C'EST PAS DANS LE PROCESSUS.", 'ON EN REPARLE AU PROCHAIN SPRINT.', 'REMPLIS LE GABARIT V12.', 'ÇA PREND 3 APPROBATIONS.'];
  const LIGNES_CHAISE = ["ATTENTION, J'AI PAS DE FREINS!", 'WIIIIII!', 'JE M\'EN VAS AU CAFÉ!', 'TASSE-TOÉ, LE NOUVEAU!'];
  const LIGNES_COURRIEL = ['RÉPONDRE À TOUS!', 'RE: RE: TR: LE XML', '4 812 MESSAGES NON LUS!', 'PING!'];
  const LIGNES_KO3 = ['BILLET FERMÉ!', 'JE ME DÉCONNECTE!', 'REDÉMARRAGE...', 'ERREUR 500!', 'JE PRENDS MON DÎNER!', 'HORS LIGNE!'];
  const LIGNES_ATTENTE3 = ['ENVOIE, DÉPÊCHEZ-VOUS!', 'ÇA PREND-TU 3 RÉUNIONS POUR ÇA?', 'COPILOT LE FERAIT EN 2 SECONDES!', "J'AI PAS TOUTE LA JOURNÉE!"];
  const LIGNES_CRI = ['ENVOIE, DÉPÊCHEZ-VOUS!', 'PLUS VITE QUE ÇA!', 'ENVOIE! ENVOIE!', 'ON AVANCE-TU, LÀ?'];
  const LIGNES_MIL_LANCE = ['REGARDE MES MOVES!', 'LE XML EST VALIDE!', 'COPILOT? CONNAIS PAS!', "J'AI RAISON PIS JE DANSE!"];
  // niveau 4
  const LIGNES_GOLFEUR = ['ON A LE TEMPS, ON EST EN VACANCES!', 'ATTENDS, JE PRENDS UN 7E ÉLAN DE PRATIQUE.', "C'EST MON 14E COUP. PAR 4.", 'AS-TU VU MA BALLE? ELLE EST BLANCHE.', 'ON JOUE-TU EN 8?', "J'AI UN NOUVEAU BÂTON À 900 $!", 'CHUT! JE ME CONCENTRE.', 'LE MARSHAL? Y EST AU CASSE-CROÛTE.'];
  const LIGNES_FRAPPEUR = ['FORE!!!', 'OUPS! FORE!', 'ELLE EST PARTIE À DROITE!', "C'EST LE VENT!"];
  const LIGNES_VOITURETTE = ['BIP BIP! VOITURETTE!', 'JE ME SUIS PERDU AU TROU 3!', 'LE SENTIER? QUEL SENTIER?', 'TASSE-TOÉ, PIÉTON!'];
  const LIGNES_BERNACHE = ['HONK!', 'HONK HONK!', 'SSSSSS!', 'HONK?!'];
  const LIGNES_KO4 = ['BALLE PERDUE!', 'JE VAIS AU 19E TROU!', 'BOGEY!', 'PÉNALITÉ!', 'HORS LIMITES!', 'JE RENTRE AU CHALET!'];
  const LIGNES_ATTENTE4 = ['ENVOYEZ, LÀ!', 'ÇA FAIT 20 MINUTES QUE VOUS LISEZ LE VERT!', "C'EST JUSTE UN PUTT DE 2 PIEDS!", "J'AI PAS TOUTE LA JOURNÉE! ... BON, OUI, MAIS QUAND MÊME!"];
  const LIGNES_CRI4 = ['ENVOYEZ, LÀ!', 'DONNEZ-VOUS LE PUTT!', 'ON AVANCE-TU?', 'PLUS VITE QUE ÇA!'];
  const LIGNES_MARSHAL_AIE = ['HEILLE! JE SUIS EN SERVICE!', 'OUCH! ÇA VA DANS LE RAPPORT!', "C'EST UNE INFRACTION, ÇA!", 'AYOYE, MA CASQUETTE!', 'PAS DANS LE POLO FLUO!'];
  const LIGNES_MARSHAL_NARGUE = ["T'ES LENT, LE BOUGON!", 'LAISSE PASSER LE GROUPE!', 'HA HA! RETRAITÉ!', 'RÈGLEMENT 47 : LE MARSHAL A RAISON!'];
  const LIGNES_MIL_AIE = ["C'EST UNE FONCTIONNALITÉ, PAS UN BOGUE!", "OUCH! MAIS J'AI RAISON!", 'ON VA EN PARLER AU COMITÉ!', 'TU COMPRENDS PAS LE XML!', 'AYOYE, MES MOVES!'];

  // ------------------------------------------------------------------ état
  const G = {
    state: 'titre', t: 0, clock: 0, flags: {}, paused: false,
    camX: 0, shake: 0, banner: null,
    player: null, enemies: [], shots: [], hostile: [], pickups: [], parts: [], popups: [],
    boss: null, arenaLocked: false, checkpointX: 52, cp: null,
    lives: 3, stats: null, sacRance: null, cheque: null, showCheque: false, enemyTalkCd: 0,
    level: 1, totals: null, npc: null, revealed: false, flyMask: null, cles: null, showCert: false, newSign: false,
    gate: null, gardeDone: false, furie: false, showBadge: false, showMemo: false, badgeFly: null, phone: null, yellCd: 0,
    showAvis: false, golfBall: null, sableDit: false, fin: null,
    debug: { invincible: false },
  };
  function setState(s) { G.state = s; G.t = 0; G.flags = {}; }
  function at(time, fn) { if (G.t >= time && !G.flags[time]) { G.flags[time] = true; fn(); } }

  function makePlayer(x) {
    return { x, y: GROUND_Y - 22, w: 10, h: 22, vx: 0, vy: 0, onGround: true, face: 1, coyote: 0, jumpBuf: 0, inv: 0, knock: 0,
      hp: 3, throwCd: 0, throwAnim: 0, anim: 0, bubble: null, frozen: 0, idleT: 0, look: 'normal', steam: 0, holdBag: false, bounce: false };
  }
  function makeEnemy([type, tx, row, pal]) {
    const e = { type, x: tx * TS + 2, y: 0, w: 12, h: 22, vx: 0, vy: 0, dir: -1, face: -1, anim: Math.random(), active: false,
      dead: false, talkCd: rand(0.5, 3), cd: 1.2, throwT: 0, bubble: null, onGround: false, hop: rand(0.3, 1.2) };
    if (type === 'tel' || type === 'drone' || type === 'courriel') { e.w = 14; e.h = type === 'tel' ? 10 : 9; e.x0 = e.x; e.y0 = row * TS; e.y = e.y0; }
    else {
      if (type === 'robot' || type === 'bernache') { e.w = 12; e.h = 13; }
      if (type === 'voiturette') { e.w = 22; e.h = 20; }
      e.y = (row || 9) * TS - e.h;
    }
    e.pal = pal || (type === 'chef' ? 'chef' : type === 'cariste' ? 'cariste' : type === 'sondeuse' ? 'sondeuse' : type === 'gp' ? 'gp' : pick(LV.pals));
    if (type === 'bernache') e.hop = rand(0.3, 1.0);
    e.speed = LV.slow && tx >= LV.slow[0] && tx < LV.slow[1] ? 16 : 28;
    return e;
  }
  function makeBoss() {
    if (G.level === 4) {
      return { kind: 'marshal', x: T(COLS - 6), y: GROUND_Y - 30, w: 16, h: 30, vx: 0, vy: 0, hp: 16, max: 16,
        state: 'attente', t: 0, dur: 2, face: -1, inv: 0, anim: 0, onGround: true, bubble: null, talkCd: 0, battu: false, flags: {}, laugh: 0, cart: false, last: '' };
    }
    if (G.level === 3) {
      const t = G.revealed;   // ici, « revealed » veut dire : Milhouse s'est déjà relevé une fois
      return { kind: 'milhouse', x: T(COLS - 6), y: GROUND_Y - 30, w: 16, h: 30, vx: 0, vy: 0, hp: t ? 6 : 10, max: t ? 6 : 10,
        state: 'attente', t: 0, dur: 2, face: -1, inv: 0, anim: 0, onGround: true, bubble: null, talkCd: 0, battu: false, flags: {}, tetu: t };
    }
    if (G.level === 2) {
      const c = G.revealed;
      return { kind: c ? 'crispo' : 'president', x: T(COLS - 6), y: GROUND_Y - 30, w: 16, h: 30, vx: 0, vy: 0, hp: c ? 12 : 8, max: c ? 12 : 8,
        state: 'attente', t: 0, dur: 2, face: -1, inv: 0, anim: 0, onGround: true, bubble: null, talkCd: 0, battu: false, flags: {}, laugh: 0 };
    }
    return { kind: 'rejean', x: T(COLS - 6), y: GROUND_Y - 30, w: 20, h: 30, vx: 0, vy: 0, hp: 14, max: 14, state: 'attente', t: 0, dur: 2, face: -1,
      inv: 0, anim: 0, onGround: true, bubble: null, talkCd: 0, battu: false, flags: {} };
  }
  // Prépare un niveau : carte, ennemis, objets, patron, point de sauvegarde. Les vies repartent à 3.
  function setupLevel(n) {
    G.level = n;
    loadLevel(n);
    G.player = makePlayer(-24);
    G.enemies = LV.ennemis.map(makeEnemy);
    G.pickups = LV.plaintes.map(([tx, ty]) => ({ kind: 'plainte', x: tx * TS + 4, y: ty * TS + 3, w: 8, h: 8, ph: Math.random() * 6 }))
      .concat(LV.cafes.map(([tx, ty]) => ({ kind: 'cafe', x: tx * TS + 4, y: ty * TS + 4, w: 8, h: 8, ph: 0 })));
    G.revealed = false;
    G.boss = makeBoss();
    G.shots = []; G.hostile = []; G.parts = []; G.popups = [];
    G.arenaLocked = false; G.checkpointX = 52; G.cp = { x: T(LV.cp), on: false };
    G.lives = 3; G.camX = 0; G.shake = 0; G.banner = null; G.sacRance = null; G.cheque = null; G.showCheque = false; G.paused = false;
    G.npc = null; G.flyMask = null; G.cles = null; G.showCert = false; G.newSign = false;
    G.gate = LV.gate ? { col: LV.gate, pct: 0, open: false, yelled: false, cd: 0 } : null;
    G.gardeDone = false; G.furie = false; G.showBadge = false; G.showMemo = false; G.badgeFly = null; G.phone = null; G.yellCd = 4;
    G.showAvis = false; G.golfBall = null; G.sableDit = false; G.fin = null;
    G.stats = { plaintes: 0, total: LV.plaintes.length, ko: 0, peanuts: 0, temps: 0, morts: 0 };
  }
  function newGame() {
    G.totals = { plaintes: 0, total: 0, ko: 0, peanuts: 0, temps: 0, morts: 0 };
    setupLevel(1);
  }
  function addTotals() {
    if (!G.totals) G.totals = { plaintes: 0, total: 0, ko: 0, peanuts: 0, temps: 0, morts: 0 };
    for (const k in G.totals) G.totals[k] += G.stats[k];
  }

  // ------------------------------------------------------------------ physique
  function tileAt(tx, ty) {
    if (tx < 0 || tx >= COLS) return '#';
    if (G.arenaLocked && tx === ARENA_C0 - 1 && ty < ROWS) return '#';
    if (ty < 0 || ty >= ROWS) return '.';
    return MAP[ty][tx];
  }
  const isSolid = (ch) => ch === '#' || ch === 'X' || ch === 'C' || ch === '>' || ch === '<' || ch === 'D' || ch === 'A' || ch === 'H' || ch === 'Z';
  // Convoyeur sous les pieds : vitesse d'entraînement (px/s)
  function beltUnder(e) {
    if (!e.onGround) return 0;
    const ch = tileAt(Math.floor((e.x + e.w / 2) / TS), Math.floor((e.y + e.h + 1) / TS));
    return ch === '>' ? 38 : ch === '<' ? -38 : 0;
  }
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
    const belt = beltUnder(p);
    p.vx += belt;
    moveBody(p, dt);
    if (!p.hitWall) p.vx -= belt;
    if (p.onGround) p.bounce = false;
    // dans le bunker, on avance comme dans de la mélasse
    if (p.onGround && tileAt(Math.floor((p.x + p.w / 2) / TS), Math.floor((p.y + p.h + 1) / TS)) === 'Z') {
      p.vx = clamp(p.vx, -46, 46);
      if (ctl && !G.sableDit && G.state === 'jeu') { G.sableDit = true; say(p, "DU SABLE?! J'AVANCE PUS!", 1.8, true); }
    }
    p.throwCd -= dt; p.throwAnim -= dt; p.inv -= dt; p.knock -= dt;
    if (ctl && pressed.throw && p.throwCd <= 0) throwPeanut(p);
    p.anim += Math.abs(p.vx) > 5 ? dt : 0;
    if (p.steam > 0) { p.steam -= dt; if (Math.floor(G.clock * 12) % 2 === 0) steamFrom(p); }
    if (ctl && G.state === 'jeu') {
      p.idleT = Math.abs(p.vx) < 1 && p.onGround ? p.idleT + dt : 0;
      if (p.idleT > 6) { p.idleT = -4; say(p, pick(G.level === 4 ? LIGNES_ATTENTE4 : G.level === 3 ? LIGNES_ATTENTE3 : LIGNES_ATTENTE), 2.2, G.level >= 3); }
    }
  }
  function throwPeanut(p) {
    G.shots.push({ x: p.face > 0 ? p.x + p.w : p.x - 8, y: p.y + 7, w: 8, h: 4, vx: p.face * 230 + p.vx * 0.3, vy: -70, t: 1.1 });
    p.throwCd = G.furie ? 0.14 : 0.28; p.throwAnim = 0.15;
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
    if (fell && LV.golf) { popup(p.x, GROUND_Y + 6, 'PLOUF!', '#bfe6ff'); Audio.sfx('plouf'); }
    else if (fell) popup(p.x, ROWS * TS - 30, 'AAAAAH!', '#ff6b6b');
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
    Audio.play(LV.music);
  }

  // ------------------------------------------------------------------ ennemis
  function updateEnemy(e, dt) {
    const p = G.player;
    if (!e.active) { if (Math.abs(e.x - p.x) < W * 0.8) e.active = true; else return; }
    if (Math.abs(e.x - p.x) > W * 1.5) return;
    e.anim += dt;
    const dx = (p.x + p.w / 2) - (e.x + e.w / 2), dy = (p.y + p.h / 2) - (e.y + e.h / 2);
    if (e.type === 'agent' || e.type === 'cariste' || e.type === 'chaise' || e.type === 'voiturette') {
      e.vy = Math.min(e.vy + GRAV * dt, MAXFALL);
      let sp = e.speed;
      if (e.type === 'cariste' || e.type === 'chaise' || e.type === 'voiturette') {
        // le cariste (ou le collègue en chaise à roulettes, ou la voiturette) fonce quand Simon est proche
        e.charge = Math.abs(dx) < 120 && Math.abs(dy) < 40;
        if (e.charge && e.onGround && Math.sign(dx) !== e.dir && Math.abs(dx) > 20) e.dir = Math.sign(dx) || e.dir;
        sp = e.charge ? (e.type === 'chaise' ? 74 : e.type === 'voiturette' ? 80 : 66) : 24;
        if (e.type === 'voiturette' && e.charge && !e.bipped) { e.bipped = true; Audio.sfx('bipbip'); }
        if (!e.charge) e.bipped = false;
      }
      e.vx = e.dir * sp;
      moveBody(e, dt);
      if (e.hitWall) e.dir *= -1;
      else if (e.onGround) {
        const fx = e.dir > 0 ? e.x + e.w + 1 : e.x - 1;
        const ch = tileAt(Math.floor(fx / TS), Math.floor((e.y + e.h + 2) / TS));
        if (!(isSolid(ch) || ch === '-')) e.dir *= -1;
      }
      e.face = e.dir;
    } else if (e.type === 'frappeur') {
      // le golfeur qui frappe des balles... vers Simon, évidemment
      e.vy = Math.min(e.vy + GRAV * dt, MAXFALL); e.vx = 0;
      moveBody(e, dt);
      e.face = dx < 0 ? -1 : 1;
      e.cd -= dt; e.throwT -= dt;
      if (e.cd <= 0 && Math.abs(dx) < 170 && Math.abs(dy) < 90) {
        G.hostile.push({ kind: 'balle', x: e.x + 4, y: e.y + 16, w: 4, h: 4, vx: e.face * clamp(Math.abs(dx) * 0.9, 60, 140), vy: -170, g: 300, t: 3 });
        e.cd = 2.6; e.throwT = 0.35;
        Audio.sfx('fore');
        if (!e.bubble && Math.random() < 0.6) say(e, pick(LIGNES_FRAPPEUR), 1.2);
      }
    } else if (e.type === 'bernache') {
      // la bernache fonce sur Simon par petits bonds en sifflant
      e.vy = Math.min(e.vy + GRAV * dt, MAXFALL);
      if (e.onGround) {
        e.vx = 0; e.hop -= dt;
        e.face = dx < 0 ? -1 : 1;
        if (e.hop <= 0 && Math.abs(dx) < 140) { e.vy = -190; e.vx = e.face * 60; e.onGround = false; e.hop = rand(0.7, 1.3); if (Math.random() < 0.35) Audio.sfx('honk'); }
      }
      moveBody(e, dt);
    } else if (e.type === 'chef' || e.type === 'sondeuse' || e.type === 'gp') {
      e.vy = Math.min(e.vy + GRAV * dt, MAXFALL); e.vx = 0;
      moveBody(e, dt);
      e.face = dx < 0 ? -1 : 1;
      e.cd -= dt; e.throwT -= dt;
      if ((e.type === 'chef' || e.type === 'gp') && e.cd <= 0 && Math.abs(dx) < 170 && Math.abs(dy) < 90) {
        const gp = e.type === 'gp';
        G.hostile.push({ kind: gp ? 'billet' : 'papier', x: e.x + 3, y: e.y + 6, w: gp ? 7 : 6, h: gp ? 6 : 7, vx: e.face * 95, vy: -120, g: 260, t: 3 });
        e.cd = gp ? 2.8 : 2.4; e.throwT = 0.3;
        Audio.sfx('papier');
      } else if (e.type === 'sondeuse' && e.cd <= 0 && Math.abs(dx) < 160 && Math.abs(dy) < 40) {
        // un sondage qui file tout droit, à hauteur de poitrine : on saute par-dessus
        G.hostile.push({ kind: 'sondage', x: e.x + 3, y: e.y + 9, w: 7, h: 5, vx: e.face * 72, vy: 0, g: 0, t: 3.2 });
        e.cd = 2.8; e.throwT = 0.3;
        Audio.sfx('papier');
      }
    } else if (e.type === 'robot') {
      // l'agent virtuel saute vers Simon par petits bonds
      e.vy = Math.min(e.vy + GRAV * dt, MAXFALL);
      if (e.onGround) {
        e.vx = 0; e.hop -= dt;
        e.face = dx < 0 ? -1 : 1;
        if (e.hop <= 0 && Math.abs(dx) < 150) { e.vy = -230; e.vx = e.face * 48; e.onGround = false; e.hop = rand(0.9, 1.5); }
      }
      moveBody(e, dt);
    } else if (e.type === 'tel' || e.type === 'drone' || e.type === 'courriel') {
      e.x = e.x0 + Math.sin(e.anim * 1.2) * (e.type === 'tel' ? 28 : 34);
      e.y = e.y0 + Math.sin(e.anim * 3) * 6;
      e.face = Math.cos(e.anim * 1.2) >= 0 ? 1 : -1;
      if (e.type === 'drone' || e.type === 'courriel') {
        e.cd -= dt;
        if (e.cd <= 0 && Math.abs(dx) < 14 && dy > 0) {
          const env = e.type === 'courriel';
          G.hostile.push({ kind: env ? 'enveloppe' : 'pourrie', x: e.x + 3, y: e.y + 10, w: env ? 7 : 8, h: env ? 5 : 4, vx: 0, vy: 20, g: 300, t: 3 });
          e.cd = 1.9;
          Audio.sfx('lance');
        }
      }
    }
    e.talkCd -= dt;
    if (e.talkCd <= 0 && G.enemyTalkCd <= 0 && Math.abs(dx) < 120 && !e.bubble) {
      const lines = e.type === 'frappeur' ? LIGNES_FRAPPEUR : e.type === 'voiturette' ? LIGNES_VOITURETTE : e.type === 'bernache' ? LIGNES_BERNACHE
        : LV.golf ? LIGNES_GOLFEUR
        : e.type === 'gp' ? LIGNES_GP : e.type === 'chaise' ? LIGNES_CHAISE : e.type === 'courriel' ? LIGNES_COURRIEL
        : e.pal === 'rh' ? LIGNES_RH : e.pal === 'ti' || e.pal === 'ti2' ? LIGNES_TI
        : e.type === 'chef' ? LIGNES_CHEF : e.type === 'tel' ? LIGNES_TEL : e.type === 'drone' ? LIGNES_DRONE
        : e.type === 'robot' ? LIGNES_ROBOT : e.type === 'sondeuse' ? LIGNES_SONDEUSE : e.type === 'cariste' ? LIGNES_CARISTE
          : e.pal === 'ouvrier' ? LIGNES_OUVRIER : e.pal === 'cadre' ? LIGNES_CADRE : LIGNES_AGENT;
      say(e, pick(lines), 2.2);
      e.talkCd = rand(5, 9); G.enemyTalkCd = 1.6;
    }
  }
  function killEnemy(e, how) {
    e.dead = true;
    puff(e.x + e.w / 2, e.y + e.h / 2, 10);
    popup(e.x + e.w / 2, e.y - 4, pick(G.level === 4 ? LIGNES_KO4 : G.level === 3 ? LIGNES_KO3 : LIGNES_KO), how === 'stomp' ? '#ffd36b' : '#9fe3ff');
    G.stats.ko++;
    Audio.sfx('ecrase');
  }

  // ------------------------------------------------------------------ boss
  function setBoss(b, s) { b.state = s; b.t = 0; b.thrown = false; b.jumped = false; b.dur = rand(1.2, 2.2); b.flags = {}; }
  function startBoss() {
    G.arenaLocked = true;
    const p = G.player, b = G.boss;
    setBoss(b, 'intro');
    p.frozen = b.kind === 'president' ? 6.5 : b.kind === 'crispo' ? 2.8 : b.kind === 'milhouse' ? (b.tetu ? 2.6 : 8.6) : b.kind === 'marshal' ? 7.2 : 4.3;
    p.vx = 0;
    G.hostile = [];
    if (b.kind === 'milhouse' || b.kind === 'marshal') Audio.stop();
    else Audio.play(b.kind === 'crispo' ? 'final' : 'boss');
  }
  function updateBoss(b, dt) {
    if (b.state === 'attente') return;
    if (b.kind === 'rejean') { updateRejean(b, dt); return; }
    if (b.kind === 'milhouse') { updateMilhouse(b, dt); return; }
    if (b.kind === 'marshal') { updateMarshal(b, dt); return; }
    updateBoss2(b, dt);
  }
  // Le Marshal : il nargue, il frappe des balles, il fonce en voiturette et il part l'arrosage.
  function updateMarshal(b, dt) {
    const p = G.player;
    b.t += dt; b.inv -= dt; b.anim += dt; b.talkCd -= dt; b.laugh -= dt;
    const dx = (p.x + p.w / 2) - (b.x + b.w / 2);
    const angry = b.hp <= b.max / 2;
    const once = (k, time, fn) => { if (b.t > time && !b.flags[k]) { b.flags[k] = true; fn(); } };
    let free = false;
    b.cart = false;
    switch (b.state) {
      case 'intro':
        b.face = dx < 0 ? -1 : 1; b.vx = 0;
        once('a', 0.3, () => { b.laugh = 1.5; say(b, 'TIENS, LE BOUGON! BIENVENUE AU 18E. ICI, C\'EST MON TROU.', 2.6); });
        once('b', 3.1, () => { say(p, 'TASSE-TOÉ! JE VEUX JUSTE FINIR MA RONDE!', 2.0, true); p.steam = 1.5; });
        once('c', 5.3, () => { say(b, 'RÈGLEMENT 47 : LE MARSHAL A TOUJOURS RAISON!', 1.9); Audio.play('marshal'); });
        if (b.t > 7.2) setBoss(b, 'marche');
        break;
      case 'marche':
        if (Math.abs(dx) > 6) b.face = dx < 0 ? -1 : 1;
        b.vx = b.face * (angry ? 56 : 40);
        if (b.t > b.dur) {
          const r = Math.random();
          let next = r < 0.3 ? 'swing' : r < 0.55 ? 'voiturette' : r < 0.8 ? 'nargue' : 'arrosage';
          if (next === b.last && next === 'arrosage') next = 'swing';
          b.last = next;
          setBoss(b, next);
        }
        break;
      case 'swing':
        // il sort son bois 1 et frappe des balles en cloche
        b.vx = 0; b.face = dx < 0 ? -1 : 1;
        once('s', 0.05, () => { if (b.talkCd <= 0) { say(b, pick(['FORE!', 'REGARDE MON ÉLAN!', 'DROIT DANS LE TROU... DE TA PATIENCE!']), 1.3); b.talkCd = 2.5; } });
        once('n', 0.55, () => {
          const n = angry ? 4 : 3;
          for (let i = 0; i < n; i++) G.hostile.push({ kind: 'balle', x: b.x + b.w / 2 - 2, y: b.y + 14, w: 4, h: 4, vx: b.face * (60 + i * 45), vy: -(230 + i * 15), g: 520, t: 4 });
          Audio.sfx('fore');
        });
        if (b.t > 1.2) setBoss(b, 'marche');
        break;
      case 'voiturette':
        // il saute dans sa voiturette et traverse le vert à toute allure : on saute par-dessus
        b.cart = true;
        if (b.t < 0.8) {
          b.vx = 0; b.dir = b.x + b.w / 2 > T(ARENA_C0) + W / 2 ? -1 : 1; b.face = b.dir;
          once('s', 0, () => { say(b, pick(['BIP BIP! PATROUILLE!', 'PLACE AU MARSHAL!', 'JE FAIS MA TOURNÉE!']), 1.2); Audio.sfx('bipbip'); });
        } else {
          b.vx = b.dir * (angry ? 180 : 150); b.face = b.dir;
          if (Math.floor(b.t * 20) % 3 === 0) G.parts.push({ x: b.x + b.w / 2 - b.dir * 14, y: b.y + b.h - 2, vx: -b.dir * 30, vy: -20, t: 0.4, max: 0.4, col: '#7a5232', s: 2, g: 40 });
          free = true;
        }
        break;
      case 'nargue':
        // il rit de Simon : des « HA » filent vers lui, un au ras du sol (on saute), un en hauteur (on reste en bas)
        b.vx = 0; b.face = dx < 0 ? -1 : 1; b.laugh = 0.3;
        once('s', 0.05, () => { if (b.talkCd <= 0) { say(b, pick(LIGNES_MARSHAL_NARGUE), 1.4); b.talkCd = 2.5; } Audio.sfx('rire'); });
        once('h1', 0.45, () => G.hostile.push({ kind: 'ha', x: b.x + b.w / 2 - 6, y: GROUND_Y - 9, w: 12, h: 7, vx: b.face * 105, vy: 0, g: 0, t: 4 }));
        once('h2', 1.15, () => G.hostile.push({ kind: 'ha', x: b.x + b.w / 2 - 6, y: GROUND_Y - 38, w: 12, h: 7, vx: b.face * 105, vy: 0, g: 0, t: 4 }));
        if (angry) once('h3', 1.85, () => G.hostile.push({ kind: 'ha', x: b.x + b.w / 2 - 6, y: GROUND_Y - 9, w: 12, h: 7, vx: b.face * 120, vy: 0, g: 0, t: 4 }));
        if (b.t > (angry ? 2.3 : 1.7)) setBoss(b, 'marche');
        break;
      case 'arrosage':
        // il part l'arrosage automatique : des gouttes tombent partout sur le vert
        b.vx = 0; b.face = dx < 0 ? -1 : 1;
        once('s', 0.1, () => { say(b, 'ARROSAGE AUTOMATIQUE!', 1.4); b.laugh = 1.2; Audio.sfx('arrose'); });
        if (b.t > 0.6 && b.t < (angry ? 2.6 : 2.2) && Math.floor(b.t / 0.16) !== Math.floor((b.t - dt) / 0.16)) {
          const x = T(ARENA_C0) + rand(8, W - 12);
          G.hostile.push({ kind: 'goutte', x, y: 14, w: 3, h: 5, vx: 0, vy: 30, g: 280, t: 3 });
        }
        if (b.t > (angry ? 3.0 : 2.6)) setBoss(b, 'marche');
        break;
      case 'battu':
        b.vx = 0;
        break;
      case 'fuite':
        // il repart en voiturette, content de lui
        b.cart = true; b.vx = 170; b.face = 1;
        b.x += b.vx * dt;
        return;
      default: break;
    }
    b.vy = Math.min(b.vy + GRAV * dt, MAXFALL);
    moveBody(b, dt);
    const hit = bossFloor(b);
    if (free && (hit || b.t > 3)) { b.vx = 0; setBoss(b, 'marche'); }
  }
  // Milhouse : il est convaincu que son XML est correct, et il le prouve... en dansant.
  function updateMilhouse(b, dt) {
    const p = G.player;
    b.t += dt; b.inv -= dt; b.anim += dt; b.talkCd -= dt;
    const dx = (p.x + p.w / 2) - (b.x + b.w / 2);
    const angry = b.tetu || b.hp <= b.max / 2;
    const once = (k, time, fn) => { if (b.t > time && !b.flags[k]) { b.flags[k] = true; fn(); } };
    let free = false;
    b.dance = false;
    switch (b.state) {
      case 'intro':
        b.face = dx < 0 ? -1 : 1; b.vx = 0;
        if (!b.tetu) {
          once('a', 0.3, () => say(b, 'SALUT! MOI, C\'EST MILHOUSE. TON XML, IL EST PARFAIT.', 2.5));
          once('b', 3.0, () => { say(p, 'IL MANQUE UNE BALISE FERMANTE!', 2.0, true); p.steam = 1.5; });
          once('c', 5.2, () => say(b, "NON. J'AI RAISON. PIS JE VAS TE LE PROUVER...", 2.1));
          once('d', 7.4, () => { say(b, '... EN DANSANT!', 1.3); Audio.play('milhouse'); });
          if (b.t > 7.4) b.dance = true;
          if (b.t > 8.6) setBoss(b, 'marche');
        } else {
          once('a', 0.2, () => { say(b, "T'ES REVENU? J'AI ENCORE RAISON!", 2.0); Audio.play('milhouse'); });
          b.dance = true;
          if (b.t > 2.6) setBoss(b, 'marche');
        }
        break;
      case 'marche':
        // il avance en se dandinant
        b.dance = true;
        if (Math.abs(dx) > 6) b.face = dx < 0 ? -1 : 1;
        b.vx = b.face * (angry ? 52 : 38);
        if (b.t > b.dur) {
          const r = Math.random();
          setBoss(b, r < 0.28 ? 'moonwalk' : r < 0.53 ? 'notes' : r < 0.8 ? 'balises' : 'saute');
        }
        break;
      case 'moonwalk':
        // il glisse à reculons d'un bout à l'autre de la salle : on saute par-dessus
        b.dance = true;
        if (b.t < 0.7) {
          b.vx = 0; b.dir = b.x + b.w / 2 > T(ARENA_C0) + W / 2 ? -1 : 1; b.face = -b.dir;
          once('s', 0, () => { say(b, pick(['MOONWALK!', 'REGARDE BEN ÇA!', 'HI-HI!']), 1.2); Audio.sfx('danse'); });
        } else {
          b.vx = b.dir * (angry ? 175 : 150); b.face = -b.dir;
          if (Math.floor(b.t * 20) % 3 === 0) G.parts.push({ x: b.x + b.w / 2 - b.dir * 8, y: b.y + b.h - 2, vx: -b.dir * 30, vy: -20, t: 0.4, max: 0.4, col: '#ffffff', s: 2, g: 40 });
          free = true;
        }
        break;
      case 'notes':
        // la toupie : il tourne sur lui-même et des notes de musique volent en arc
        b.vx = 0; b.dance = true;
        b.face = Math.floor(b.t * 10) % 2 ? 1 : -1;
        once('s', 0.05, () => { if (b.talkCd <= 0) { say(b, pick(LIGNES_MIL_LANCE), 1.5); b.talkCd = 3; } });
        once('n', 0.5, () => {
          const f = dx < 0 ? -1 : 1, n = angry ? 4 : 3;
          for (let i = 0; i < n; i++) G.hostile.push({ kind: 'note', x: b.x + b.w / 2 - 3, y: b.y + 4, w: 6, h: 7, vx: f * (55 + i * 45), vy: -(220 + i * 18), g: 520, t: 4 });
          Audio.sfx('note');
        });
        if (b.t > 1.2) { b.face = dx < 0 ? -1 : 1; setBoss(b, 'marche'); }
        break;
      case 'balises':
        // il « corrige » le XML : des balises volent vers Simon, une au ras du sol (on saute), une en hauteur (on reste en bas)
        b.vx = 0; b.face = dx < 0 ? -1 : 1; b.dance = true;
        once('s', 0.05, () => { if (b.talkCd <= 0) { say(b, pick(['LE XML EST VALIDE!', 'TIENS, DES BALISES!', 'PAS BESOIN DE LA FERMER!']), 1.3); b.talkCd = 2.5; } });
        once('h1', 0.45, () => { G.hostile.push({ kind: 'balise', x: b.x + b.w / 2 - 8, y: GROUND_Y - 9, w: 17, h: 7, vx: b.face * 100, vy: 0, g: 0, t: 4 }); Audio.sfx('danse'); });
        once('h2', 1.15, () => { G.hostile.push({ kind: 'balise', x: b.x + b.w / 2 - 8, y: GROUND_Y - 38, w: 17, h: 7, vx: b.face * 100, vy: 0, g: 0, t: 4 }); Audio.sfx('danse'); });
        if (angry) once('h3', 1.85, () => { G.hostile.push({ kind: 'balise', x: b.x + b.w / 2 - 8, y: GROUND_Y - 9, w: 17, h: 7, vx: b.face * 115, vy: 0, g: 0, t: 4 }); Audio.sfx('danse'); });
        if (b.t > (angry ? 2.3 : 1.7)) setBoss(b, 'marche');
        break;
      case 'saute':
        // le grand écart sauté
        if (!b.jumped) { b.jumped = true; b.vy = -380; b.vx = clamp(dx / 0.85, -150, 150); b.onGround = false; once('s', 0, () => say(b, 'GRAND ÉCART!', 1.0)); }
        else if (b.onGround && b.t > 0.2) {
          G.shake = 0.35; Audio.sfx('atterrit');
          puff(b.x + 2, b.y + b.h, 5, '#ffffff'); puff(b.x + b.w - 2, b.y + b.h, 5, '#ffffff');
          b.vx = 0; setBoss(b, 'marche');
        }
        b.dance = !b.onGround;
        break;
      case 'releve':
        // le plus déterminé de l'équipe : il se relève une fois
        b.vx = 0; b.face = dx < 0 ? -1 : 1;
        once('a', 0.6, () => say(b, 'ATTENDS... ATTENDS...', 1.4));
        once('b', 2.2, () => { say(b, "J'AI ENCORE RAISON! JE LÂCHE JAMAIS!", 2.2); G.shake = 0.3; Audio.sfx('furie'); });
        once('c', 4.6, () => { say(p, 'VOYONS DONC! IL EST INCROYABLE!', 1.8, true); p.steam = 1.5; });
        if (b.t > 6.4) {
          b.hp = b.max = 6; b.tetu = true; G.revealed = true;
          Audio.play('milhouse'); setBoss(b, 'marche');
        }
        break;
      case 'battu':
        // il continue de danser, tout doucement
        b.vx = 0; b.dance = Math.floor(b.t * 2) % 2 === 0;
        break;
      default: break;
    }
    if (b.dance && Math.floor(b.anim * 2) !== Math.floor((b.anim - dt) * 2) && b.state !== 'battu' && Math.random() < 0.5) {
      G.parts.push({ x: b.x + rand(0, b.w), y: b.y - 2, vx: rand(-15, 15), vy: -30, t: 0.8, max: 0.8, col: pick(['#ff4d8d', '#18e0c8', '#ffd36b']), s: 2, g: 0 });
    }
    b.vy = Math.min(b.vy + GRAV * dt, MAXFALL);
    moveBody(b, dt);
    const hit = bossFloor(b);
    if (free && (hit || b.t > 3)) { b.vx = 0; setBoss(b, 'marche'); }
  }
  function updateRejean(b, dt) {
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
  // Le président du conseil (masqué), puis Crispo démasqué.
  function bossFloor(b) {
    const minX = T(ARENA_C0) + 2, maxX = COLS * TS - b.w - 2;
    if (b.x < minX) { b.x = minX; b.vx = 0; return true; }
    if (b.x > maxX) { b.x = maxX; b.vx = 0; return true; }
    return false;
  }
  function updateBoss2(b, dt) {
    const p = G.player;
    b.t += dt; b.inv -= dt; b.anim += dt; b.talkCd -= dt; b.laugh -= dt;
    const dx = (p.x + p.w / 2) - (b.x + b.w / 2);
    const angry = b.kind === 'crispo' && b.hp <= b.max / 2;
    const once = (k, time, fn) => { if (b.t > time && !b.flags[k]) { b.flags[k] = true; fn(); } };
    let free = false;
    switch (b.state) {
      case 'intro':
        b.face = dx < 0 ? -1 : 1; b.vx = 0;
        if (b.kind === 'president') {
          once('a', 0.3, () => say(b, 'BIENVENUE, MONSIEUR SIMON. GONTRAN LACHANCE, PRÉSIDENT DU CONSEIL.', 2.9));
          once('b', 3.3, () => { say(p, 'DRÔLE DE BARBE POUR UN PRÉSIDENT...', 1.9); });
          once('c', 5.2, () => say(b, 'SILENCE! LA RÉUNION EST COMMENCÉE!', 1.4));
          if (b.t > 6.5) setBoss(b, 'marche');
        } else {
          once('a', 0.2, () => { b.laugh = 1.6; say(b, 'TU REVIENS, LOSER? HA HA!', 2.2); Audio.sfx('rire'); });
          if (b.t > 2.8) setBoss(b, 'marche');
        }
        break;
      case 'marche':
        if (Math.abs(dx) > 6) b.face = dx < 0 ? -1 : 1;
        b.vx = b.face * (b.kind === 'president' ? 44 : angry ? 70 : 54);
        if (b.t > b.dur) {
          const r = Math.random();
          if (b.kind === 'president') setBoss(b, r < 0.55 ? 'lance' : 'saute');
          else setBoss(b, r < 0.34 ? 'rire' : r < 0.6 ? 'course' : r < 0.82 || !angry ? 'saute' : 'lance');
        }
        break;
      case 'lance':
        b.vx = 0; b.face = dx < 0 ? -1 : 1;
        if (!b.thrown && b.t > 0.45) {
          b.thrown = true;
          const kind = b.kind === 'president' ? 'papier' : 'pourrie';
          const n = b.kind === 'president' ? 3 : 4;
          for (let i = 0; i < n; i++) {
            G.hostile.push({ kind, x: b.x + b.w / 2 - 4, y: b.y + 8, w: kind === 'papier' ? 6 : 8, h: kind === 'papier' ? 7 : 4, vx: b.face * (60 + i * 45), vy: -(210 + i * 20), g: 520, t: 4 });
          }
          Audio.sfx(kind === 'papier' ? 'papier' : 'lance');
          if (b.talkCd <= 0 && Math.random() < 0.6) {
            say(b, b.kind === 'president' ? pick(['SIGNEZ CE CONTRAT!', 'ADOPTÉ À L\'UNANIMITÉ!', 'VOICI MON RAPPORT ANNUEL!']) : pick(LIGNES_CRISPO_LANCE), 1.6);
            b.talkCd = 3;
          }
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
      case 'rire':
        // Crispo rit : des « HA » volent vers Simon, un au ras du sol (on saute), un en hauteur (on reste en bas)
        b.vx = 0; b.face = dx < 0 ? -1 : 1; b.laugh = 0.2;
        once('s', 0.05, () => { Audio.sfx('rire'); if (b.talkCd <= 0) { say(b, 'HA HA HA!', 1.2); b.talkCd = 2; } });
        once('h1', 0.45, () => G.hostile.push({ kind: 'ha', x: b.x + b.w / 2 - 5, y: GROUND_Y - 9, w: 11, h: 7, vx: b.face * 105, vy: 0, g: 0, t: 4 }));
        once('h2', 1.15, () => G.hostile.push({ kind: 'ha', x: b.x + b.w / 2 - 5, y: GROUND_Y - 38, w: 11, h: 7, vx: b.face * 105, vy: 0, g: 0, t: 4 }));
        if (angry) once('h3', 1.85, () => G.hostile.push({ kind: 'ha', x: b.x + b.w / 2 - 5, y: GROUND_Y - 9, w: 11, h: 7, vx: b.face * 120, vy: 0, g: 0, t: 4 }));
        if (b.t > (angry ? 2.3 : 1.7)) setBoss(b, 'marche');
        break;
      case 'course':
        // il part en courant d'un bout à l'autre du bureau en riant : on saute par-dessus
        b.laugh = 0.2;
        if (b.t < 0.6) { b.vx = 0; b.face = b.x + b.w / 2 > T(ARENA_C0) + W / 2 ? -1 : 1; once('s', 0, () => say(b, pick(['ATTRAPE-MOI!', 'HA HA! TROP LENT!', 'BIP BIP!']), 1.2)); }
        else {
          b.vx = b.face * (angry ? 205 : 180);
          if (Math.floor(b.t * 20) % 3 === 0) G.parts.push({ x: b.x + b.w / 2 - b.face * 8, y: b.y + b.h - 2, vx: -b.face * 30, vy: -20, t: 0.4, max: 0.4, col: '#c9c9c9', s: 2, g: 40 });
          free = true;
        }
        break;
      case 'demasque':
        b.vx = 0; b.face = dx < 0 ? -1 : 1;
        once('a', 0.2, () => say(b, "T'ES PLUS TOUGH QUE PRÉVU, SIMON...", 2.0));
        once('b', 2.4, () => {
          b.kind = 'crispo'; b.bubble = null;
          G.flyMask = { x: b.x + 2, y: b.y - 4, vx: -b.face * 70, vy: -260, rot: 0 };
          puff(b.x + b.w / 2, b.y + 6, 14); G.shake = 0.4; Audio.sfx('masque'); Audio.stop();
        });
        once('c', 3.1, () => { p.look = 'rouge'; p.steam = 2; say(p, 'CRISPO?!', 1.5, true); });
        once('d', 4.6, () => { b.laugh = 3.2; Audio.sfx('rire'); say(b, "HA HA HA! C'EST MOI, LE VRAI GRAND BOSS DES PINOTTES!", 3.0); });
        once('e', 7.8, () => { say(b, 'PRÉPARE-TOI, ESTI DE LOSER!', 1.8); Audio.play('final'); });
        if (b.t > 9.4) {
          b.hp = b.max = 12; G.revealed = true; p.look = 'normal';
          setBoss(b, 'marche');
        }
        break;
      case 'battu':
        b.vx = 0;
        if (Math.floor(b.t * 4) % 2 === 0 && b.t < 12) G.parts.push({ x: b.x + rand(0, b.w), y: b.y + 2, vx: rand(-20, 20), vy: -40, t: 0.5, max: 0.5, col: '#7fc8f8', s: 2, g: 200 });
        break;
      case 'fuite':
        b.vx = -175; b.face = -1; b.laugh = 0.2;
        if (Math.floor(b.t * 3) !== Math.floor((b.t - dt) * 3)) popup(b.x + b.w / 2, b.y - 6, 'HA!', '#ff6b6b');
        b.x += b.vx * dt;
        return;
      default: break;
    }
    b.vy = Math.min(b.vy + GRAV * dt, MAXFALL);
    moveBody(b, dt);
    const hit = bossFloor(b);
    if (free && (hit || b.t > 3)) { b.vx = 0; setBoss(b, 'marche'); }
  }
  function damageBoss(n) {
    const b = G.boss;
    if (b.inv > 0 || ['battu', 'intro', 'attente', 'demasque', 'fuite', 'releve'].includes(b.state)) return false;
    b.hp -= n;
    b.inv = n > 1 ? 0.7 : 0.15;
    Audio.sfx('bossTouche');
    popup(b.x + b.w / 2, b.y - 6, '-' + n, '#ff6b6b');
    if (b.hp <= 0) {
      if (b.kind === 'president') startUnmask();
      else if (b.kind === 'milhouse' && !b.tetu) startReleve();
      else defeatBoss();
      return true;
    }
    const lines = b.kind === 'rejean' ? LIGNES_BOSS_AIE : b.kind === 'president' ? LIGNES_PRES_AIE : b.kind === 'milhouse' ? LIGNES_MIL_AIE : b.kind === 'marshal' ? LIGNES_MARSHAL_AIE : LIGNES_CRISPO_AIE;
    if (b.talkCd <= 0 && Math.random() < 0.45) { say(b, pick(lines), 1.5); b.talkCd = 2.5; }
    return true;
  }
  function startUnmask() {
    const b = G.boss, p = G.player;
    b.hp = 0; setBoss(b, 'demasque'); b.inv = 0; b.bubble = null;
    G.hostile = []; G.shots = [];
    p.frozen = 9.6; p.vx = 0; p.inv = Math.max(p.inv, 0.5);
    G.shake = 0.3;
  }
  function startReleve() {
    const b = G.boss, p = G.player;
    b.hp = 0; setBoss(b, 'releve'); b.inv = 0; b.bubble = null;
    G.hostile = []; G.shots = [];
    p.frozen = 6.6; p.vx = 0; p.inv = Math.max(p.inv, 0.5);
    G.shake = 0.3; Audio.stop();
  }
  function defeatBoss() {
    const b = G.boss;
    b.hp = 0; b.battu = true; setBoss(b, 'battu'); b.bubble = null;
    G.hostile = []; G.shots = [];
    G.shake = 0.5;
    Audio.stop();
    G.player.vx = 0;
    setState(G.level === 4 ? 'victoire4' : G.level === 3 ? 'victoire3' : G.level === 2 ? 'victoire2' : 'victoire');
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
      if (tileAt(Math.floor((s.x + 4) / TS), Math.floor((s.y + 2) / TS)) === 'A') { s.t = 0; pushGate(12, s.x + 4, s.y); continue; }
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
    if (!['attente', 'intro', 'battu', 'demasque', 'fuite', 'releve'].includes(b.state) && overlap(p, b)) {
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
      say(p, LV.cpLigne, 2.4);
    }

    if (G.level >= 3) updateBureau(dt);
    if (G.state !== 'jeu') return;
    if (!G.arenaLocked && !G.boss.battu && p.x > T(ARENA_C0 + 2)) startBoss();
    updateCamera(dt);
  }
  // Niveau 3 : la porte du comité, Simon qui pousse ses collègues, la scène de la garde et le mode furie.
  function pushGate(n, x, y) {
    const gt = G.gate;
    if (!gt || gt.open) return;
    gt.pct = Math.min(100, gt.pct + n);
    Audio.sfx('tampon');
    if (x !== undefined) popup(x, y - 4, '+' + n + ' %', '#9fe3ff');
    if (gt.pct >= 100) openGate();
  }
  function openGate() {
    const gt = G.gate;
    gt.open = true; gt.pct = 100;
    for (let ty = 0; ty < ROWS; ty++) if (MAP[ty][gt.col] === 'A') MAP[ty][gt.col] = '.';
    Audio.sfx('approuve'); G.shake = 0.25;
    for (let ty = 2; ty < 9; ty++) puff(T(gt.col) + 8, T(ty) + 8, 3, '#f4f4f4');
    if (LV.golf) {
      // le groupe lent libère enfin le vert
      for (let i = 0; i < 4; i++) puff(T(gt.col) + 24 + i * 16, GROUND_Y - 12, 6, '#ffffff');
      banner('ILS ONT FINI DE PUTTER!', 1.8, '#9fe3ff');
      say(G.player, 'ENFIN! 11 COUPS POUR UN PAR 4!', 2.0);
      return;
    }
    banner('DEMANDE APPROUVÉE!', 1.8, '#9fe3ff');
    say(G.player, 'ENFIN! ÇA EN A PRIS DU TEMPS!', 2.0);
  }
  function updateBureau(dt) {
    const p = G.player;
    const gt = G.gate;
    if (gt && !gt.open) {
      const gx = T(gt.col);
      if (Math.abs(p.x + p.w / 2 - gx) < 96) {
        gt.pct = Math.min(100, gt.pct + 6 * dt);
        gt.cd -= dt;
        if (!gt.yelled) {
          gt.yelled = true; gt.cd = 6;
          if (LV.golf) { say(p, "ENVOYEZ, LÀ! C'EST JUSTE UN PUTT DE 2 PIEDS!", 2.4, true); banner('PRESSE LE GROUPE!', 1.8); }
          else { say(p, 'ENVOIE, DÉPÊCHEZ-VOUS!', 2.2, true); banner('ACCÉLÈRE LE PROCESSUS!', 1.8); }
          p.steam = 1.2;
        } else if (gt.cd <= 0) {
          gt.cd = 6;
          say(p, pick(LV.golf ? ['ÇA FAIT 20 MINUTES QUE VOUS LISEZ LE VERT!', 'DONNEZ-VOUS LE PUTT!', 'Y A UN TROU, PIS UNE BALLE. ENVOYEZ!', 'ON VA-TU COUCHER ICI?']
            : ['ENVOIE! ENVOIE!', 'ÇA PREND-TU UN COMITÉ POUR OUVRIR UNE PORTE?', 'DÉPÊCHEZ-VOUS, CÂLINE!', 'ENVOIE, DÉPÊCHEZ-VOUS!']), 2.0, true);
        }
        if (gt.pct >= 100) openGate();
      }
    }
    // Simon s'impatiente devant les collègues qui se traînent les pieds
    G.yellCd -= dt;
    if (G.yellCd <= 0 && LV.slow && !p.bubble) {
      const lent = G.enemies.find((e) => e.active && !e.dead && e.speed < 20 && Math.abs(e.x - p.x) < 70);
      if (lent) { say(p, pick(LV.golf ? LIGNES_CRI4 : LIGNES_CRI), 1.8, true); p.steam = 0.8; G.yellCd = 9; }
    }
    if (G.furie) {
      if (p.look === 'normal') p.look = 'rouge';
      if (Math.floor(G.clock * 0.5) !== Math.floor((G.clock - dt) * 0.5) && p.steam <= 0) p.steam = 0.6;
    }
    if (LV.garde && !G.gardeDone && p.x > T(LV.garde) && p.onGround) startGarde();
  }
  // Crispo passe retirer la garde à Simon : il entre en furie.
  function startGarde() {
    const p = G.player;
    G.gardeDone = true;
    setState(LV.golf ? 'marshal' : 'garde');
    p.vx = 0; p.face = 1; p.bubble = null;
    G.hostile = []; G.shots = [];
    Audio.play('crispo');
  }
  function finishGarde() {
    const p = G.player;
    G.npc = null; G.showMemo = false; G.showAvis = false;
    G.furie = true; p.look = 'rouge'; p.steam = 1.5;
    setState('jeu');
    banner('MODE FURIE!', 1.8, '#ff6b6b');
    Audio.play(LV.music);
  }
  function updateGarde(dt) {
    const p = G.player;
    if (pressed.start || pressed.pause) { finishGarde(); return; }
    updatePlayer(p, dt, false);
    updateNpc(dt);
    const n = G.npc;
    at(0.4, () => { G.npc = makeNpc(G.camX + W + 20, -1); G.npc.vx = -90; });
    if (n && !n.stopped && n.vx < 0 && n.x <= p.x + 56) { n.x = p.x + 56; n.vx = 0; n.stopped = true; n.face = -1; }
    at(2.2, () => { if (G.npc) say(G.npc, 'AH, SIMON! JUSTEMENT, JE TE CHERCHAIS.', 2.0); });
    at(4.4, () => { if (G.npc) say(G.npc, 'COUPURES BUDGÉTAIRES : ON TE RETIRE TA GARDE!', 2.4); });
    at(6.6, () => { G.showMemo = true; Audio.sfx('papier'); });
    at(11.6, () => { G.showMemo = false; p.look = 'rouge'; p.steam = 3; G.shake = 0.3; say(p, 'MA GARDE?! MES HEURES PAYÉES POUR SURVEILLER LES SYSTÈMES?!', 2.8, true); });
    at(14.6, () => { if (G.npc) { G.npc.laugh = 3; say(G.npc, 'HA HA HA! BONNE SOIRÉE TRANQUILLE, LOSER!', 2.4); Audio.sfx('rire'); } });
    if (G.npc && G.npc.laugh > 0 && Math.floor(G.t * 4) !== Math.floor((G.t - dt) * 4)) laughPopups(G.npc);
    at(16.6, () => { if (G.npc) { G.npc.vx = 170; G.npc.bubble = null; } });
    at(17.4, () => { G.shake = 0.5; Audio.sfx('furie'); p.steam = 3; say(p, 'LÀ, CHUS EN FURIE!!!', 1.8, true); });
    at(19.4, () => finishGarde());
  }
  // Niveau 4 : le Marshal passe en voiturette... et c'est Simon qui reçoit un avertissement.
  function updateMarshalScene(dt) {
    const p = G.player;
    if (pressed.start || pressed.pause) { G.showAvis = false; finishGarde(); return; }
    updatePlayer(p, dt, false);
    updateNpc(dt);
    const n = G.npc;
    if (n && n.laugh > 0 && Math.floor(G.t * 4) !== Math.floor((G.t - dt) * 4)) laughPopups(n);
    at(0.4, () => { G.npc = makeNpc(G.camX + W + 30, -1, 'marshal'); G.npc.vx = -110; G.npc.cart = true; Audio.sfx('bipbip'); });
    if (n && !n.stopped && n.vx < 0 && n.x <= p.x + 62) { n.x = p.x + 62; n.vx = 0; n.stopped = true; n.face = -1; }
    at(2.2, () => { if (G.npc) say(G.npc, 'WO, WO, WO! MONSIEUR! ICI, ON COURT PAS SUR LE TERRAIN.', 2.4); });
    at(4.8, () => { p.look = 'rouge'; p.steam = 1.5; say(p, 'LE GROUPE EN AVANT JOUE DEPUIS 6 H DU MATIN!', 2.2, true); });
    at(7.2, () => { if (G.npc) say(G.npc, "EUX AUTRES? ILS SONT MEMBRES DEPUIS 1987. VOUS, VOUS ÊTES JUSTE UN RETRAITÉ.", 2.8); });
    at(10.2, () => { if (G.npc) say(G.npc, 'TENEZ. UN AVIS D\'INFRACTION.', 1.6); });
    at(11.6, () => { G.showAvis = true; Audio.sfx('papier'); });
    at(16.8, () => { G.showAvis = false; p.steam = 3; G.shake = 0.3; say(p, "JOUER TROP VITE?! AVOIR L'AIR BOUGON?! C'EST MA FACE!", 2.6, true); });
    at(19.6, () => { if (G.npc) { G.npc.laugh = 3; say(G.npc, 'HA HA HA! BONNE RONDE, LE BOUGON! ON SE REVOIT AU 18E!', 2.4); Audio.sfx('rire'); } });
    at(22.0, () => { if (G.npc) { G.npc.vx = 180; G.npc.bubble = null; Audio.sfx('bipbip'); } });
    at(22.8, () => { G.shake = 0.5; Audio.sfx('furie'); p.steam = 3; say(p, "LÀ, C'EST LA GUERRE!!!", 1.8, true); });
    at(24.8, () => finishGarde());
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
    for (const e of G.enemies) if (e.type === 'tel' || e.type === 'drone') e.anim += dt;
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
    if (G.level === 1 && !G.sacRance) G.sacRance = { x: 68, y: GROUND_Y - 9 };
    G.npc = null;
    setState('jeu');
    banner(G.level === 1 ? "C'EST PARTI!" : 'NIVEAU ' + G.level + '!', 1.5);
    Audio.play(LV.music);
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
    debloquer(2); // le niveau 2 est débloqué dès que le niveau 1 est gagné
    setState('epilogue');
    Audio.stop();
  }
  // Crispo, personnage des scènes (hors combat)
  function makeNpc(x, face, kind = 'crispo') { return { kind, x, y: GROUND_Y - (kind === 'prepose' ? 22 : 30), w: kind === 'prepose' ? 12 : 16, h: kind === 'prepose' ? 22 : 30, vx: 0, face, anim: 0, laugh: 0, bubble: null }; }
  function updateNpc(dt) {
    const n = G.npc;
    if (!n) return;
    n.x += n.vx * dt; n.laugh -= dt;
    if (Math.abs(n.vx) > 1) { n.anim += dt; n.face = n.vx > 0 ? 1 : -1; }
    if (n.x < G.camX - 80 || n.x > G.camX + W + 80) G.npc = null;
  }
  function laughPopups(n) {
    popup(n.x + rand(-6, 22), n.y - rand(4, 14), pick(['HA!', 'HA HA!', 'HI HI!']), '#ff6b6b');
  }

  // Fin du niveau 1 : le coupon, les pinottes encore rances... et Crispo qui arrive.
  function updateEpilogue(dt) {
    const p = G.player;
    if (pressed.start || pressed.pause) {
      if (G.t < 8.4) { G.t = 8.4; G.flags = { 2.2: 1, 2.8: 1, 3.4: 1, 5.4: 1, 6.0: 1 }; p.holdBag = true; p.look = 'rouge'; p.bubble = null; }
      else { startBilan(); return; }
    }
    p.y = GROUND_Y - p.h; p.face = 1;
    if (p.steam > 0) { p.steam -= dt; if (Math.floor(G.clock * 12) % 2 === 0) steamFrom(p); }
    updateNpc(dt);
    const n = G.npc;
    at(2.2, () => { Audio.sfx('piece'); popup(T(4) + 26, GROUND_Y - 34, 'COUPON!', '#ffd36b'); });
    at(2.8, () => { Audio.sfx('chute'); p.holdBag = true; });
    at(3.4, () => say(p, 'AH! DES PINOTTES GRATUITES!', 1.8));
    at(5.4, () => { Audio.sfx('crunch'); popup(p.x + 5, p.y - 8, 'CRUNCH', '#d9a35b'); });
    at(6.0, () => { p.look = 'vert'; Audio.play('rance'); G.shake = 0.3; });
    at(7.0, () => { p.look = 'rouge'; p.steam = 4; say(p, '... ELLES SONT RANCES AUSSI!!', 2.8, true); });
    // Crispo entre par la droite
    at(8.4, () => { G.npc = makeNpc(W + 20, -1); G.npc.vx = -80; Audio.play('crispo'); });
    if (n && !n.stopped && n.vx < 0 && n.x <= 112) { n.x = 112; n.vx = 0; n.stopped = true; }
    at(11.4, () => { if (G.npc) say(G.npc, 'TIENS, TIENS... MOI, C\'EST CRISPO.', 2.3); });
    at(13.4, () => { if (G.npc) { G.npc.laugh = 3.2; say(G.npc, 'HA HA HA! ESTI DE LOSER!', 2.6); Audio.sfx('rire'); } });
    if (n && n.laugh > 0 && Math.floor(G.t * 4) !== Math.floor((G.t - dt) * 4)) laughPopups(n);
    at(14.6, () => { p.look = 'rouge'; p.steam = 3; say(p, 'HEIN?!', 1.0, true); });
    at(16.4, () => { if (G.npc) { G.npc.vx = 150; G.npc.laugh = 3; G.npc.bubble = null; Audio.sfx('rire'); } });
    at(17.4, () => { say(p, 'HEILLE, TOI! REVIENS ICITTE!', 2.2, true); p.holdBag = false; G.sacRance = { x: p.x - 14, y: GROUND_Y - 9 }; Audio.sfx('papier'); });
    if (G.t > 19.6) { p.vx = 90; p.face = 1; p.x += 90 * dt; p.anim += dt; } else p.vx = 0;
    at(21.4, () => startBilan());
  }
  function startBilan() {
    addTotals();
    debloquer(2);
    G.npc = null;
    setState('bilan');
    Audio.play('fanfare');
  }
  function startLevel2() {
    setupLevel(2);
    setState('intro2');
    Audio.stop();
    G.npc = makeNpc(150, 1); G.npc.vx = 120; G.npc.laugh = 4;
  }
  function updateIntro2(dt) {
    const p = G.player;
    if (pressed.start || pressed.pause) { startLevel(); return; }
    updateNpc(dt);
    if (G.npc && G.npc.laugh > 0 && Math.floor(G.t * 4) !== Math.floor((G.t - dt) * 4)) laughPopups(G.npc);
    if (p.x < 52) { p.x = Math.min(52, p.x + 75 * dt); p.anim += dt; p.vx = 75; } else p.vx = 0;
    p.y = GROUND_Y - p.h; p.face = 1;
    if (p.steam > 0) { p.steam -= dt; if (Math.floor(G.clock * 12) % 2 === 0) steamFrom(p); }
    at(0.2, () => Audio.sfx('rire'));
    at(1.9, () => { p.look = 'rouge'; p.steam = 2; say(p, 'OÙ IL EST PASSÉ, LE BARBU?', 2.0, true); });
    at(4.3, () => { p.look = 'normal'; say(p, "L'USINE DES PINOTTES ROYALES... J'ARRIVE!", 2.6); });
    at(7.3, () => startLevel());
  }

  // Fin du niveau 2 : Crispo abandonne et donne les clés de la compagnie à Simon.
  function updateVictory2(dt) {
    const p = G.player, b = G.boss;
    if (pressed.start || pressed.pause) {
      if (G.t < 8.4) { G.t = 8.4; G.flags = {}; G.flags[0.4] = G.flags[3.1] = G.flags[5.4] = G.flags[7.0] = 1; G.cles = null; b.bubble = null; G.showCert = true; Audio.play('fanfare'); G.flags[8.4] = 1; if (b.state !== 'fuite') { G.arenaLocked = false; setBoss(b, 'fuite'); } }
      else if (G.t < 16.8) { startEpilogue2(); return; }
    }
    updatePlayer(p, dt, false);
    updateBoss(b, dt);
    if (!G.arenaLocked && G.state === 'victoire2') G.camX += (T(ARENA_C0) - G.camX) * Math.min(1, dt * 6);
    else if (G.camX !== T(ARENA_C0)) updateCamera(dt);
    at(0.4, () => say(b, "OK, OK! J'ABANDONNE! T'ES PAS UN LOSER...", 2.5));
    at(3.1, () => say(b, "... T'ES UN GAGNANT BOUGON!", 2.0));
    at(5.4, () => say(b, 'TIENS, LES CLÉS DE LA COMPAGNIE. MOI, JE PARS EN VACANCES!', 2.8));
    at(7.0, () => { G.cles = { x0: b.x + b.w / 2, y0: b.y, t: 0 }; Audio.sfx('cles'); });
    if (G.cles) {
      G.cles.t += dt;
      const k = Math.min(1, G.cles.t / 1.2);
      G.cles.x = G.cles.x0 + ((p.x + p.w / 2) - G.cles.x0) * k;
      G.cles.y = G.cles.y0 + ((p.y - 4) - G.cles.y0) * k - Math.sin(k * Math.PI) * 40;
    }
    at(8.4, () => {
      G.cles = null; G.showCert = true; Audio.play('fanfare'); b.bubble = null;
      G.arenaLocked = false; setBoss(b, 'fuite'); Audio.sfx('rire');
    });
    at(13.4, () => { G.showCert = false; say(p, 'MOI, PDG? LA PREMIÈRE AFFAIRE QUE JE CHANGE : LES PINOTTES!', 3.2); });
    at(16.8, () => startEpilogue2());
  }
  function startEpilogue2() {
    addTotals();
    const p = G.player;
    G.showCert = false; G.cles = null; G.flyMask = null;
    Object.assign(p, makePlayer(52));
    G.camX = 0; G.arenaLocked = false; G.enemies = []; G.hostile = []; G.shots = []; G.parts = []; G.popups = [];
    G.boss = null; G.cp = null; G.npc = null; G.newSign = true;
    debloquer(3); // le niveau 3 est débloqué dès que le niveau 2 est gagné
    setState('epilogue2');
    Audio.stop();
  }
  function updateEpilogue2(dt) {
    const p = G.player;
    if (pressed.start || pressed.pause) { startBilan2(); return; }
    p.vx = 0; p.y = GROUND_Y - p.h; p.face = 1;
    updateNpc(dt);
    if (G.npc && G.npc.laugh > 0 && Math.floor(G.t * 4) !== Math.floor((G.t - dt) * 4)) laughPopups(G.npc);
    at(2.3, () => { p.holdBag = true; say(p, 'NOUVELLE RECETTE. PINOTTES FRAÎCHES DU JOUR.', 2.4); });
    at(5.0, () => { Audio.sfx('crunch'); popup(p.x + 5, p.y - 8, 'CRUNCH', '#d9a35b'); });
    at(5.8, () => popup(p.x + 5, p.y - 10, '...', '#ffffff'));
    at(6.8, () => {
      p.look = 'content'; Audio.play('fanfare');
      say(p, '... ELLES SONT BONNES!!', 2.4);
      for (let i = 0; i < 24; i++) G.parts.push({ x: p.x + p.w / 2, y: p.y, vx: rand(-90, 90), vy: rand(-200, -80), t: rand(0.8, 1.4), max: 1.4, col: pick(['#ffd36b', '#d9a35b', '#ff6b8a', '#9fe3ff']), s: 2, g: 260 });
    });
    at(9.6, () => say(p, 'BON. JE SUIS PRESQUE DE BONNE HUMEUR.', 2.6));
    at(12.6, () => { G.npc = makeNpc(-30, 1); G.npc.vx = 140; G.npc.laugh = 3; say(G.npc, 'À LA PROCHAINE, LOSER!', 2.2); Audio.sfx('rire'); });
    at(15.2, () => say(p, '... MÊME PAS FÂCHÉ.', 2.0));
    at(18.0, () => startBilan2());
  }
  function startBilan2() {
    debloquer(3);
    G.npc = null;
    setState('bilan');
    Audio.play('fanfare');
  }

  // ------------------------------------------------------------------ niveau 3
  function startLevel3() {
    setupLevel(3);
    setState('intro3');
    Audio.stop();
    G.player.look = 'content';
  }
  // Premier jour au siège social : Simon pense être PDG... Crispo lui remet sa carte d'employé.
  function updateIntro3(dt) {
    const p = G.player;
    if (pressed.start || pressed.pause) { G.showBadge = false; G.badgeFly = null; startLevel(); return; }
    updateNpc(dt);
    const n = G.npc;
    if (n && n.laugh > 0 && Math.floor(G.t * 4) !== Math.floor((G.t - dt) * 4)) laughPopups(n);
    if (p.x < 52) { p.x = Math.min(52, p.x + 60 * dt); p.anim += dt; p.vx = 60; } else p.vx = 0;
    p.y = GROUND_Y - p.h; p.face = 1;
    if (p.steam > 0) { p.steam -= dt; if (Math.floor(G.clock * 12) % 2 === 0) steamFrom(p); }
    at(0.1, () => Audio.play('niveau3'));
    at(2.0, () => say(p, 'PREMIER JOUR COMME PDG. ENFIN UN BUREAU AVEC UNE FENÊTRE!', 2.6));
    at(4.8, () => { G.npc = makeNpc(W + 20, -1); G.npc.vx = -80; Audio.play('crispo'); });
    if (n && !n.stopped && n.vx < 0 && n.x <= 112) { n.x = 112; n.vx = 0; n.stopped = true; }
    at(7.4, () => { if (G.npc) { G.npc.laugh = 2.4; say(G.npc, "HA HA HA! T'AS VRAIMENT CRU QUE T'ÉTAIS PDG?", 2.5); Audio.sfx('rire'); } });
    at(10.2, () => { if (G.npc) say(G.npc, "LE PDG, C'EST ENCORE MOI. TOI, T'ES... ANALYSTE FONCTIONNEL!", 2.8); });
    at(13.2, () => { if (G.npc) { G.badgeFly = { x0: G.npc.x + 8, y0: G.npc.y + 6, t: 0 }; Audio.sfx('papier'); } });
    if (G.badgeFly) {
      const f = G.badgeFly; f.t += dt;
      const k = Math.min(1, f.t / 0.9);
      f.x = f.x0 + ((p.x + p.w / 2) - f.x0) * k;
      f.y = f.y0 + ((p.y - 2) - f.y0) * k - Math.sin(k * Math.PI) * 30;
    }
    at(14.2, () => { G.badgeFly = null; G.showBadge = true; Audio.play('rance'); });
    at(19.0, () => { G.showBadge = false; p.look = 'rouge'; p.steam = 3; G.shake = 0.3; say(p, 'ANALYSTE FONCTIONNEL?!', 1.8, true); });
    at(21.0, () => { if (G.npc) say(G.npc, "TON BUREAU EST AU 4E, AVEC L'ÉQUIPE TI. BONNE CHANCE, LOSER!", 2.6); });
    at(23.8, () => { if (G.npc) { G.npc.vx = 150; G.npc.laugh = 2; G.npc.bubble = null; Audio.sfx('rire'); } });
    at(25.0, () => { p.look = 'normal'; say(p, "GRRR... BON. AU MOINS, L'ÉQUIPE TI VA ÊTRE EFFICACE.", 2.6); });
    at(28.0, () => { G.showBadge = false; startLevel(); });
  }

  // Fin du niveau 3 : Milhouse admet presque qu'il avait tort. Simon lâche prise.
  function updateVictory3(dt) {
    const p = G.player, b = G.boss;
    if (pressed.start || pressed.pause) {
      if (G.t < 15.6) { startEpilogue3(); return; }
    }
    updatePlayer(p, dt, false);
    updateBoss(b, dt);
    if (G.camX !== T(ARENA_C0)) updateCamera(dt);
    at(0.6, () => say(b, "BON... PEUT-ÊTRE QU'IL MANQUAIT UNE BALISE.", 2.4));
    at(3.4, () => say(b, "... MAIS C'EST QUAND MÊME LA FAUTE DU XML!", 2.4));
    at(6.2, () => { p.look = 'rouge'; p.steam = 2; popup(p.x + 5, p.y - 10, '...', '#ffffff'); });
    at(8.0, () => { p.look = 'normal'; p.steam = 0; say(p, 'VOUS SAVEZ QUOI? JE LÂCHE PRISE.', 2.4); });
    at(10.8, () => {
      say(p, 'JE PRENDS MA RETRAITE!', 2.2);
      G.badgeFly = { x0: p.x + p.w / 2, y0: p.y, vx: 70, vy: -260, x: p.x + p.w / 2, y: p.y, free: true };
      Audio.play('fanfare'); p.look = 'content';
      for (let i = 0; i < 20; i++) G.parts.push({ x: p.x + p.w / 2, y: p.y, vx: rand(-90, 90), vy: rand(-200, -80), t: rand(0.8, 1.4), max: 1.4, col: pick(['#ffd36b', '#9fe3ff', '#ff6b8a']), s: 2, g: 260 });
    });
    if (G.badgeFly && G.badgeFly.free) {
      const f = G.badgeFly; f.vy += GRAV * 0.7 * dt; f.x += f.vx * dt; f.y += f.vy * dt;
      if (f.y > H + 20) G.badgeFly = null;
    }
    at(13.4, () => { b.state = 'battu'; say(b, "ON TE FAIT UN PARTY DE DÉPART? J'AI DES MOVES!", 2.4); Audio.sfx('danse'); });
    at(16.2, () => startEpilogue3());
  }
  function startEpilogue3() {
    addTotals();
    const p = G.player;
    G.badgeFly = null; G.showBadge = false; G.showMemo = false;
    Object.assign(p, makePlayer(150));
    p.look = 'content'; p.y = 112 - p.h;
    G.camX = 0; G.arenaLocked = false; G.enemies = []; G.hostile = []; G.shots = []; G.parts = []; G.popups = [];
    G.boss = null; G.cp = null; G.npc = null; G.furie = false;
    G.phone = null;
    setState('epilogue3');
    Audio.play('retraite');
  }
  // Quelques semaines plus tard : le chalet, le lac, les pinottes fraîches. Et un dernier appel du bureau.
  function updateEpilogue3(dt) {
    const p = G.player;
    if (pressed.start || pressed.pause) { startBilan3(); return; }
    p.vx = 0; p.face = 1;
    const n = G.npc;
    if (n) { n.x += n.vx * dt; n.laugh -= dt; if (n.laugh > 0 && Math.floor(G.t * 4) !== Math.floor((G.t - dt) * 4)) laughPopups(n); if (n.x > W + 60) G.npc = null; }
    at(2.4, () => say(p, 'PAS DE XML. PAS DE COMITÉ. PAS DE GARDE.', 2.6));
    at(5.4, () => { p.holdBag = true; say(p, 'JUSTE MOI, LE LAC PIS DES PINOTTES FRAÎCHES.', 2.6); });
    at(8.2, () => { Audio.sfx('crunch'); popup(p.x + 5, p.y - 8, 'CRUNCH', '#d9a35b'); });
    at(9.4, () => {
      Audio.sfx('sonnerie'); popup(p.x + 5, p.y - 12, 'DRING! DRING!', '#ffffff');
      G.phone = { x: p.x + 13, y: p.y + 8, w: 6, h: 8, bubble: null, vx: 0, vy: 0, fly: false };
    });
    at(10.6, () => { Audio.sfx('sonnerie'); if (G.phone) say(G.phone, 'SIMON? C\'EST MILHOUSE. LE XML MARCHE PUS. TU REVIENS-TU?', 3.0); });
    at(14.0, () => { p.holdBag = false; say(p, 'NON.', 1.2); });
    at(15.0, () => { if (G.phone) { G.phone.fly = true; G.phone.bubble = null; G.phone.vx = 60; G.phone.vy = -200; Audio.sfx('saut'); } });
    if (G.phone && G.phone.fly) {
      const ph = G.phone; ph.vy += GRAV * 0.6 * dt; ph.x += ph.vx * dt; ph.y += ph.vy * dt;
      if (ph.y > 128) { G.phone = null; Audio.sfx('plouf'); for (let i = 0; i < 12; i++) G.parts.push({ x: ph.x, y: 128, vx: rand(-40, 40), vy: rand(-120, -40), t: 0.6, max: 0.6, col: '#bfe6ff', s: 2, g: 300 }); popup(ph.x, 118, 'PLOUF!', '#bfe6ff'); }
    }
    at(17.2, () => { G.npc = makeNpc(-40, 1); G.npc.y = 116; G.npc.vx = 45; G.npc.canot = true; });
    at(18.6, () => { if (G.npc) { G.npc.laugh = 2.2; say(G.npc, 'HA HA! BONNE RETRAITE, LOSER!', 2.4); Audio.sfx('rire'); } });
    at(21.4, () => say(p, '... MERCI, CRISPO.', 2.0));
    at(24.0, () => say(p, 'BEN QUOI? JE SUIS ZEN, ASTEURE.', 2.4));
    at(27.4, () => startBilan3());
  }
  function startBilan3() {
    debloquer(4);
    G.npc = null; G.phone = null;
    setState('bilan');
    Audio.play('fanfare');
  }

  // ------------------------------------------------------------------ niveau 4
  function startLevel4() {
    setupLevel(4);
    setState('intro4');
    Audio.stop();
    G.player.look = 'content';
  }
  // Quelques mois plus tard : le golf. Le préposé au départ annonce une bonne nouvelle... ou pas.
  function updateIntro4(dt) {
    const p = G.player;
    if (pressed.start || pressed.pause) { startLevel(); return; }
    updateNpc(dt);
    const n = G.npc;
    if (p.x < 52) { p.x = Math.min(52, p.x + 60 * dt); p.anim += dt; p.vx = 60; } else p.vx = 0;
    p.y = GROUND_Y - p.h; p.face = 1;
    if (p.steam > 0) { p.steam -= dt; if (Math.floor(G.clock * 12) % 2 === 0) steamFrom(p); }
    at(0.1, () => Audio.play('golf'));
    at(2.0, () => say(p, "LA RETRAITE, C'EST LE GOLF. ENFIN UNE JOURNÉE TRANQUILLE!", 2.6));
    at(4.8, () => { G.npc = makeNpc(W + 20, -1, 'prepose'); G.npc.vx = -70; });
    if (n && !n.stopped && n.vx < 0 && n.x <= 112) { n.x = 112; n.vx = 0; n.stopped = true; }
    at(7.2, () => { if (G.npc) say(G.npc, 'BONJOUR! VOTRE DÉPART EST À 8 H 07.', 2.2); });
    at(9.6, () => { if (G.npc) say(G.npc, 'PETITE NOTE : LE GROUPE EN AVANT EST PARTI À 6 H...', 2.4); });
    at(12.2, () => say(p, 'À 6 H?! PIS Y SONT RENDUS OÙ?', 2.0));
    at(14.4, () => { if (G.npc) say(G.npc, 'AU TROU 2. ILS PRENNENT LEUR TEMPS.', 2.0); });
    at(16.6, () => { p.look = 'rouge'; p.steam = 3; G.shake = 0.3; say(p, 'DEUX HEURES POUR UN TROU?!', 1.8, true); });
    at(18.8, () => { if (G.npc) say(G.npc, 'SI ÇA FAIT PAS, VOYEZ LE MARSHAL. IL EST TRÈS... DISPONIBLE.', 2.6); });
    at(21.6, () => { if (G.npc) { G.npc.vx = 80; G.npc.bubble = null; } });
    at(22.2, () => { p.look = 'normal'; say(p, "PFF. J'AI PAS BESOIN D'UN MARSHAL. J'Y VAS!", 2.2); });
    at(24.6, () => startLevel());
  }
  // Fin du niveau 4 : un trou d'un coup... qui compte pas.
  const DRAPEAU_18 = () => T(187) + 1;
  function updateVictory4(dt) {
    const p = G.player, b = G.boss;
    if (pressed.start || pressed.pause) { if (G.t < 20.8) { startEpilogue4(); return; } }
    updatePlayer(p, dt, false);
    updateBoss(b, dt);
    if (b.state !== 'fuite' && G.camX !== T(ARENA_C0)) updateCamera(dt);
    at(0.4, () => { say(b, "OK, OK! J'ABANDONNE! JOUEZ-LE, VOTRE 18E!", 2.4); });
    at(3.0, () => { p.look = 'content'; p.face = DRAPEAU_18() > p.x ? 1 : -1; say(p, 'ENFIN!', 1.2); });
    at(4.6, () => {
      p.throwAnim = 0.4; Audio.sfx('fore');
      G.golfBall = { x0: p.x + p.w / 2, y0: p.y + p.h - 4, x: p.x + p.w / 2, y: p.y + p.h - 4, t: 0 };
    });
    if (G.golfBall) {
      const gb = G.golfBall; gb.t += dt;
      const k = Math.min(1, gb.t / 1.5);
      gb.x = gb.x0 + (DRAPEAU_18() - gb.x0) * k;
      gb.y = gb.y0 + ((GROUND_Y - 3) - gb.y0) * k - Math.sin(k * Math.PI) * 60;
      if (k >= 1 && !gb.in) {
        gb.in = true; Audio.play('fanfare'); popup(DRAPEAU_18(), GROUND_Y - 30, 'PLONK!', '#ffffff');
        banner("TROU D'UN COUP!", 2.4, '#ffd36b');
        for (let i = 0; i < 24; i++) G.parts.push({ x: DRAPEAU_18(), y: GROUND_Y - 6, vx: rand(-90, 90), vy: rand(-200, -80), t: rand(0.8, 1.4), max: 1.4, col: pick(['#ffd36b', '#9fe3ff', '#ff6b8a', '#ffffff']), s: 2, g: 260 });
      }
      if (gb.in && gb.t > 2.2) G.golfBall = null;
    }
    at(8.6, () => say(p, "UN TROU D'UN COUP!!! LE PLUS BEAU JOUR DE MA VIE!", 2.6));
    at(11.6, () => { b.laugh = 1.5; say(b, '... IL COMPTE PAS. VOUS AVEZ PAS ATTENDU VOTRE TOUR.', 2.4); });
    at(14.2, () => { p.look = 'rouge'; p.steam = 2.5; G.shake = 0.3; say(p, 'QUOI?!', 1.2, true); });
    at(15.6, () => { b.laugh = 2.5; say(b, 'PIS EN PASSANT : PAS DE COURSE DANS LE STATIONNEMENT, HEIN!', 2.6); Audio.sfx('rire'); });
    at(18.4, () => { b.bubble = null; G.arenaLocked = false; setBoss(b, 'fuite'); Audio.sfx('bipbip'); say(p, "PFF! J'AI PAS PEUR D'UN STATIONNEMENT!", 2.2); });
    at(20.8, () => startEpilogue4());
  }
  function startEpilogue4() {
    addTotals();
    debloquer(4);
    const p = G.player;
    G.golfBall = null; G.showAvis = false;
    Object.assign(p, makePlayer(20));
    p.y = 122 - p.h;
    G.camX = 0; G.arenaLocked = false; G.enemies = []; G.hostile = []; G.shots = []; G.parts = []; G.popups = [];
    G.boss = null; G.cp = null; G.npc = null; G.furie = false; G.gate = null;
    G.fin = { chute: -1, aide: null };
    setState('epilogue4');
    Audio.play('retraite');
  }
  // Le stationnement du club, en rénovation. Une dénivellation de moins d'un pouce. Vous voyez venir le coup.
  const MARCHE_X = 168;
  function updateEpilogue4(dt) {
    const p = G.player, f = G.fin;
    if (pressed.start || pressed.pause) { startFinale(); return; }
    p.face = 1;
    if (f.chute < 0) {
      if (G.t > 2.6 && p.x < MARCHE_X - 12) { p.vx = 24; p.x = Math.min(MARCHE_X - 12, p.x + 24 * dt); p.anim += dt; } else p.vx = 0;
    } else { p.vx = 0; f.chute += dt; }
    if (p.steam > 0) { p.steam -= dt; if (Math.floor(G.clock * 12) % 2 === 0) steamFrom(p); }
    const n = G.npc;
    if (n) {
      n.x += n.vx * dt; n.laugh -= dt;
      if (Math.abs(n.vx) > 1) { n.anim += dt; n.face = n.vx > 0 ? 1 : -1; }
      if (n.laugh > 0 && Math.floor(G.t * 4) !== Math.floor((G.t - dt) * 4)) laughPopups(n);
      if (n.x > W + 60 || n.x < -80) G.npc = null;
    }
    at(3.4, () => say(p, "QUELLE JOURNÉE. AU MOINS, C'EST FINI.", 2.2));
    at(6.0, () => say(p, "UNE DÉNIVELLATION? C'EST MÊME PAS UN POUCE. VOYONS DONC.", 2.8));
    at(9.2, () => {
      // le pied accroche la marche de 0,8 pouce...
      f.chute = 0; p.bubble = null; p.x = MARCHE_X - 12;
      Audio.stop(); Audio.sfx('crac'); G.shake = 0.6;
      popup(p.x + 14, p.y - 6, 'CRAC!', '#ff6b6b');
      for (let i = 0; i < 10; i++) G.parts.push({ x: p.x + 20, y: p.y + 14, vx: rand(-60, 60), vy: rand(-120, -30), t: 0.6, max: 0.6, col: pick(['#ffd36b', '#ffffff']), s: 2, g: 200 });
    });
    at(10.6, () => { p.look = 'rouge'; p.steam = 3; Audio.play('perdu'); say(p, 'AYOYE!!! MA JAMBE!!! TABARNOUCHE!', 2.4, true); });
    at(13.2, () => { G.npc = makeNpc(W + 30, -1, 'marshal'); G.npc.y = 122 - 30; G.npc.cart = true; G.npc.vx = -100; Audio.sfx('bipbip'); });
    if (n && n.kind === 'marshal' && !n.stopped && n.vx < 0 && n.x <= p.x + 64) { n.x = p.x + 64; n.vx = 0; n.stopped = true; n.face = -1; }
    at(14.6, () => { if (G.npc) { G.npc.laugh = 1.2; say(G.npc, 'JE VOUS L\'AVAIS DIT : PAS DE COURSE DANS LE STATIONNEMENT!', 2.6); } });
    at(17.6, () => say(p, "JE COURAIS PAS!!! C'EST TA DÉNIVELLATION!", 2.4, true));
    at(20.4, () => { if (G.npc) { G.npc.laugh = 2.5; say(G.npc, "ELLE EST CONFORME : MOINS D'UN POUCE. HA HA HA!", 2.4); Audio.sfx('rire'); } });
    at(23.2, () => { if (G.npc) { G.npc.vx = 160; G.npc.bubble = null; Audio.sfx('bipbip'); } });
    at(24.2, () => { G.npc = makeNpc(-40, 1); G.npc.y = 122 - 30; G.npc.vx = 70; });
    if (n && n.kind === 'crispo' && !n.stopped && n.x >= p.x - 50) { n.x = p.x - 50; n.vx = 0; n.stopped = true; n.face = 1; }
    at(26.0, () => { if (G.npc && G.npc.kind === 'crispo') { G.npc.laugh = 2.6; say(G.npc, 'HA HA HA! MÊME À LA RETRAITE, ESTI DE LOSER!', 2.6); Audio.sfx('rire'); } });
    at(29.0, () => { if (G.npc && G.npc.kind === 'crispo') { G.npc.vx = -120; G.npc.bubble = null; } });
    at(29.6, () => say(p, '... ÇA VA FAIRE.', 2.0, true));
    at(32.2, () => startFinale());
  }
  // La toute fin : Simon, dans le plâtre, a un message pour le joueur.
  function startFinale() {
    G.npc = null; G.parts = []; G.popups = [];
    G.fin = { doigt: false };
    const p = G.player;
    Object.assign(p, makePlayer(0));
    // Simon est dessiné en grand (x3) : sa bulle est placée comme s'il mesurait 48 pixels de large
    p.x = 36; p.y = 70; p.w = 48; p.look = 'platre';
    setState('finale');
    Audio.play('platre');
  }
  function updateFinale(dt) {
    const p = G.player, f = G.fin;
    if (pressed.start || pressed.pause) {
      if (G.t < 16.4) { G.t = 16.4; G.flags = {}; for (const k of [2.4, 5.0, 8.6, 12.2]) G.flags[k] = true; p.bubble = null; }
      else if (G.t > 17) { setState('fin'); Audio.play('titre'); return; }
    }
    at(2.4, () => say(p, 'BON. ÇA VA FAIRE, LÀ.', 2.2, true));
    at(5.0, () => say(p, 'DES PINOTTES RANCES. CRISPO. LE XML. LE MARSHAL. PIS LÀ, MA JAMBE.', 3.2, true));
    at(8.6, () => say(p, "TOUT ÇA, C'EST LA FAUTE À QUI? LA TIENNE. TOI, QUI JOUES.", 3.2, true));
    at(12.2, () => say(p, 'JE DÉMISSIONNE. JE VEUX PUS ÊTRE LE PERSONNAGE DE TON JEU.', 3.2, true));
    at(16.4, () => { say(p, 'PIS TIENS, ÇA, C\'EST POUR TOI!', 2.4, true); });
    at(17.6, () => { f.doigt = true; Audio.sfx('censure'); G.shake = 0.4; });
    at(27.0, () => { setState('fin'); Audio.play('titre'); });
  }

  function update(dt) {
    G.clock += dt;
    G.t += dt;
    if (pressed.mute) Audio.toggleMute();
    switch (G.state) {
      case 'titre':
        at(0, () => Audio.play('titre'));
        if (pressed.start || pressed.jump) { newGame(); setState('intro'); Audio.stop(); }
        else if (pressed.lvl2 && niveau2Debloque()) { G.totals = null; startLevel2(); }
        else if (pressed.lvl3 && debloque(3)) { G.totals = null; startLevel3(); }
        else if (pressed.lvl4 && debloque(4)) { G.totals = null; startLevel4(); }
        break;
      case 'intro4': updateIntro4(dt); break;
      case 'marshal': updateMarshalScene(dt); break;
      case 'victoire4': updateVictory4(dt); break;
      case 'epilogue4': updateEpilogue4(dt); break;
      case 'finale': updateFinale(dt); break;
      case 'intro3': updateIntro3(dt); break;
      case 'garde': updateGarde(dt); break;
      case 'victoire3': updateVictory3(dt); break;
      case 'epilogue3': updateEpilogue3(dt); break;
      case 'intro2': updateIntro2(dt); break;
      case 'bilan':
        if (G.t > 1.2 && (pressed.start || pressed.jump)) { if (G.level === 3) startLevel4(); else if (G.level === 2) startLevel3(); else startLevel2(); }
        break;
      case 'victoire2': updateVictory2(dt); break;
      case 'epilogue2': updateEpilogue2(dt); break;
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
      if (G.flyMask) { const m = G.flyMask; m.vy += GRAV * 0.7 * dt; m.x += m.vx * dt; m.y += m.vy * dt; m.rot += dt; if (m.y > H + 40) G.flyMask = null; }
      for (const pt of G.parts) { pt.t -= dt; pt.vy += pt.g * dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt; }
      G.parts = G.parts.filter((pt) => pt.t > 0);
      for (const pp of G.popups) { pp.t -= dt; pp.y -= 22 * dt; }
      G.popups = G.popups.filter((pp) => pp.t > 0);
      const ents = [G.player, G.boss, G.npc, G.phone, ...G.enemies];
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

  const BUILDINGS = [[0, 40, 70], [44, 30, 95], [78, 50, 60], [132, 36, 105], [172, 44, 80], [220, 30, 66], [254, 52, 98], [310, 40, 75]];
  // Le terrain de golf : ciel, nuages, collines, rangée d'arbres (tout en parallaxe)
  function drawGolfSky(cx) {
    const c = LV.ciel;
    rect(ctx, 0, 0, W, 50, c.bandes[0]); rect(ctx, 0, 50, W, 50, c.bandes[1]); rect(ctx, 0, 100, W, 44, c.bandes[2]);
    rect(ctx, 268, 14, 14, 14, '#fff2a8'); rect(ctx, 266, 17, 18, 8, '#fff2a8'); rect(ctx, 271, 12, 8, 18, '#fff2a8');
    for (let i = 0; i < 6; i++) {
      const x = ((i * 97 - cx * 0.08 + G.clock * 4) % (W + 80) + W + 80) % (W + 80) - 40, y = 14 + (i * 23) % 44;
      rect(ctx, Math.round(x), y, 30, 6, '#ffffff'); rect(ctx, Math.round(x) + 6, y - 4, 16, 5, '#ffffff'); rect(ctx, Math.round(x) + 2, y + 5, 24, 2, '#e3f1fb');
    }
    const p1 = cx * 0.2;
    for (let x = 0; x < W; x += 2) {
      const h = 18 + Math.round(Math.sin((x + p1) * 0.018) * 10 + Math.sin((x + p1) * 0.047) * 4);
      rect(ctx, x, 112 - h, 2, h + 32, '#6fa86a');
    }
    const p2 = cx * 0.45;
    for (let k = -1; k < W / 14 + 2; k++) {
      const tx = Math.round(k * 14 - (p2 % 14));
      const seed = Math.floor((k * 14 + p2) / 14);
      const th = 18 + (Math.abs(seed * 7) % 12);
      for (let j = 0; j < th; j += 2) rect(ctx, tx + 7 - Math.floor(j / 3), 124 - th + j, 2 + Math.floor(j / 3) * 2, 2, seed % 2 ? '#2e6b3a' : '#357a40');
    }
    rect(ctx, 0, 124, W, 20, '#5aa84f'); rect(ctx, 0, 124, W, 1, '#7fd06a');
  }
  function drawBackground(cx) {
    rect(ctx, 0, 0, W, H, '#15151c');
    if (LV.golf) { drawGolfSky(cx); return; }
    const outsideEnd = T(LV.outside) - cx;
    const ciel = LV.ciel;
    if (outsideEnd > 0) {
      rect(ctx, 0, 0, W, 50, ciel.bandes[0]); rect(ctx, 0, 50, W, 50, ciel.bandes[1]); rect(ctx, 0, 100, W, 44, ciel.bandes[2]);
      if (ciel.etoiles) for (let i = 0; i < 26; i++) if ((i + Math.floor(G.clock * 2)) % 7) rect(ctx, (i * 97 + 13) % W, (i * 23 + 5) % 60, 1, 1, '#fff6d8');
      const par = Math.round(cx * 0.4);
      for (let rep = 0; rep < 2; rep++) {
        BUILDINGS.forEach(([bx, bw, bh], k) => {
          const x = bx + rep * 360 - par;
          rect(ctx, x, GROUND_Y - bh, bw, bh, ciel.bat[k % ciel.bat.length]);
          rect(ctx, x, GROUND_Y - bh, bw, 2, ciel.toit);
          for (let wy = GROUND_Y - bh + 8; wy < GROUND_Y - 10; wy += 12) for (let wx = x + 5; wx < x + bw - 6; wx += 10) {
            if (!ciel.etoiles || (wx * 7 + wy * 3) % 5 < 3) rect(ctx, wx, wy, 4, 5, ciel.fen);
          }
        });
      }
      for (let i = 0; i < 40; i++) {
        const sx = ((i * 73 + Math.sin(G.clock + i) * 10 + G.clock * 8) % (W + 20) + W + 20) % (W + 20) - 10;
        const sy = (i * 37 + G.clock * (18 + (i % 5) * 4)) % (GROUND_Y + 10) - 5;
        if (sx < outsideEnd) rect(ctx, Math.round(sx), Math.round(sy), i % 3 ? 1 : 2, i % 3 ? 1 : 2, ciel.neige);
      }
    }
    for (const s of SECTIONS) {
      const x0 = T(s.x0) - cx, x1 = T(s.x1) - cx;
      if (x1 < 0 || x0 > W) continue;
      const x = Math.max(0, x0), w = Math.min(W, x1) - x;
      ctx.save(); ctx.beginPath(); ctx.rect(x, 0, w, GROUND_Y); ctx.clip();
      rect(ctx, x, 0, w, GROUND_Y, s.mur);
      if (s.briques) for (let by = 12; by < 108; by += 6) {
        rect(ctx, x, by, w, 1, '#8a5238');
        for (let bx = Math.floor((cx + x) / 12) * 12 + ((by / 6) % 2 ? 6 : 0); bx < cx + x + w; bx += 12) rect(ctx, bx - cx, by, 1, 6, '#8a5238');
      }
      if (s.neon) for (let gx = Math.floor((cx + x) / 24) * 24; gx < cx + x + w; gx += 24) rect(ctx, gx - cx, 14, 1, 94, '#3a3270');
      if (s.marbre) for (let mx = Math.floor((cx + x) / 40) * 40; mx < cx + x + w; mx += 40) rect(ctx, mx - cx, 10, 3, 98, '#3a3a40');
      rect(ctx, x, 0, w, 10, s.lambris);
      rect(ctx, x, 108, w, 2, '#00000033');
      rect(ctx, x, 110, w, 34, s.lambris);
      if (s.rayures) for (let rx = Math.floor((cx + x) / 16) * 16; rx < cx + x + w + 16; rx += 16) for (let k = 0; k < 8; k++) rect(ctx, rx - cx + k, 110 + k * 4, 6, 4, '#1d1d1d');
      if (s.neon) { rect(ctx, x, 112, w, 1, '#ff4d8d'); rect(ctx, x, 140, w, 1, '#ff4d8d'); }
      rect(ctx, x, 110, w, 2, '#ffffff40');
      const first = Math.ceil((cx + x) / 80) * 80;
      for (let lx = first; lx < cx + x + w; lx += 80) rect(ctx, lx - cx, 10, 26, 3, s.neon ? '#ff4d8d' : '#fffbe6');
      ctx.restore();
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
        case 'camion': {
          const y = GROUND_Y - 50;
          rect(ctx, x - 1, y - 1, 70, 42, OUT); rect(ctx, x, y, 52, 40, '#f4ead5'); rect(ctx, x, y + 34, 52, 6, '#c9a227');
          drawText('PINOTTES', x + 26, y + 4, '#7d1820', { align: 'center' });
          drawText('ROYALES', x + 26, y + 14, '#7d1820', { align: 'center' });
          drawText('FRAÎCHEUR', x + 26, y + 24, '#2e4d2e', { align: 'center' });
          rect(ctx, x + 52, y + 10, 16, 30, '#c0392b'); rect(ctx, x + 55, y + 13, 10, 10, '#9fd3ea');
          for (const wx of [x + 10, x + 56]) { rect(ctx, wx - 1, y + 37, 12, 12, OUT); rect(ctx, wx, y + 38, 10, 10, '#333'); rect(ctx, wx + 3, y + 41, 4, 4, '#aaa'); }
          break;
        }
        case 'usine': {
          const top = 30;
          rect(ctx, x + 70, 4, 10, top, '#5a4f60'); rect(ctx, x + 68, 2, 14, 4, '#3d3545');
          for (let i = 0; i < 4; i++) { const k = (G.clock * 10 + i * 9) % 36; rect(ctx, x + 72 + Math.round(Math.sin(G.clock + i) * 3) - Math.floor(k / 6), 2 - k, 4 + Math.floor(k / 6), 4, '#b8a9c0'); }
          rect(ctx, x, top, 112, GROUND_Y - top, '#7a7480');
          for (let i = 0; i < 4; i++) { rect(ctx, x + i * 28, top - 10, 28, 10, '#5d5765'); rect(ctx, x + i * 28 + 2, top - 8, 12, 8, '#f7d774'); }
          rect(ctx, x + 8, top + 12, 96, 26, '#1f3a2a'); rect(ctx, x + 6, top + 10, 100, 2, '#c9a227'); rect(ctx, x + 6, top + 38, 100, 2, '#c9a227');
          drawText('USINE', x + 56, top + 13, '#f2c94c', { align: 'center' });
          drawText('PINOTTES ROYALES', x + 56, top + 25, '#f2c94c', { align: 'center' });
          for (let i = 0; i < 3; i++) { rect(ctx, x + 10 + i * 34, top + 48, 22, 18, '#3d3545'); rect(ctx, x + 12 + i * 34, top + 50, 18, 14, '#f7d774'); }
          rect(ctx, x + 40, GROUND_Y - 40, 32, 40, '#3b3340'); for (let yy = GROUND_Y - 38; yy < GROUND_Y; yy += 4) rect(ctx, x + 40, yy, 32, 1, '#2a242e');
          if (G.newSign) {
            rect(ctx, x - 1, top + 70, 114, 26, '#c0392b'); rect(ctx, x, top + 71, 112, 24, '#fff7d6');
            drawText('SOUS NOUVELLE', x + 56, top + 72, '#c0392b', { align: 'center' });
            drawText('DIRECTION : SIMON', x + 56, top + 83, '#c0392b', { align: 'center' });
          }
          break;
        }
        case 'cuve':
          rect(ctx, x - 1, 39, 62, 106, OUT); rect(ctx, x, 40, 60, 104, '#b9c2cb'); rect(ctx, x + 2, 40, 5, 104, '#dfe6ee'); rect(ctx, x + 53, 40, 5, 104, '#97a1ab');
          rect(ctx, x + 5, 62, 50, 22, '#1d1d1d'); drawText('PINOTTES', x + 30, 63, '#f4c430', { align: 'center' }); drawText('EN VRAC', x + 30, 73, '#f4c430', { align: 'center' });
          rect(ctx, x + 22, 92, 16, 10, '#6b6b6b'); rect(ctx, x + 25, 95, 10, 4, Math.floor(G.clock * 2) % 2 ? '#9bb54a' : '#5d7a24');
          break;
        case 'etagere':
          for (let k = 0; k < 3; k++) {
            const yy = 40 + k * 34;
            rect(ctx, x, yy, 64, 3, '#2f5d8a');
            for (let j = 0; j < 4; j++) if ((j + k) % 3 !== 2) { rect(ctx, x + 3 + j * 15, yy - 13, 13, 13, '#8c6234'); rect(ctx, x + 4 + j * 15, yy - 12, 11, 11, '#b9864a'); rect(ctx, x + 6 + j * 15, yy - 8, 7, 3, '#e8d7b0'); }
          }
          rect(ctx, x, 20, 3, GROUND_Y - 20, '#f07f1a'); rect(ctx, x + 61, 20, 3, GROUND_Y - 20, '#f07f1a');
          break;
        case 'ecran':
          rect(ctx, x - 1, d.y - 1, 54, 36, '#111'); rect(ctx, x, d.y, 52, 34, '#123');
          rect(ctx, x + 3, d.y + 3, 40, 9, '#18e0c8'); drawText(d.txt, x + 4, d.y + 2, '#123');
          rect(ctx, x + 9, d.y + 15, 40, 9, '#ff4d8d'); drawText('...', x + 12, d.y + 14, '#fff');
          if (Math.floor(G.clock * 2) % 2) rect(ctx, x + 4, d.y + 27, 4, 4, '#18e0c8');
          rect(ctx, x + 22, d.y + 35, 8, 6, '#333');
          break;
        case 'serveurs':
          for (let k = 0; k < 2; k++) {
            const sx = x + k * 26;
            rect(ctx, sx - 1, GROUND_Y - 81, 24, 81, '#111'); rect(ctx, sx, GROUND_Y - 80, 22, 80, '#2a2a33');
            for (let yy = GROUND_Y - 76; yy < GROUND_Y - 4; yy += 8) {
              rect(ctx, sx + 2, yy, 18, 5, '#3a3a46');
              rect(ctx, sx + 4, yy + 2, 2, 1, (Math.floor(G.clock * 6 + yy + k) % 3) ? '#18e0c8' : '#ff4d8d');
            }
          }
          break;
        case 'ascenseur':
          rect(ctx, x - 2, GROUND_Y - 58, 44, 58, '#c9a227'); rect(ctx, x, GROUND_Y - 54, 40, 54, '#9aa3ad');
          rect(ctx, x + 19, GROUND_Y - 54, 2, 54, '#6c7782');
          rect(ctx, x + 12, GROUND_Y - 70, 16, 10, '#111'); drawText('99', x + 20, GROUND_Y - 71, '#ff5050', { align: 'center' });
          break;
        case 'tour': {
          // la tour du siège social : verre bleuté, enseigne, porte tournante
          rect(ctx, x - 1, 0, 114, GROUND_Y, OUT); rect(ctx, x, 0, 112, GROUND_Y, '#5d7f9c');
          for (let wy = 4; wy < GROUND_Y - 50; wy += 12) for (let wx = 6; wx < 108; wx += 14) {
            rect(ctx, x + wx, wy, 10, 8, (wx + wy) % 3 ? '#a9d3ec' : '#d8eef9'); rect(ctx, x + wx, wy, 2, 8, '#ffffff55');
          }
          rect(ctx, x + 6, GROUND_Y - 62, 100, 22, '#1f3a2a'); rect(ctx, x + 4, GROUND_Y - 64, 104, 2, '#c9a227');
          drawText('PINOTTES ROYALES', x + 56, GROUND_Y - 63, '#f2c94c', { align: 'center' });
          drawText('SIÈGE SOCIAL', x + 56, GROUND_Y - 52, '#ffffff', { align: 'center' });
          rect(ctx, x + 34, GROUND_Y - 36, 44, 36, '#3b4a57'); rect(ctx, x + 37, GROUND_Y - 33, 38, 33, '#9fd3ea');
          const k = Math.floor(G.clock * 3) % 3;
          rect(ctx, x + 40 + k * 11, GROUND_Y - 33, 2, 33, '#3b4a57'); rect(ctx, x + 55, GROUND_Y - 33, 2, 33, '#3b4a57');
          break;
        }
        case 'tableau': {
          // tableau blanc : le fameux XML
          rect(ctx, x - 1, d.y - 1, 70, 52, '#555'); rect(ctx, x, d.y, 68, 50, '#ffffff');
          drawText('<CLIENT>', x + 3, d.y + 1, '#1f3a8a');
          drawText('<NOM>BOB', x + 9, d.y + 11, '#1f3a8a');
          drawText('</CLIENT>', x + 3, d.y + 21, '#1f3a8a');
          drawText('???', x + 3, d.y + 33, '#c0392b');
          rect(ctx, x + 56, d.y + 12, 9, 1, '#c0392b'); rect(ctx, x + 56, d.y + 20, 9, 1, '#c0392b'); rect(ctx, x + 56, d.y + 12, 1, 9, '#c0392b'); rect(ctx, x + 64, d.y + 12, 1, 9, '#c0392b');
          rect(ctx, x + 2, d.y + 50, 64, 3, '#9aa3ad'); rect(ctx, x + 8, d.y + 49, 6, 2, '#2e86c1'); rect(ctx, x + 16, d.y + 49, 6, 2, '#c0392b');
          break;
        }
        case 'imprimante': {
          const y = GROUND_Y - 30;
          rect(ctx, x - 1, y - 1, 34, 31, OUT); rect(ctx, x, y, 32, 30, '#d5d8dc'); rect(ctx, x, y, 32, 6, '#aab0b6');
          rect(ctx, x + 4, y - 6, 24, 6, '#ffffff'); rect(ctx, x + 6, y + 10, 20, 3, '#333');
          rect(ctx, x + 24, y + 18, 4, 3, Math.floor(G.clock * 3) % 2 ? '#ff4040' : '#5a1010');
          drawText('BOURRAGE', x + 16, y - 18, '#c0392b', { align: 'center', shadow: '#fff' });
          break;
        }
        case 'disco': {
          // boule disco de la salle 4B (Milhouse l'a apportée « pour les réunions »)
          rect(ctx, x + 7, 10, 1, d.y - 10, '#555');
          rect(ctx, x + 1, d.y, 14, 14, '#888');
          for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) rect(ctx, x + 1 + i * 2, d.y + j * 2, 2, 2, (i + j + Math.floor(G.clock * 6)) % 3 ? '#cfd8dc' : '#ffffff');
          const b = G.boss;
          if (b && b.kind === 'milhouse' && G.arenaLocked && !b.battu) {
            for (let i = 0; i < 6; i++) {
              const a = G.clock * 1.5 + i;
              rect(ctx, x + 8 + Math.round(Math.cos(a) * (40 + i * 18)), 30 + Math.round(Math.abs(Math.sin(a * 1.3)) * 100), 3, 3, ['#ff4d8d', '#18e0c8', '#ffd36b'][i % 3]);
            }
          }
          break;
        }
        case 'clubhouse': {
          // le pavillon du club de golf
          rect(ctx, x - 1, 38, 138, GROUND_Y - 38, OUT); rect(ctx, x, 40, 136, GROUND_Y - 40, '#efe6d2');
          for (let k = 0; k < 14; k++) rect(ctx, x - 6 + k, 38 - k, 148 - k * 2, 1, '#1f5d3a');
          rect(ctx, x + 14, 44, 108, 24, '#1f5d3a'); rect(ctx, x + 12, 42, 112, 2, '#c9a227');
          drawText('CLUB DE GOLF', x + 68, 45, '#f2c94c', { align: 'center' });
          drawText('LE BOGEY DORÉ', x + 68, 56, '#ffffff', { align: 'center' });
          for (const wx of [8, 30, 92, 114]) { rect(ctx, x + wx, 76, 16, 18, '#6b4423'); rect(ctx, x + wx + 1, 77, 14, 16, '#9fd3ea'); rect(ctx, x + wx + 7, 77, 1, 16, '#6b4423'); }
          rect(ctx, x + 54, GROUND_Y - 46, 28, 46, '#6b4423'); rect(ctx, x + 57, GROUND_Y - 43, 22, 43, '#3b2a1f');
          drawText('DÉPART', x + 68, GROUND_Y - 60, '#1f5d3a', { align: 'center' });
          rect(ctx, x + 84, GROUND_Y - 14, 16, 14, '#6b4423'); rect(ctx, x + 86, GROUND_Y - 24, 3, 10, '#c0c0c0'); rect(ctx, x + 91, GROUND_Y - 26, 3, 12, '#c0c0c0'); rect(ctx, x + 96, GROUND_Y - 22, 3, 8, '#c0c0c0');
          break;
        }
        case 'drapeau': {
          rect(ctx, x + 1, GROUND_Y - 44, 1, 44, '#ffffff'); rect(ctx, x, GROUND_Y - 44, 3, 1, '#ffffff');
          const vent = Math.floor(G.clock * 3) % 2;
          rect(ctx, x + 2, GROUND_Y - 44, 18 - vent, 11, '#d62f2f'); rect(ctx, x + 2, GROUND_Y - 34, 16 - vent, 1, '#9a1f1f');
          drawText(String(d.n), x + 10 - vent, GROUND_Y - 45, '#ffffff', { align: 'center' });
          rect(ctx, x - 2, GROUND_Y - 1, 7, 2, '#111111');
          break;
        }
        case 'arbre':
          rect(ctx, x + 12, GROUND_Y - 24, 6, 24, '#6b4423'); rect(ctx, x + 12, GROUND_Y - 24, 2, 24, '#8a5a34');
          rect(ctx, x - 1, GROUND_Y - 58, 32, 36, '#2e6b2e'); rect(ctx, x + 4, GROUND_Y - 64, 22, 8, '#2e6b2e');
          rect(ctx, x + 2, GROUND_Y - 56, 26, 30, '#3f8f3c'); rect(ctx, x + 6, GROUND_Y - 62, 16, 8, '#3f8f3c');
          rect(ctx, x + 6, GROUND_Y - 52, 6, 4, '#5bbf55'); rect(ctx, x + 16, GROUND_Y - 44, 6, 4, '#5bbf55'); rect(ctx, x + 10, GROUND_Y - 60, 5, 3, '#5bbf55');
          break;
        case 'laveballes':
          rect(ctx, x + 4, GROUND_Y - 22, 2, 22, '#555555'); rect(ctx, x, GROUND_Y - 30, 10, 9, '#2f6fb3'); rect(ctx, x + 2, GROUND_Y - 33, 2, 3, '#333');
          rect(ctx, x + 1, GROUND_Y - 4, 8, 4, '#9aa3ad');
          break;
        case 'voiturette':
          drawVoiturette(x, GROUND_Y, 1, null);
          break;
        case 'cassecroute': {
          const y = GROUND_Y - 56;
          rect(ctx, x - 1, y - 1, 74, 57, OUT); rect(ctx, x, y + 12, 72, 44, '#c99a5b');
          for (let i = 0; i < 9; i++) rect(ctx, x + i * 8, y, 8, 12, i % 2 ? '#ffffff' : '#1f5d3a');
          rect(ctx, x + 6, y + 16, 60, 18, '#3b2a1f'); rect(ctx, x + 8, y + 18, 56, 14, '#ffe9a8');
          drawText('CASSE-CROÛTE', x + 36, y + 19, '#7d1820', { align: 'center' });
          rect(ctx, x + 4, y + 36, 64, 3, '#8a5a34');
          drawText('HOT-DOG 14,99 $', x + 36, y + 40, '#1f3a1f', { align: 'center' });
          break;
        }
        case 'portrait2':
          rect(ctx, x, d.y, 32, 44, '#c9a227'); rect(ctx, x + 3, d.y + 3, 26, 38, '#5d3b2a');
          ctx.drawImage(CRISPO.mA, 0, 0, 22, 28, x + 5, d.y + 6, 22, 28);
          rect(ctx, x + 3, d.y + 34, 26, 7, '#141418');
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
          const topTile = ty === 0 || (MAP[ty - 1][tx] !== '#' && MAP[ty - 1][tx] !== 'Z');
          const img = sec ? (topTile ? sec.haut : sec.bas) : (topTile ? TILE.trottoirHaut : TILE.trottoirBas);
          ctx.drawImage(img, x, y);
          if (ty === ROWS - 1) ctx.drawImage(sec ? sec.bas : TILE.trottoirBas, x, y + TS);
        } else if (ch === 'X') ctx.drawImage(TILE.classeur, x, y);
        else if (ch === 'C') ctx.drawImage(TILE.caisse, x, y);
        else if (ch === 'D') ctx.drawImage(TILE.doc, x, y);
        else if (ch === 'A') ctx.drawImage(G.level === 4 ? TILE.filet : TILE.porte, x, y);
        else if (ch === 'H') ctx.drawImage(TILE.haie, x, y);
        else if (ch === 'Z') ctx.drawImage(TILE.sable, x, y);
        else if (ch === '>' || ch === '<') drawBelt(x, y, ch === '>' ? 1 : -1, ty === 9);
        else if (ch === '-') {
          const lvl2 = G.level === 2;
          ctx.drawImage(lvl2 ? TILE.passerelle : TILE.bureau, x, y);
          const left = MAP[ty][tx - 1] !== '-', right = MAP[ty][tx + 1] !== '-';
          const leg = lvl2 ? '#5b626c' : '#6b4423';
          if (left) rect(ctx, x + 2, y + 5, 2, GROUND_Y - y - 5, leg);
          if (right) rect(ctx, x + 12, y + 5, 2, GROUND_Y - y - 5, leg);
        }
      }
      if (MAP[9][tx] === '.') {
        if (LV.golf) {
          // l'étang : on tombe dedans, PLOUF
          rect(ctx, x, GROUND_Y + 5, TS, H - GROUND_Y - 5, '#2f6fa8');
          rect(ctx, x, GROUND_Y + 5, TS, 2, '#7fc8f8');
          const k = Math.floor(G.clock * 3 + tx) % 4;
          rect(ctx, x + 2 + k * 3, GROUND_Y + 12 + (tx % 3) * 6, 5, 1, '#7fb3db');
        } else {
          rect(ctx, x, GROUND_Y, TS, H - GROUND_Y, '#0d0d12');
          if (MAP[9][tx - 1] === '#') rect(ctx, x, GROUND_Y, 2, H - GROUND_Y, '#2a2a30');
        }
      }
    }
  }

  // Convoyeur : bande qui défile avec des chevrons, rouleaux en dessous
  const CHEVRON = [[0, 0], [1, 1], [2, 2], [1, 3], [0, 4]];
  function drawBelt(x, y, dir, auSol) {
    rect(ctx, x, y, 16, 16, auSol ? '#2b2e33' : '#3d434c');
    rect(ctx, x, y, 16, 6, '#1b1d21');
    const off = Math.floor(((G.clock * 38 * dir) % 8 + 8) % 8);
    for (let k = -8; k < 16; k += 8) for (const [cx0, cy0] of CHEVRON) {
      const px = x + k + off + (dir > 0 ? cx0 : 2 - cx0);
      if (px >= x && px < x + 16) rect(ctx, px, y + cy0, 1, 1, '#f4c430');
    }
    rect(ctx, x, y + 5, 16, 1, '#9aa3ad');
    rect(ctx, x + 3, y + 8, 4, 4, '#6c7782'); rect(ctx, x + 11, y + 8, 4, 4, '#6c7782');
    rect(ctx, x + 4, y + 9, 2, 2, '#2b2e33'); rect(ctx, x + 12, y + 9, 2, 2, '#2b2e33');
  }
  // Voiturette de golf (ouverte), avec son conducteur : yb = le bas des roues, face = sens de la marche
  function drawVoiturette(x, yb, face, occupant) {
    x = Math.round(x); yb = Math.round(yb);
    ctx.save();
    ctx.translate(face < 0 ? x + 30 : x, 0); ctx.scale(face < 0 ? -1 : 1, 1);
    rect(ctx, 1, yb - 27, 5, 16, '#2c3e50'); rect(ctx, 2, yb - 26, 3, 14, '#34495e');
    if (occupant) ctx.drawImage(occupant, 0, 0, occupant.width, 18, 4, yb - 30, occupant.width, 18);
    rect(ctx, 22, yb - 24, 2, 12, '#9aa3ad'); rect(ctx, 21, yb - 25, 4, 2, '#bfe6ff');
    rect(ctx, -1, yb - 15, 32, 10, OUT); rect(ctx, 0, yb - 14, 30, 8, '#f4f4f4'); rect(ctx, 0, yb - 10, 30, 2, '#1f5d3a');
    rect(ctx, 24, yb - 16, 7, 4, '#f4f4f4'); rect(ctx, 28, yb - 13, 3, 2, '#ffd36b');
    for (const wx of [3, 21]) { rect(ctx, wx - 1, yb - 7, 8, 7, OUT); rect(ctx, wx, yb - 6, 6, 6, '#222'); rect(ctx, wx + 2, yb - 4, 2, 2, '#9aa3ad'); }
    ctx.restore();
  }
  function drawCheckpoint(cx) {
    const x = Math.round(G.cp.x - cx);
    if (x < -80 || x > W + 80) return;
    rect(ctx, x - 40, GROUND_Y - 76, 96, 13, '#333'); rect(ctx, x - 39, GROUND_Y - 75, 94, 11, '#fff7d6');
    drawText('PRENEZ UN NUMÉRO', x + 8, GROUND_Y - 76, '#8a1c1c', { align: 'center' });
    rect(ctx, x + 6, GROUND_Y - 40, 3, 40, '#555');
    rect(ctx, x - 1, GROUND_Y - 53, 18, 16, OUT); rect(ctx, x, GROUND_Y - 52, 16, 14, '#d62f2f');
    rect(ctx, x + 2, GROUND_Y - 50, 12, 6, '#111');
    if (G.cp.on) drawText(String(LV.cpNum), x + 8, GROUND_Y - 52, '#ff5050', { align: 'center' });
    else if (Math.floor(G.clock * 2) % 2) drawText('--', x + 8, GROUND_Y - 52, '#ff5050', { align: 'center' });
    rect(ctx, x + 4, GROUND_Y - 38, 8, 5, '#ffffff');
  }

  function drawGate(cx) {
    const gt = G.gate;
    const x = Math.round(T(gt.col) - cx) - 62, y = 64;
    if (x < -80 || x > W + 10) return;
    if (LV.golf) {
      // le groupe lent, sur le vert, de l'autre côté du filet
      const gx = Math.round(T(gt.col) - cx);
      const golfeurs = ['golfeur', 'golfeur2', 'golfeuse', 'golfeur'];
      golfeurs.forEach((k, i) => {
        const img = AGENTS[k].A, ex = gx + 20 + i * 17, ey = GROUND_Y - 25;
        drawSprite(img, ex, ey, i % 2 === 1);
        if (i === 1) {
          // celui qui putte (ou qui fait semblant)
          const sw = Math.round(Math.sin(G.clock * 1.5) * 2);
          rect(ctx, ex - 2 + sw, ey + 14, 1, 11, '#c0c0c0'); rect(ctx, ex - 4 + sw, ey + 24, 4, 1, '#c0c0c0');
          rect(ctx, ex - 9, GROUND_Y - 2, 3, 2, '#ffffff');
        }
        if (i === 3 && Math.floor(G.clock * 0.7) % 3 === 0) drawText('...', ex + 8, ey - 10, '#ffffff', { align: 'center', shadow: '#000' });
      });
      rect(ctx, x - 1, y - 1, 60, 30, '#111'); rect(ctx, x, y, 58, 28, '#fff7d6');
      drawText('ILS PUTTENT', x + 29, y, '#1f5d3a', { align: 'center' });
      rect(ctx, x + 4, y + 11, 50, 5, '#555'); rect(ctx, x + 5, y + 12, Math.round(48 * gt.pct / 100), 3, '#3c8d40');
      drawText(Math.floor(gt.pct) + ' %', x + 29, y + 16, '#111', { align: 'center' });
      if (Math.abs(G.player.x - T(gt.col)) < 120 && Math.floor(G.clock * 2) % 2) drawText('X : LES PRESSER', x + 29, y + 30, '#ffffff', { align: 'center', shadow: '#000' });
      return;
    }
    rect(ctx, x - 1, y - 1, 60, 30, '#111'); rect(ctx, x, y, 58, 28, '#fff7d6');
    drawText('APPROBATION', x + 29, y, '#7d1820', { align: 'center' });
    rect(ctx, x + 4, y + 11, 50, 5, '#555'); rect(ctx, x + 5, y + 12, Math.round(48 * gt.pct / 100), 3, '#3c8d40');
    drawText(Math.floor(gt.pct) + ' %', x + 29, y + 16, '#111', { align: 'center' });
    if (Math.abs(G.player.x - T(gt.col)) < 120 && Math.floor(G.clock * 2) % 2) drawText('X : ACCÉLÉRER', x + 29, y + 30, '#ffffff', { align: 'center', shadow: '#000' });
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
      else if (e.type === 'drone') drawSprite(Math.floor(e.anim * 16) % 2 ? DRONE.A : DRONE.B, x - 2, e.y - 2, e.face < 0);
      else if (e.type === 'courriel') drawSprite(Math.floor(e.anim * 10) % 2 ? COURRIEL.A : COURRIEL.B, x - 1, e.y - 2, e.face < 0);
      else if (e.type === 'robot') drawSprite(e.onGround ? ROBOT.A : ROBOT.B, x - 2, e.y - 1, e.face < 0);
      else if (e.type === 'bernache') drawSprite(e.onGround && Math.floor(e.anim * 4) % 2 ? BERNACHE.A : BERNACHE.B, x - 3, e.y - 3, e.face < 0);
      else if (e.type === 'voiturette') {
        drawVoiturette(x - 4, e.y + e.h, e.face, AGENTS[e.pal].A);
        if (e.charge && Math.floor(G.clock * 6) % 2) { rect(ctx, Math.round(x + 11 - e.face * 20), Math.round(e.y + 12), 4, 1, '#c9c9c9'); rect(ctx, Math.round(x + 11 - e.face * 24), Math.round(e.y + 16), 5, 1, '#c9c9c9'); }
      }
      else {
        const set = AGENTS[e.pal];
        const walking = (e.type === 'agent' || e.type === 'cariste') && Math.floor(e.anim * (e.charge ? 12 : 6)) % 2;
        if (e.type === 'chaise') {
          // collègue assis sur sa chaise à roulettes : le dossier derrière lui, les roulettes en dessous
          const bx = e.face > 0 ? x - 6 : x + 12;
          rect(ctx, Math.round(bx), Math.round(e.y + 2), 6, 14, '#2c3e50'); rect(ctx, Math.round(bx + 1), Math.round(e.y + 3), 4, 12, '#34495e');
          rect(ctx, Math.round(x - 4), Math.round(e.y + 14), 20, 3, '#2c3e50'); rect(ctx, Math.round(x + 5), Math.round(e.y + 17), 2, 3, '#555');
          rect(ctx, Math.round(x - 2), Math.round(e.y + 20), 16, 1, '#555');
          const r = Math.floor(G.clock * 12) % 2;
          rect(ctx, Math.round(x - 3 + r), Math.round(e.y + 20), 3, 2, '#111'); rect(ctx, Math.round(x + 11 - r), Math.round(e.y + 20), 3, 2, '#111');
          ctx.save(); ctx.beginPath(); ctx.rect(Math.round(x - 6), Math.round(e.y - 6), 26, 22); ctx.clip();
          drawSprite(set.A, x - 3, e.y - 3, e.face < 0);
          ctx.restore();
          if (e.charge && Math.floor(G.clock * 6) % 2) { rect(ctx, Math.round(x - e.face * 10), Math.round(e.y + 12), 4, 1, '#c9c9c9'); rect(ctx, Math.round(x - e.face * 14), Math.round(e.y + 16), 5, 1, '#c9c9c9'); }
          continue;
        }
        drawSprite(walking ? set.B : set.A, x - 3, e.y - 3, e.face < 0);
        if (e.type === 'cariste') {
          // transpalette poussé devant lui
          const fx = e.face > 0 ? x + 11 : x - 13;
          rect(ctx, Math.round(fx), Math.round(e.y + 19), 14, 2, '#c0392b'); rect(ctx, Math.round(e.face > 0 ? fx : fx + 12), Math.round(e.y + 8), 2, 12, '#333');
          rect(ctx, Math.round(fx + 2), Math.round(e.y + 21), 2, 2, '#111'); rect(ctx, Math.round(fx + 10), Math.round(e.y + 21), 2, 2, '#111');
          if (e.charge && Math.floor(G.clock * 6) % 2) rect(ctx, Math.round(x + 4), Math.round(e.y - 5), 4, 2, '#ff7f1a');
        }
        if (e.type === 'frappeur') {
          // le bâton : levé pendant l'élan, au sol le reste du temps
          const hx = Math.round(e.face > 0 ? x + 10 : x + 1);
          if (e.throwT > 0) { for (let i = 0; i < 9; i++) rect(ctx, hx + e.face * Math.round(i * 0.6), Math.round(e.y + 12 - i), 1, 1, '#c0c0c0'); rect(ctx, hx + e.face * 5 - 1, Math.round(e.y + 2), 3, 2, '#333'); }
          else { rect(ctx, hx, Math.round(e.y + 12), 1, 10, '#c0c0c0'); rect(ctx, e.face > 0 ? hx : hx - 2, Math.round(e.y + 21), 3, 2, '#333'); }
        }
        if (e.type === 'chef' || e.type === 'sondeuse' || e.type === 'gp') {
          const hx = e.face > 0 ? x + 11 : x - 5;
          if (e.throwT > 0) ctx.drawImage(e.type === 'sondeuse' ? IMG.sondage : e.type === 'gp' ? IMG.billet : IMG.papier, Math.round(hx), Math.round(e.y + 2));
          else { rect(ctx, Math.round(hx + 1), Math.round(e.y + 12), 7, 9, '#8d6e63'); rect(ctx, Math.round(hx + 2), Math.round(e.y + 13), 5, 7, '#ffffff'); }
        }
      }
    }
  }
  function crispoImg(c, walkRate) {
    const walk = Math.abs(c.vx) > 1 && Math.floor(c.anim * walkRate) % 2;
    if (c.kind === 'president') return walk ? CRISPO.mB : CRISPO.mA;
    if (c.laugh > 0) return walk || Math.floor(G.clock * 8) % 2 ? CRISPO.rB : CRISPO.rA;
    return walk ? CRISPO.B : CRISPO.A;
  }
  function drawNpc(cx) {
    const n = G.npc;
    if (!n) return;
    if (n.kind === 'marshal') { drawMarshal(n, n.x - cx, n.cart); return; }
    if (n.kind === 'prepose') { const set = AGENTS.prepose; drawSprite(Math.abs(n.vx) > 1 && Math.floor(n.anim * 6) % 2 ? set.B : set.A, n.x - cx - 3, n.y - 3, n.face < 0); return; }
    drawSprite(crispoImg(n, 10), n.x - cx - 3, n.y - 2, n.face < 0);
  }
  // Le Marshal, à pied ou en voiturette (pour la scène, le combat et le stationnement)
  function drawMarshal(m, x, enVoiturette) {
    const rit = m.laugh > 0 && Math.floor(G.clock * 8) % 2;
    const fache = m.kind === 'marshal' && m.max && m.hp <= m.max / 2 && !m.battu;
    const walk = Math.abs(m.vx) > 1 && Math.floor(m.anim * 6) % 2;
    let img = MARSHAL[(fache ? 'f' : '') + (rit ? 'r' : '') + (walk && !enVoiturette ? 'B' : 'A')];
    if (m.inv > 0 && Math.floor(G.clock * 20) % 2) img = MARSHAL.flash;
    if (enVoiturette) { drawVoiturette(x - 7, m.y + m.h, m.face, img); return; }
    drawSprite(img, x - 2, m.y - 2, m.face < 0);
  }
  function drawBoss(cx) {
    const b = G.boss;
    if (!b) return;
    const x = b.x - cx;
    if (x < -40 || x > W + 40) return;
    if (b.kind === 'marshal') { drawMarshal(b, x, b.cart); return; }
    if (b.kind === 'milhouse') {
      let img;
      if (b.inv > 0 && Math.floor(G.clock * 20) % 2) img = MILHOUSE.flash;
      else {
        const fache = b.tetu || b.hp <= b.max / 2;
        const pas = b.dance ? Math.floor(b.anim * 6) % 2 : Math.abs(b.vx) > 1 && Math.floor(b.anim * 6) % 2;
        img = fache ? (pas ? MILHOUSE.fB : MILHOUSE.fA) : (pas ? MILHOUSE.B : MILHOUSE.A);
      }
      const bob = b.dance && b.onGround ? (Math.floor(b.anim * 6) % 2) : 0;
      if (b.state === 'releve' && b.t < 2.0) {
        // étendu par terre... mais pas pour longtemps
        ctx.save(); ctx.translate(Math.round(x + 8), Math.round(b.y + b.h - 10)); ctx.rotate((b.face > 0 ? 1 : -1) * Math.PI / 2);
        ctx.drawImage(img, -Math.floor(img.width / 2), -img.height); ctx.restore();
        return;
      }
      drawSprite(img, x - 2, b.y - 2 + bob, b.face < 0);
      if (b.dance) {
        // le bras levé du disco, qui alterne
        const up = Math.floor(b.anim * 3) % 2;
        const sx = Math.round(b.face > 0 ? x + 15 : x - 1), sy = Math.round(b.y + 15 + bob);
        const dir = b.face > 0 ? 1 : -1;
        for (let i = 0; i < 5; i++) rect(ctx, sx + dir * i, sy - (up ? i * 2 : i), 2, 2, '#f0c19e');
        rect(ctx, sx + dir * 5, sy - (up ? 11 : 6), 2, 2, '#f0c19e');
      }
      return;
    }
    if (b.kind !== 'rejean') {
      const img = b.inv > 0 && Math.floor(G.clock * 20) % 2 ? (b.kind === 'president' ? CRISPO.mflash : CRISPO.flash) : crispoImg(b, Math.abs(b.vx) > 120 ? 12 : 6);
      drawSprite(img, x - 3, b.y - 2, b.face < 0);
      return;
    }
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
    if (!p.onGround && (G.state === 'jeu' || G.state === 'victoire' || G.state === 'victoire2' || G.state === 'victoire4')) img = set.saut;
    else if (p.throwAnim > 0) img = set.lance;
    else if (Math.abs(p.vx) > 8) img = [set.marcheA, set.repos, set.marcheB, set.repos][Math.floor(p.anim * 10) % 4];
    else img = set.repos;
    const x = p.x - cx;
    drawSprite(img, x - 4, p.y - 3, p.face < 0);
    if (p.holdBag) ctx.drawImage(IMG.sac, Math.round(p.face > 0 ? x + 9 : x - 7), Math.round(p.y + 10));
  }
  function drawProjectiles(cx) {
    for (const s of G.shots) drawSprite(IMG.peanut, s.x - cx - 1, s.y - 1, Math.floor(G.clock * 16) % 2 === 0);
    for (const h of G.hostile) {
      if (h.kind === 'ha') drawText('HA', h.x - cx, h.y - 2, '#ff4d5e', { shadow: '#000' });
      else if (h.kind === 'note') drawText('♪', h.x - cx, h.y - 2, ['#ff4d8d', '#18e0c8', '#ffd36b'][Math.abs(Math.floor(h.x / 7)) % 3], { shadow: '#000' });
      else if (h.kind === 'balise') drawText('</>', h.x - cx, h.y - 2, '#c0392b', { shadow: '#fff' });
      else if (h.kind === 'balle') { rect(ctx, Math.round(h.x - cx) - 1, Math.round(h.y) - 1, 6, 6, '#222'); rect(ctx, Math.round(h.x - cx), Math.round(h.y), 4, 4, '#ffffff'); rect(ctx, Math.round(h.x - cx) + 1, Math.round(h.y) + 1, 1, 1, '#c8c8c8'); }
      else if (h.kind === 'goutte') { rect(ctx, Math.round(h.x - cx), Math.round(h.y), 3, 5, '#2f6fb3'); rect(ctx, Math.round(h.x - cx) + 1, Math.round(h.y) + 1, 1, 2, '#bfe6ff'); }
      else if (h.kind === 'billet') drawSprite(IMG.billet, h.x - cx - 1, h.y - 1, Math.floor(G.clock * 10) % 2 === 0);
      else if (h.kind === 'enveloppe') ctx.drawImage(IMG.enveloppe, Math.round(h.x - cx - 1), Math.round(h.y - 1));
      else if (h.kind === 'sondage') ctx.drawImage(IMG.sondage, Math.round(h.x - cx - 1), Math.round(h.y - 1));
      else drawSprite(h.kind === 'pourrie' ? IMG.pourrie : IMG.papier, h.x - cx - 1, h.y - 1, Math.floor(G.clock * 10) % 2 === 0);
    }
    if (G.cheque) ctx.drawImage(IMG.cheque, Math.round(G.cheque.x - cx - 7), Math.round(G.cheque.y));
    if (G.golfBall) { rect(ctx, Math.round(G.golfBall.x - cx) - 2, Math.round(G.golfBall.y) - 2, 5, 5, '#222'); rect(ctx, Math.round(G.golfBall.x - cx) - 1, Math.round(G.golfBall.y) - 1, 3, 3, '#ffffff'); }
    if (G.cles) ctx.drawImage(IMG.cles, Math.round(G.cles.x - cx - 5), Math.round(G.cles.y));
    if (G.badgeFly && G.badgeFly.x !== undefined) ctx.drawImage(IMG.badge, Math.round(G.badgeFly.x - cx - 4), Math.round(G.badgeFly.y));
    if (G.flyMask) drawSprite(CRISPO.masque, G.flyMask.x - cx, G.flyMask.y, Math.floor(G.flyMask.rot * 6) % 2 === 0);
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
    if (G.gate && !G.gate.open) drawGate(cx);
    drawPickups(cx);
    drawEnemies(cx);
    drawBoss(cx);
    drawNpc(cx);
    drawPlayer(cx);
    drawProjectiles(cx);
    drawParticles(cx);
    for (const e of G.enemies) drawBubble(e, cx);
    if (G.boss) drawBubble(G.boss, cx);
    if (G.npc) drawBubble(G.npc, cx);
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
    drawText('NIV.' + G.level, 228, 0, '#9fe3ff');
    drawText(fmtTime(G.stats.temps), 296, 0, '#ffffff', { align: 'right' });
    drawSpeaker(304, 2);
    const b = G.boss;
    if (G.arenaLocked && b && b.state !== 'attente' && !b.battu && b.state !== 'demasque') {
      drawText(b.kind === 'rejean' ? 'PDG' : b.kind === 'president' ? 'PRÉSIDENT' : b.kind === 'milhouse' ? 'MILHOUSE' : b.kind === 'marshal' ? 'MARSHAL' : 'CRISPO', 112, 15, '#ffffff', { shadow: '#000', align: 'right' });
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
    if (Math.floor(G.clock * 2) % 2 === 0) drawText('APPUIE SUR ENTRÉE POUR JOUER', W / 2, 156, '#ffffff', { align: 'center', shadow: '#000' });
    if (debloque(4)) drawText('TOUCHE 2, 3 OU 4 : ALLER AU NIVEAU 2, 3 OU 4', W / 2, 168, '#9fe3ff', { align: 'center' });
    else if (debloque(3)) drawText('TOUCHE 2 OU 3 : ALLER AU NIVEAU 2 OU 3', W / 2, 168, '#9fe3ff', { align: 'center' });
    else if (niveau2Debloque()) drawText('TOUCHE 2 : ALLER AU NIVEAU 2', W / 2, 168, '#9fe3ff', { align: 'center' });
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
  function drawCertificat() {
    rect(ctx, 0, 0, W, H, 'rgba(0,0,0,0.55)');
    const x = 34, y = 22, w = 252, h = 120;
    rect(ctx, x - 3, y - 3, w + 6, h + 6, '#c9a227'); rect(ctx, x - 1, y - 1, w + 2, h + 2, '#7d5a12'); rect(ctx, x, y, w, h, '#fff7e0');
    drawText('CERTIFICAT DE NOMINATION', W / 2, y + 4, '#7d5a12', { align: 'center' });
    rect(ctx, x + 20, y + 15, w - 40, 1, '#c9a227');
    drawText('SIMON', W / 2, y + 20, '#1f3a6b', { align: 'center', scale: 2 });
    drawText('NOUVEAU PDG DES PINOTTES ROYALES INC.', W / 2, y + 42, '#111', { align: 'center' });
    drawText('AVANTAGES : PINOTTES FRAÎCHES À VIE,', x + 8, y + 58, '#444');
    drawText('BUREAU AVEC FENÊTRE, CHAISE QUI TOURNE.', x + 8, y + 68, '#444');
    rect(ctx, x + w - 140, y + 102, 132, 1, '#111');
    for (let i = 0; i < 40; i++) rect(ctx, x + w - 114 + i * 2, y + 98 - Math.round(Math.abs(Math.sin(i * 0.7)) * 6), 2, 1, '#1f3a8a');
    drawText('CRISPO (EX-GRAND BOSS)', x + w - 74, y + 104, '#555', { align: 'center' });
    rect(ctx, x + 10, y + 88, 22, 22, '#c0392b'); rect(ctx, x + 14, y + 92, 14, 14, '#e74c3c');
    drawText('+ LES CLÉS DE L\'USINE!', W / 2, y + h + 6, '#ffd36b', { align: 'center', shadow: '#000' });
  }
  // Carte d'employé de Simon (niveau 3)
  function drawBadge() {
    rect(ctx, 0, 0, W, H, 'rgba(0,0,0,0.55)');
    const x = 50, y = 26, w = 220, h = 112;
    rect(ctx, x - 2, y - 2, w + 4, h + 4, '#2f6fb3'); rect(ctx, x, y, w, h, '#ffffff');
    rect(ctx, x, y, w, 16, '#1f3a2a');
    drawText("CARTE D'EMPLOYÉ", x + w / 2, y + 2, '#f2c94c', { align: 'center' });
    rect(ctx, x + 8, y + 24, 40, 46, '#9fd3ea');
    const sp = SIMON.rouge.repos;
    ctx.drawImage(sp, 0, 0, sp.width, 22, x + 10, y + 28, sp.width * 2, 44);
    drawText('NOM : SIMON', x + 56, y + 24, '#111');
    drawText('TITRE : ANALYSTE', x + 56, y + 36, '#111');
    drawText('FONCTIONNEL', x + 98, y + 46, '#111');
    drawText('(PAS PDG)', x + 98, y + 56, '#c0392b');
    drawText('ÉQUIPE : TI, 4E ÉTAGE', x + 8, y + 76, '#111');
    drawText("POSTE : À CÔTÉ DE L'IMPRIMANTE", x + 8, y + 88, '#111');
    for (let i = 0; i < 18; i++) rect(ctx, x + 8 + i * 3, y + 101, i % 3 ? 1 : 2, 8, '#111');
    drawText('PINOTTES ROYALES INC.', x + w - 6, y + 100, '#7a7a7a', { align: 'right' });
  }
  // Avis de Crispo : retrait de la garde (niveau 3)
  function drawMemo() {
    rect(ctx, 0, 0, W, H, 'rgba(0,0,0,0.55)');
    const x = 30, y = 20, w = 260, h = 124;
    rect(ctx, x - 2, y - 2, w + 4, h + 4, '#7d1820'); rect(ctx, x, y, w, h, '#fffdf4');
    drawText('NOTE DE SERVICE', W / 2, y + 3, '#7d1820', { align: 'center', scale: 2 });
    rect(ctx, x + 10, y + 22, w - 20, 1, '#7d1820');
    drawText('À : SIMON (ANALYSTE FONCTIONNEL)', x + 8, y + 28, '#111');
    drawText('OBJET : RETRAIT DE TA GARDE', x + 8, y + 40, '#111');
    drawText('TES HEURES PAYÉES POUR SURVEILLER', x + 8, y + 56, '#444');
    drawText('LES SYSTÈMES SONT ABOLIES. LES', x + 8, y + 66, '#444');
    drawText('SYSTÈMES VONT SE SURVEILLER TOUT SEULS.', x + 8, y + 76, '#444');
    drawText('MERCI DE TA COMPRÉHENSION.', x + 8, y + 92, '#444');
    for (let i = 0; i < 30; i++) rect(ctx, x + w - 84 + i * 2, y + 108 - Math.round(Math.abs(Math.sin(i * 0.8)) * 5), 2, 1, '#1f3a8a');
    drawText('CRISPO, PDG', x + w - 54, y + 110, '#555', { align: 'center' });
  }
  // Avis d'infraction du Marshal (niveau 4)
  function drawAvis() {
    rect(ctx, 0, 0, W, H, 'rgba(0,0,0,0.55)');
    const x = 30, y = 18, w = 260, h = 128;
    rect(ctx, x - 2, y - 2, w + 4, h + 4, '#1f5d3a'); rect(ctx, x, y, w, h, '#fffdf4');
    rect(ctx, x, y, w, 20, '#d8f03c');
    drawText("AVIS D'INFRACTION", W / 2, y + 3, '#1f3a1f', { align: 'center', scale: 2 });
    drawText('CLUB DE GOLF LE BOGEY DORÉ', x + 8, y + 24, '#1f5d3a');
    drawText('JOUEUR : SIMON (RETRAITÉ)', x + 8, y + 36, '#111');
    drawText('MOTIFS :', x + 8, y + 50, '#111');
    drawText('- JOUE TROP VITE', x + 14, y + 60, '#444');
    drawText('- SOUPIRE TROP FORT', x + 14, y + 70, '#444');
    drawText("- A L'AIR BOUGON", x + 14, y + 80, '#444');
    drawText('SANCTION : LAISSER PASSER TOUT LE MONDE.', x + 8, y + 94, '#c0392b');
    for (let i = 0; i < 30; i++) rect(ctx, x + w - 84 + i * 2, y + 112 - Math.round(Math.abs(Math.sin(i * 0.8)) * 5), 2, 1, '#1f3a8a');
    drawText('GAÉTAN, MARSHAL', x + w - 54, y + 114, '#555', { align: 'center' });
  }
  // Épilogue du niveau 4 : le stationnement du club, en rénovation
  function drawStationnement() {
    const p = G.player, f = G.fin;
    rect(ctx, 0, 0, W, 50, '#ffb07a'); rect(ctx, 0, 50, W, 30, '#ffd1a1'); rect(ctx, 0, 80, W, 42, '#ffe8c8');
    // le pavillon du club, au loin
    rect(ctx, 14, 52, 120, 70, '#efe6d2'); for (let k = 0; k < 10; k++) rect(ctx, 10 + k, 52 - k, 128 - k * 2, 1, '#1f5d3a');
    rect(ctx, 30, 58, 88, 18, '#1f5d3a'); drawText('LE BOGEY DORÉ', 74, 61, '#f2c94c', { align: 'center' });
    for (const wx of [24, 50, 86, 108]) { rect(ctx, wx, 84, 12, 14, '#9fd3ea'); rect(ctx, wx + 5, 84, 1, 14, '#6b4423'); }
    for (let i = 0; i < 5; i++) { const tx = 150 + i * 36; for (let j = 0; j < 30; j += 2) rect(ctx, tx + 8 - Math.floor(j / 3), 92 + j, 2 + Math.floor(j / 3) * 2, 2, i % 2 ? '#2e6b3a' : '#357a40'); }
    // l'asphalte : le vieux à gauche, le neuf à droite... un pixel plus haut (moins d'un pouce!)
    rect(ctx, 0, 122, MARCHE_X, H - 122, '#5a5a62');
    rect(ctx, MARCHE_X, 121, W - MARCHE_X, H - 121, '#34343c');
    rect(ctx, MARCHE_X, 121, 1, H - 121, '#1d1d22');
    for (let lx = 10; lx < W; lx += 52) rect(ctx, lx, 136, 2, 30, '#f4f4f4');
    for (let i = 0; i < 12; i++) rect(ctx, (i * 29) % W, 128 + (i * 11) % 40, 2, 1, '#6a6a72');
    // cônes, panneau et auto de Simon
    for (const cx0 of [MARCHE_X - 24, MARCHE_X + 20]) {
      rect(ctx, cx0 + 3, 110, 2, 3, '#ff7a1a'); rect(ctx, cx0 + 2, 113, 4, 3, '#ffffff'); rect(ctx, cx0 + 1, 116, 6, 3, '#ff7a1a'); rect(ctx, cx0, 119, 8, 3, '#e0601a');
    }
    rect(ctx, MARCHE_X + 44, 76, 2, 46, '#555');
    rect(ctx, MARCHE_X + 6, 60, 80, 22, '#333'); rect(ctx, MARCHE_X + 7, 61, 78, 20, '#ffd23f');
    drawText('STATIONNEMENT', MARCHE_X + 46, 61, '#222', { align: 'center' });
    drawText('EN RÉNOVATION', MARCHE_X + 46, 71, '#222', { align: 'center' });
    const ax = 252, ay = 96;
    rect(ctx, ax, ay + 6, 56, 16, '#c0392b'); rect(ctx, ax + 10, ay - 4, 34, 12, '#c0392b'); rect(ctx, ax + 13, ay - 2, 12, 8, '#9fd3ea'); rect(ctx, ax + 28, ay - 2, 13, 8, '#9fd3ea');
    rect(ctx, ax + 52, ay + 10, 4, 3, '#ffd36b');
    for (const wx of [ax + 6, ax + 40]) { rect(ctx, wx, ay + 18, 10, 8, '#111'); rect(ctx, wx + 3, ay + 20, 4, 4, '#888'); }
    // la loupe sur la dénivellation
    if (G.t > 4.6 && f && f.chute < 0) {
      const lx = MARCHE_X - 44, ly = 140;
      rect(ctx, lx - 1, ly - 1, 86, 26, '#111'); rect(ctx, lx, ly, 84, 24, '#ffffff');
      drawText('DÉNIVELLATION', lx + 42, ly, '#c0392b', { align: 'center' });
      drawText('0,8 PO', lx + 42, ly + 11, '#111', { align: 'center' });
      rect(ctx, MARCHE_X - 1, 124, 1, ly - 124, '#ffffff');
      rect(ctx, MARCHE_X - 3, 124, 5, 1, '#ffffff');
    }
    // Simon : il marche, il accroche la marche... et il tombe de tout son long
    if (p) {
      const set = SIMON[p.look] || SIMON.normal;
      if (f && f.chute >= 0) {
        const a = Math.min(1, f.chute / 0.35) * Math.PI / 2;
        const img = set.repos;
        ctx.save(); ctx.translate(Math.round(p.x + 8), Math.round(p.y + p.h - 9 * Math.sin(a) + 2)); ctx.rotate(a);
        ctx.drawImage(img, -Math.floor(img.width / 2), -img.height + 2); ctx.restore();
        if (f.chute > 0.5 && f.chute < 5) for (let i = 0; i < 3; i++) {
          const k = G.clock * 4 + i * 2.1;
          drawText('*', Math.round(p.x + 24 + Math.cos(k) * 10), Math.round(p.y + 6 + Math.sin(k) * 4), '#ffd36b', { shadow: '#000' });
        }
      } else drawPlayer(0);
    }
    const n = G.npc;
    if (n) {
      if (n.kind === 'marshal') drawMarshal(n, n.x, n.cart);
      else drawSprite(crispoImg(n, 10), n.x - 3, n.y - 2, n.face < 0);
    }
    drawParticles(0);
    if (n) drawBubble(n, 0);
    if (p) {
      if (f && f.chute >= 0 && p.bubble) { const save = p.y; p.y = p.y + 14; drawBubble(p, 0); p.y = save; }
      else drawBubble(p, 0);
    }
  }
  // La finale : Simon, la jambe dans le plâtre, brise le 4e mur
  function drawFinale() {
    const p = G.player, f = G.fin;
    rect(ctx, 0, 0, W, 150, '#d9c7a0');
    for (let x = 0; x < W; x += 12) rect(ctx, x, 0, 2, 150, '#cdb98f');
    rect(ctx, 0, 148, W, 2, '#8a5a34'); rect(ctx, 0, 150, W, H - 150, '#a8743a');
    for (let x = 0; x < W; x += 40) rect(ctx, x, 150, 1, H - 150, '#8a5a34');
    // la fenêtre, le cadre du club de golf (de travers), le sofa
    rect(ctx, 224, 30, 64, 52, '#6b4423'); rect(ctx, 227, 33, 58, 46, '#9fd3ea'); rect(ctx, 255, 33, 2, 46, '#6b4423');
    rect(ctx, 234, 96, 30, 22, '#c9a227'); rect(ctx, 236, 98, 26, 18, '#5aa84f'); rect(ctx, 248, 100, 1, 12, '#fff'); rect(ctx, 249, 100, 5, 4, '#d62f2f');
    rect(ctx, 10, 104, 120, 44, '#7d1820'); rect(ctx, 6, 96, 14, 52, '#5a1016'); rect(ctx, 120, 96, 14, 52, '#5a1016'); rect(ctx, 18, 98, 104, 14, '#9a2a30');
    const sx = 36, sy = 70, sc = 3, img = SIMON.platre;
    // les béquilles
    const bh = 150 - (sy + 50);
    rect(ctx, sx - 6, sy + 50, 4, bh, '#9aa3ad'); rect(ctx, sx - 10, sy + 48, 12, 4, '#555'); rect(ctx, sx - 9, 148, 10, 2, '#333');
    const doigt = f && f.doigt;
    if (!doigt) { rect(ctx, sx + img.width * sc + 2, sy + 50, 4, bh, '#9aa3ad'); rect(ctx, sx + img.width * sc - 2, sy + 48, 12, 4, '#555'); rect(ctx, sx + img.width * sc - 1, 148, 10, 2, '#333'); }
    else { rect(ctx, sx + img.width * sc + 14, 110, 4, 40, '#9aa3ad'); rect(ctx, sx + img.width * sc + 6, 108, 20, 4, '#555'); }
    const bob = Math.floor(G.clock * 2) % 2;
    ctx.drawImage(img, sx, sy + bob, img.width * sc, img.height * sc);
    // les signatures sur le plâtre
    const lx = sx + 10 * sc, ly = sy + 22 * sc + 2 + bob;
    for (let i = 0; i < 4; i++) rect(ctx, lx + 1 + (i % 2) * 3, ly + 3 + i * 2, 5 + (i % 3), 1, ['#c0392b', '#2f6fb3', '#2e7d32', '#111'][i]);
    if (doigt) {
      // le bras levé... et le message pour le joueur
      const hx = 132, hy = 38 + (Math.floor(G.clock * 6) % 2);
      // le bras, de l'épaule jusqu'au poignet (manche du polo, puis la peau)
      const ax0 = sx + 14 * sc, ay0 = sy + 17 * sc + bob, ax1 = hx + 24, ay1 = hy + MAIN_DOIGT.height * 4 - 10;
      for (let i = 0; i <= 10; i++) { const k = i / 10; rect(ctx, Math.round(ax0 + (ax1 - ax0) * k) - 4, Math.round(ay0 + (ay1 - ay0) * k) - 4, 9, 9, k < 0.35 ? '#1ba9b8' : '#f2c4a0'); }
      ctx.drawImage(MAIN_DOIGT, hx, hy, MAIN_DOIGT.width * 4, MAIN_DOIGT.height * 4);
      for (let i = 0; i < 3; i++) { const k = (G.clock * 3 + i) % 3; rect(ctx, hx + 16 + i * 22, Math.round(hy - 4 - k * 3), 2, 4, '#ffffff'); }
      if (G.t > 20) drawText('SIMON A QUITTÉ LE JEU.', 248, 130, '#ffffff', { align: 'center', shadow: '#000' });
    }
    if (p) drawBubble(p, 0);
  }
  // Épilogue du niveau 3 : le chalet au bord du lac
  function drawRetraite() {
    rect(ctx, 0, 0, W, 40, '#ff9f6b'); rect(ctx, 0, 40, W, 30, '#ffc48f'); rect(ctx, 0, 70, W, 30, '#ffe3bf');
    rect(ctx, 236, 72, 30, 3, '#fff2c4');
    for (let i = 0; i < 6; i++) rect(ctx, 240 - i, 76 + i * 3, 22 + i * 2, 3, '#ffd36b');
    // collines et sapins
    for (let i = 0; i < 12; i++) {
      const tx = i * 30 - 6, th = 22 + (i * 7) % 14;
      for (let k = 0; k < th; k += 2) rect(ctx, tx + 8 - Math.floor(k / 3), 100 - th + k, 2 + Math.floor(k / 3) * 2, 2, i % 2 ? '#2e5d3a' : '#27503a');
      rect(ctx, tx + 8, 100, 2, 2, '#3b2a1f');
    }
    rect(ctx, 0, 100, W, 4, '#27503a');
    // le lac
    rect(ctx, 0, 104, W, H - 104, '#3f7fb3');
    for (let i = 0; i < 18; i++) {
      const lx = ((i * 47 + Math.floor(G.clock * 8)) % (W + 30)) - 15, ly = 108 + (i * 13) % 60;
      rect(ctx, lx, ly, 10, 1, '#7fb3db');
    }
    for (let i = 0; i < 6; i++) rect(ctx, 228 + i * 2, 108 + i * 6, 14 - i, 1, '#ffd36b');
    // le chalet
    rect(ctx, 6, 62, 70, 50, '#8a5a34'); for (let yy = 64; yy < 112; yy += 5) rect(ctx, 6, yy, 70, 1, '#6b4423');
    for (let k = 0; k < 16; k++) rect(ctx, 41 - k * 2 - 4, 46 + k, k * 4 + 8 > 80 ? 80 : k * 4 + 8, 1, '#5c2e1f');
    rect(ctx, 30, 84, 14, 28, '#3b2a1f'); rect(ctx, 52, 74, 16, 14, '#fff2c4'); rect(ctx, 59, 74, 2, 14, '#6b4423');
    rect(ctx, 14, 74, 12, 12, '#fff2c4');
    // le quai
    rect(ctx, 76, 112, 128, 5, '#b07a48'); rect(ctx, 76, 112, 128, 1, '#d6a364');
    for (let px = 80; px < 204; px += 20) rect(ctx, px, 117, 3, 18, '#6b4423');
    // la chaise berçante
    const bx = 126;
    rect(ctx, bx, 86, 3, 26, '#6b4423'); rect(ctx, bx, 100, 16, 3, '#8a5a34'); rect(ctx, bx + 13, 100, 3, 12, '#6b4423');
    rect(ctx, bx - 3, 111, 22, 1, '#3b2a1f');
    // la canne à pêche
    const p = G.player;
    if (p) {
      rect(ctx, Math.round(p.x + 10), Math.round(p.y + 10), 1, 1, '#3b2a1f');
      for (let i = 0; i < 26; i++) rect(ctx, Math.round(p.x + 10 + i), Math.round(p.y + 10 - i * 0.7), 1, 1, '#5c3a22');
      const ex = Math.round(p.x + 36), ey = Math.round(p.y + 10 - 18);
      for (let yy = ey; yy < 120; yy += 2) rect(ctx, ex, yy, 1, 1, '#ffffff88');
      rect(ctx, ex - 1, 120 + (Math.floor(G.clock * 2) % 2), 3, 2, '#e74c3c');
    }
    // Crispo en canot
    const n = G.npc;
    if (n) {
      const img = crispoImg(n, 10);
      ctx.drawImage(img, 0, 0, img.width, 22, Math.round(n.x - 3), Math.round(n.y - 2), img.width, 22);
      rect(ctx, Math.round(n.x - 12), Math.round(n.y + 18), 40, 6, '#c0392b'); rect(ctx, Math.round(n.x - 9), Math.round(n.y + 24), 34, 2, '#8a1c1c');
      const r = Math.floor(G.clock * 3) % 2;
      rect(ctx, Math.round(n.x + 18), Math.round(n.y + 6 + r * 2), 2, 18, '#6b4423');
    }
    if (p) drawPlayer(0);
    if (G.phone) ctx.drawImage(IMG.telephone, Math.round(G.phone.x), Math.round(G.phone.y));
    drawParticles(0);
    if (n) drawBubble(n, 0);
    if (G.phone) drawBubble(G.phone, 0);
    if (p) drawBubble(p, 0);
  }
  function drawStatsRows(rows, y0) {
    rect(ctx, 34, y0 - 3, 252, rows.length * 12 + 6, 'rgba(0,0,0,0.4)');
    rows.forEach(([k, v], i) => { drawText(k, 42, y0 + i * 12, '#ffffff'); drawText(v, 278, y0 + i * 12, '#ffd36b', { align: 'right' }); });
  }
  function drawBilan() {
    rect(ctx, 0, 0, W, H, '#1b1f3a');
    drawFallingNuts();
    const n = G.level;
    const B = {
      1: ['MAIS QUI EST CE CRISPO?', ['COMPENSATION', '2,49 $ + 1 COUPON'], "L'USINE ET LE SIÈGE SOCIAL"],
      2: ['SIMON, PDG? PAS SI VITE...', ['BUTIN', "LES CLÉS DE L'USINE"], 'PREMIER JOUR AU BUREAU'],
      3: ['SIMON PREND SA RETRAITE. ENFIN ZEN?', ['BUTIN', 'UNE RETRAITE'], 'LE CLUB DE GOLF'],
    }[n] || ['', ['', ''], ''];
    drawText('NIVEAU ' + n + ' TERMINÉ!', W / 2, 8, '#ffd36b', { align: 'center', scale: 2, shadow: '#7d1820' });
    drawText(B[0], W / 2, 32, '#9fe3ff', { align: 'center' });
    const s = G.stats;
    drawStatsRows([
      ['PLAINTES RAMASSÉES', s.plaintes + ' / ' + s.total],
      ['EMPLOYÉS TRANSFÉRÉS', String(s.ko)],
      ['PEANUTS LANCÉES', String(s.peanuts)],
      ['TEMPS', fmtTime(s.temps)],
      B[1],
    ], 52);
    drawText('À SUIVRE : NIVEAU ' + (n + 1), W / 2, 124, '#ffffff', { align: 'center', scale: 2, shadow: '#000' });
    drawText(n === 3 ? 'LE DERNIER TABLEAU : ' + B[2] : B[2], W / 2, 144, '#888', { align: 'center' });
    if (G.t > 1.2 && Math.floor(G.clock * 2) % 2 === 0) drawText('ENTRÉE : CONTINUER', W / 2, 162, '#ffffff', { align: 'center', shadow: '#000' });
  }
  function drawEnd() {
    rect(ctx, 0, 0, W, H, '#1b1f3a');
    drawFallingNuts();
    drawText('FIN DU JEU', W / 2, 6, '#ffd36b', { align: 'center', scale: 2, shadow: '#7d1820' });
    drawText('SIMON A DÉMISSIONNÉ. (PIS Y BOITE.)', W / 2, 30, '#9fe3ff', { align: 'center' });
    const s = G.totals || G.stats;
    drawStatsRows([
      ['PLAINTES RAMASSÉES', s.plaintes + ' / ' + s.total],
      ['EMPLOYÉS TRANSFÉRÉS', String(s.ko)],
      ['PEANUTS LANCÉES', String(s.peanuts)],
      ['TEMPS TOTAL', fmtTime(s.temps)],
      ['BUTIN', '2,49 $ + 1 RETRAITE + 1 PLÂTRE'],
    ], 46);
    const sp = SIMON.platre;
    ctx.drawImage(sp, 14, 106, sp.width * 2, sp.height * 2);
    const mr = Math.floor(G.clock * 4) % 2 ? MARSHAL.rA : MARSHAL.A;
    if (Math.floor(G.clock) % 4 === 3) ctx.drawImage(mr, W - 14 - mr.width * 2, 106, mr.width * 2, mr.height * 2);
    drawText('MERCI!', W / 2, 110, '#ffffff', { align: 'center', scale: 2, shadow: '#000' });
    drawText("D'AVOIR JOUÉ!", W / 2, 130, '#ffd36b', { align: 'center' });
    drawText('(SIMON, LUI, DIT PAS MERCI.)', W / 2, 142, '#888', { align: 'center' });
    if (G.t > 1.5 && Math.floor(G.clock * 2) % 2 === 0) drawText('ENTRÉE : REJOUER', W / 2, 160, '#ffffff', { align: 'center', shadow: '#000' });
  }

  function render() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    switch (G.state) {
      case 'titre': drawTitle(); return;
      case 'perdu': drawGameOver(); return;
      case 'fin': drawEnd(); return;
      case 'bilan': drawBilan(); return;
      case 'epilogue3':
        drawRetraite();
        drawLetterbox('ENTRÉE : PASSER');
        if (G.t < 2) {
          ctx.globalAlpha = clamp(2 - G.t, 0, 1); rect(ctx, 0, 0, W, H, '#000'); ctx.globalAlpha = 1;
          drawText('DES SEMAINES PLUS TARD...', W / 2, 80, '#ffffff', { align: 'center', scale: 2 });
        }
        if (G.t > 26.4) { ctx.globalAlpha = clamp(G.t - 26.4, 0, 1); rect(ctx, 0, 0, W, H, '#000'); ctx.globalAlpha = 1; }
        return;
      case 'epilogue4': {
        ctx.save();
        const sh = G.shake > 0 ? 2 : 0;
        ctx.translate(Math.round(rand(-sh, sh)), Math.round(rand(-sh, sh)));
        drawStationnement();
        ctx.restore();
        drawLetterbox('ENTRÉE : PASSER');
        if (G.t < 2) {
          ctx.globalAlpha = clamp(2 - G.t, 0, 1); rect(ctx, 0, 0, W, H, '#000'); ctx.globalAlpha = 1;
          drawText('EN RETOURNANT À L\'AUTO...', W / 2, 80, '#ffffff', { align: 'center', scale: 2 });
        }
        if (G.t > 31.2) { ctx.globalAlpha = clamp(G.t - 31.2, 0, 1); rect(ctx, 0, 0, W, H, '#000'); ctx.globalAlpha = 1; }
        return;
      }
      case 'finale': {
        ctx.save();
        const sh = G.shake > 0 ? 2 : 0;
        ctx.translate(Math.round(rand(-sh, sh)), Math.round(rand(-sh, sh)));
        drawFinale();
        ctx.restore();
        drawLetterbox(G.t > 17 ? 'ENTRÉE : FIN' : 'ENTRÉE : PASSER');
        if (G.t < 2) {
          ctx.globalAlpha = clamp(2 - G.t, 0, 1); rect(ctx, 0, 0, W, H, '#000'); ctx.globalAlpha = 1;
          drawText('DES SEMAINES PLUS TARD...', W / 2, 80, '#ffffff', { align: 'center', scale: 2 });
        }
        if (G.t > 26) { ctx.globalAlpha = clamp(G.t - 26, 0, 1); rect(ctx, 0, 0, W, H, '#000'); ctx.globalAlpha = 1; }
        return;
      }
      default: break;
    }
    drawWorld();
    if (G.state === 'intro' || G.state === 'intro2' || G.state === 'intro3' || G.state === 'garde' || G.state === 'intro4' || G.state === 'marshal') {
      drawLetterbox('ENTRÉE : PASSER');
      if (G.state === 'intro2' && G.t < 2.2) drawText('NIVEAU 2 : LE SIÈGE SOCIAL', W / 2, 1, '#ffd36b', { align: 'center' });
      if (G.state === 'intro3' && G.t < 3) drawText('NIVEAU 3 : PREMIER JOUR AU BUREAU', W / 2, 1, '#ffd36b', { align: 'center' });
      if (G.state === 'intro4' && G.t < 3) drawText('NIVEAU 4 : LE CLUB DE GOLF', W / 2, 1, '#ffd36b', { align: 'center' });
      if (G.showAvis) drawAvis();
      if (G.showBadge) drawBadge();
      if (G.showMemo) drawMemo();
    } else if (G.state === 'epilogue' || G.state === 'epilogue2') {
      drawLetterbox('ENTRÉE : PASSER');
      if (G.t < 2) {
        ctx.globalAlpha = clamp(2 - G.t, 0, 1); rect(ctx, 0, 0, W, H, '#000'); ctx.globalAlpha = 1;
        drawText(G.state === 'epilogue' ? 'PLUS TARD...' : 'UNE SEMAINE PLUS TARD...', W / 2, 80, '#ffffff', { align: 'center', scale: 2 });
      }
      if (G.state === 'epilogue' && G.t > 20.4) { ctx.globalAlpha = clamp(G.t - 20.4, 0, 1); rect(ctx, 0, 0, W, H, '#000'); ctx.globalAlpha = 1; }
    } else {
      drawHUD();
      if (G.state === 'victoire' && G.showCheque) drawCheque();
      if (G.state === 'victoire2' && G.showCert) drawCertificat();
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
  window.__simon = { G, keys, pressed, setKey, update, render, tileAt, TS, ROWS, GROUND_Y, Audio, newGame, setState, setupLevel, startLevel2, startLevel3, LEVELS,
    get MAP() { return MAP; }, get COLS() { return COLS; }, get ARENA_C0() { return ARENA_C0; }, get LV() { return LV; },
    startLevel4, SPR: { SIMON, AGENTS, TEL, BOSS, IMG, CRISPO, ROBOT, DRONE, MILHOUSE, COURRIEL, MARSHAL, BERNACHE, MAIN_DOIGT } };
})();
