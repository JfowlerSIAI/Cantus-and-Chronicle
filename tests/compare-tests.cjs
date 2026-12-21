'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { createContext, runInContext } = require('node:vm');

const root = join(__dirname, '..');
const files = [
  'data/introits.js', 'data/introits-1962.js', 'data/propers.js', 'data/propers-1962.js',
  'data/common-introits.js', 'data/common-propers.js', 'data/chant-index.js',
  'calendar.js', 'calendar-1962.js', 'app.js',
];

// Just enough DOM for app.js: a tree of elements with text, listeners and attributes.
class Element {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.listeners = {};
    this.text = '';
    this.value = '';
    this.min = '0';
    this.max = '300';
    this.validity = { valid: true };
  }
  set textContent(value) { this.text = String(value); this.children = []; }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(''); }
  set innerHTML(value) { this.textContent = value; }
  appendChild(child) { this.children.push(child); return child; }
  setAttribute() {}
  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
  dispatch(type) { (this.listeners[type] || []).forEach(listener => listener({})); }
  focus() { this.focused = true; }
  find(tag) {
    return this.children.flatMap(child => [...(child.tag === tag ? [child] : []), ...child.find(tag)]);
  }
}

function openApp(search) {
  const elements = {};
  const log = { renders: 0, stops: 0, history: [] };
  const window = {
    listeners: {},
    addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); },
    ChantRender: { renderChantInto() { log.renders++; } },
    ChantPlayback: {
      DEFAULT_BPM: 150, DEFAULT_PITCH: 0, DEFAULT_VOLUME: 0.8,
      stop() { log.stops++; }, setTempo() {}, setPitch() {}, setVolume() {},
    },
  };
  const context = createContext({
    window, Date, URLSearchParams,
    document: {
      getElementById: id => (elements[id] ??= new Element('div')),
      createElement: tag => new Element(tag),
    },
    location: { search, pathname: '/' },
    localStorage: { getItem: () => null, setItem() {} },
    history: {
      pushState: (state, title, url) => log.history.push(url),
      replaceState: (state, title, url) => log.history.push(url),
    },
  });
  for (const file of files) {
    runInContext(readFileSync(join(root, file), 'utf8'), context, { filename: file });
  }
  return {
    elements, log, window,
    pick(date, valid = true) {
      elements['compare-date'].value = date;
      elements['compare-date'].validity = { valid };
      elements['compare-date'].dispatch('change');
      return this.rows();
    },
    // Each row as [calendar, day, Introit].
    rows: () => elements['compare-rows'].children.map(row => row.children.map(cell => cell.textContent)),
    links: () => elements['compare-rows'].find('button'),
  };
}

const CURRENT = ' (current chant)';
const KING = 'Our Lord Jesus Christ, King of the Universe';

test('compares the dates from the feature request', () => {
  const app = openApp('?chant=gb128'); // Dignus est Agnus
  assert.deepEqual(app.pick('2026-10-25'), [
    ['Modern', '30th Sunday in Ordinary Time', 'Laetetur cor'],
    ['1962', 'The Kingship of Our Lord Jesus Christ (Christ the King)', 'Dignus est Agnus' + CURRENT],
  ]);
  assert.deepEqual(app.pick('2026-11-22'), [
    ['Modern', KING, 'Dignus est Agnus' + CURRENT],
    ['1962', 'Last Sunday after Pentecost', 'Dicit Dominus'],
  ]);
  assert.deepEqual(app.pick('2026-12-13'), [
    ['Modern', '3rd Sunday of Advent', 'Gaudete'],
    ['1962', 'Third Sunday of Advent', 'Gaudete'],
  ]);
});

test('marks the current chant in both rows when the calendars agree', () => {
  const app = openApp('?chant=gb128');
  app.pick('2026-12-13');
  app.links()[0].dispatch('click');
  assert.deepEqual(app.rows().map(row => row[2]), ['Gaudete' + CURRENT, 'Gaudete' + CURRENT]);
  assert.equal(app.links().length, 0);
});

test('compares the Sunday Epiphany and Ascension with the 1962 dates', () => {
  const app = openApp('?chant=gb128');
  const day = date => app.pick(date).map(row => row.slice(1));
  assert.deepEqual(day('2026-01-04')[0], ['The Epiphany of the Lord', 'Ecce advenit']);
  assert.deepEqual(day('2026-01-06'), [
    ['Tuesday after Epiphany', 'No direct Introit listed'],
    ['The Epiphany of the Lord', 'Ecce advenit'],
  ]);
  assert.deepEqual(day('2026-05-17'), [
    ['The Ascension of the Lord', 'Viri Galilaei'],
    ['Sunday after the Ascension', 'Exaudi Domine'],
  ]);
  assert.deepEqual(day('2026-05-14')[1], ['The Ascension of the Lord', 'Viri Galilaei']);
});

test('finds Introits entered only by lectionary year', () => {
  const app = openApp('?chant=gb128');
  assert.equal(app.pick('2026-01-25')[0][2], 'Dominus secus mare'); // ot-3-a
  for (const date of ['2026-08-02', '2026-09-27']) { // ot-18-a, ot-26-a
    assert.notEqual(app.pick(date)[0][2], 'No direct Introit listed', date);
  }
});

test('says when no direct Introit is listed', () => {
  const app = openApp('?chant=gb128');
  assert.deepEqual(app.pick('2026-04-03').map(row => row[2]), // Good Friday
    ['No direct Introit listed', 'No direct Introit listed']);
});

test('changing the date leaves the score, playback and history alone', () => {
  const app = openApp('?chant=gb128');
  const before = JSON.stringify(app.log);
  app.pick('2026-10-25');
  app.pick('2026-11-22');
  assert.equal(JSON.stringify(app.log), before);
  assert.equal(app.elements['chant-title'].textContent, 'Dignus est Agnus');
});

test('a chant link loads the chant and the date survives Back', () => {
  const app = openApp('?chant=gb128');
  app.pick('2026-10-25');
  app.links()[0].dispatch('click');
  assert.equal(app.elements['chant-title'].textContent, 'Laetetur cor');
  assert.equal(app.elements['chant-title'].focused, true);
  assert.equal(app.log.history.at(-1), '?chant=gb864');
  assert.equal(app.rows()[0][2], 'Laetetur cor' + CURRENT);

  app.window.listeners.popstate[0]({ state: { id: 'gb128' } });
  assert.equal(app.elements['chant-title'].textContent, 'Dignus est Agnus');
  assert.equal(app.elements['compare-date'].value, '2026-10-25');
  assert.equal(app.rows()[1][2], 'Dignus est Agnus' + CURRENT);
});

test('starts at the local date and asks for a date when none is valid', () => {
  const app = openApp('?chant=gb128');
  const now = new Date();
  const [year, month, day] = app.elements['compare-date'].value.split('-').map(Number);
  assert.deepEqual([year, month, day], [now.getFullYear(), now.getMonth() + 1, now.getDate()]);
  for (const [date, valid] of [['', false], ['0202-10-25', false]]) {
    assert.deepEqual(app.pick(date, valid), []);
    assert.equal(app.elements['compare-status'].textContent, 'Choose a date from 1970 to 2099.');
  }
});

test('appears only for Introits', () => {
  const app = openApp('?chant=gb128');
  assert.equal(app.elements['chant-compare'].hidden, false);
  const other = Object.entries(app.window.CHANT_INDEX)
    .find(([, chant]) => chant.usages.length && chant.usages.every(usage => usage.part === 'gradual'))[0];
  assert.equal(openApp('?chant=' + other).elements['chant-compare'].hidden, true);
});

test('every Introit resolves without error across the lectionary cycle', () => {
  const app = openApp('?chant=gb128');
  for (let date = new Date(Date.UTC(2025, 10, 30)); date.getUTCFullYear() < 2029;
    date.setUTCDate(date.getUTCDate() + 1)) {
    const rows = app.pick(date.toISOString().slice(0, 10));
    assert.equal(rows.length, 2);
    for (const cell of rows.flat()) assert.ok(cell && !cell.includes('undefined'), date.toISOString());
  }
});
