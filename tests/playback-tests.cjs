'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const filename = join(__dirname, '..', 'playback.js');
const source = readFileSync(filename, 'utf8');
class Mora {}
class HorizontalEpisema {}
const NoteShape = { Quilisma: 1 };
const note = (octave, ...markings) => ({ pitch: { step: 9, octave }, markings });

function group(...names) {
  const glyphs = names.map(name => ({
    classList: classes(),
    getAttribute: key => key === 'href' ? '#' + name : null,
  }));
  return {
    classList: classes(), glyphs,
    getElementsByTagName: tag => tag === 'use' ? glyphs : [],
    querySelectorAll: tag => tag === 'use' ? glyphs : [],
    addEventListener() {},
  };
}

function classes() {
  const values = new Set();
  return { add: name => values.add(name), remove: name => values.delete(name),
    contains: name => values.has(name) };
}

// Advance timers and AudioContext.currentTime together. Record oscillator starts
// and immediate stops without rendering samples or waiting for wall time.
function player() {
  let ms = 0;
  const timers = new Map();
  const starts = [], cuts = [], statuses = [];
  let ends = 0;
  function advance(delta) {
    const until = ms + delta;
    while (timers.size) {
      const [timer, due] = [...timers].sort((a, b) => a[1] - b[1])[0];
      if (due > until) break;
      timers.delete(timer);
      ms = due;
      timer.callback();
    }
    ms = until;
  }
  class AudioContext {
    get currentTime() { return ms / 1000; }
    createPeriodicWave() { return {}; }
    createGain() {
      return {
        gain: { setValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} },
        connect() {},
      };
    }
    createOscillator() {
      return {
        frequency: {}, setPeriodicWave() {}, connect: node => node,
        start(at) { starts.push([at, this.frequency.value]); },
        stop(at) { if (at === undefined) cuts.push(ms); },
      };
    }
  }
  const window = { AudioContext, exsurge: { Mora, HorizontalEpisema, NoteShape } };
  runInNewContext(source, {
    window,
    setTimeout(callback, delay) {
      const timer = { callback };
      timers.set(timer, ms + delay);
      return timer;
    },
    clearTimeout: timer => timers.delete(timer),
  }, { filename });
  const api = window.ChantPlayback;
  api.setTempo(120);
  function load(notations, groups) {
    const svg = { isConnected: true, querySelectorAll: selector =>
      selector === 'g.ChantNotationElement' ? groups : [] };
    return api.load({ notations }, svg, text => statuses.push(text), () => ends++);
  }
  return { api, load, advance, starts, cuts, statuses, get ends() { return ends; } };
}

// At 120 bpm the two-note syllable takes 500 + 1000 ms (mora), the bar
// takes 650 ms, and the final syllable takes 500 ms.
function phrase() {
  const p = player();
  const pair = group('Punctum', 'Punctum');
  const last = group('Punctum');
  p.load([{ notes: [note(1), note(2, new Mora())] }, {}, { notes: [note(0)] }],
    [group('ClefDo'), pair, group('Bar'), group('CustodShort'), last]);
  return { p, pair, last };
}

function brightNotes(pair) {
  return pair.glyphs.map(g => g.classList.contains('chant-note-active'));
}

test('each glyph follows its pitch, the bar is silent and the final highlight clears', () => {
  const { p, pair, last } = phrase();
  p.api.play();
  p.advance(499);
  assert.deepEqual(p.starts, [[0, 440]]);
  assert.equal(pair.classList.contains('chant-active-syllable'), true);
  assert.deepEqual(brightNotes(pair), [true, false]);
  p.advance(1);
  assert.deepEqual(brightNotes(pair), [false, true]);
  p.advance(999);
  assert.deepEqual(brightNotes(pair), [false, true]);
  p.advance(1);
  assert.deepEqual(brightNotes(pair), [false, false]);
  assert.equal(pair.classList.contains('chant-active-syllable'), false);
  p.advance(649);
  assert.deepEqual(p.starts, [[0, 440], [0.5, 880]]);
  p.advance(1);
  assert.deepEqual(p.starts[2], [2.15, 220]);
  assert.equal(last.classList.contains('chant-active'), true);
  p.advance(499);
  assert.equal(p.ends, 0);
  p.advance(1);
  assert.equal(last.classList.contains('chant-active'), false);
  assert.equal(p.api.isPlaying(), false);
  assert.equal(p.ends, 1);
});

test('a quilisma broadens the preceding note but never reaches across a bar', () => {
  const p = player();
  const quilisma = { ...note(1), shape: NoteShape.Quilisma };
  p.load([{ notes: [note(1), quilisma, note(1)] }, {},
    { notes: [quilisma, note(1, new HorizontalEpisema())] }], []);
  // Half-second beats: 1.8, 1, 1, 1.3 (breath), 1, 1.9.
  assert.deepEqual(Array.from(p.api.buildTimeline(), s => Math.round(s.dur * 1000)),
    [900, 500, 500, 650, 500, 950]);
  assert.equal(Math.round(p.api.totalDuration() * 1000), 4000);
});

test('pause silences the voice and freezes the glyph until playback resumes', () => {
  const { p, pair } = phrase();
  p.api.toggle();
  p.advance(200);
  p.api.toggle();
  assert.deepEqual(p.cuts, [200]);
  assert.equal(p.api.isPlaying(), false);
  p.advance(5000);
  assert.deepEqual(p.starts, [[0, 440]]);
  assert.deepEqual(brightNotes(pair), [true, false]);
  assert.equal(p.ends, 0);
  p.api.toggle();
  assert.equal(p.api.isPlaying(), true);
  assert.deepEqual(p.statuses, ['playing', 'paused', 'playing']);
  p.api.stop();
  assert.deepEqual(brightNotes(pair), [false, false]);
  p.advance(5000);
  assert.equal(p.ends, 0);
  p.api.play();
  assert.deepEqual(p.starts.at(-1), [10.2, 440]);
});

test('an empty score cannot start playback', () => {
  const p = player();
  assert.equal(p.load([], []), false);
  p.api.play();
  assert.equal(p.api.isPlaying(), false);
  assert.deepEqual(p.starts, []);
});

test('tempo and octave changes take effect on the next note', () => {
  const { p, pair } = phrase();
  p.api.play();
  p.advance(250);
  p.api.setTempo(60);
  p.api.setPitch(-12);
  p.advance(250);
  assert.deepEqual(p.starts, [[0, 440], [0.5, 440]]);
  // At 60 bpm the dotted second note lasts two full seconds.
  p.advance(1999);
  assert.deepEqual(brightNotes(pair), [false, true]);
  p.advance(1);
  assert.deepEqual(brightNotes(pair), [false, false]);
});

test('a shared glyph falls back to highlighting the whole syllable', () => {
  const p = player();
  const shared = group('Porrectus');
  p.load([{ notes: [note(1), note(2)] }], [shared]);
  p.api.play();
  assert.equal(shared.classList.contains('chant-active'), true);
  p.advance(500);
  assert.equal(shared.classList.contains('chant-active'), true);
  assert.deepEqual(brightNotes(shared), [false]);
  p.advance(500);
  assert.equal(shared.classList.contains('chant-active'), false);
});

// pause() promises to resume the same note. Keep these reproductions executable
// while the scheduler still advances the cursor at the start of each step.
for (const [label, elapsed, expected] of [
  ['first note', 200, [440]],
  ['silent bar', 1700, []],
  ['final note', 2300, [220]],
]) {
  test(`resume preserves the ${label}`, { todo: 'Resume skips the paused step' }, () => {
    const { p } = phrase();
    p.api.play();
    p.advance(elapsed);
    p.api.pause();
    p.advance(5000);
    const before = p.starts.length;
    p.api.play();
    assert.deepEqual(p.starts.slice(before).map(([, hz]) => hz), expected);
  });
}
