'use strict';

// Renders short GABC phrases through chant-render.js and the bundled Exsurge, with
// a stub DOM and no page layout, and checks the notes playback.js would be given.

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { createContext, runInContext } = require('node:vm');

class Element {
  constructor() {
    this.childNodes = [];
    this.attributes = {};
    this.style = {};
    this.clientWidth = 800;
    this.isConnected = true;
    this.text = '';
    this.classList = { add() {}, remove() {}, contains: () => false };
  }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get textContent() { return this.text; }
  set textContent(value) { this.text = String(value); this.childNodes = []; }
  hasChildNodes() { return this.childNodes.length > 0; }
  appendChild(child) { this.childNodes.push(child); return child; }
  insertBefore(child) { this.childNodes.unshift(child); return child; }
  removeChild(child) { this.childNodes = this.childNodes.filter(c => c !== child); return child; }
  setAttribute(key, value) { this.attributes[key] = value; }
  setAttributeNS(ns, key, value) { this.attributes[key] = value; }
  getAttribute(key) { return this.attributes[key]; }
  removeAttribute(key) { delete this.attributes[key]; }
  cloneNode() { return new Element(); }
  getBBox() { return { x: 0, y: 0, width: this.text.length * 6, height: 10 }; }
  getComputedTextLength() { return this.text.length * 6; }
  getSubStringLength(start, length) { return length * 6; }
  getElementsByTagName() { return []; }
  querySelectorAll() { return []; }
  querySelector() { return null; }
  addEventListener() {}
}

const timers = [];
const body = new Element();
const window = {
  console: { log() {}, warn() {}, error() {} }, performance,
  Path2D: class { addPath() {} },
  setTimeout: callback => timers.push(callback), clearTimeout() {},
  document: {
    body, querySelector: () => body, addEventListener() {},
    createElement: () => new Element(), createElementNS: () => new Element(),
    createTextNode: text => { const node = new Element(); node.text = text; return node; },
  },
};
window.window = window.self = window;
createContext(window);
for (const file of ['vendor/exsurge.min.js', 'chant-render.js']) {
  runInContext(readFileSync(join(__dirname, '..', file), 'utf8'), window, { filename: file });
}
// Only the notes matter here, so skip line breaking and SVG output.
window.exsurge.ChantScore.prototype.layoutChantLines = function () {};
window.exsurge.ChantScore.prototype.createDrawable = () => '';

// Pitches count semitones, so 12 is the Do on line c of a c4 staff.
function notes(neumes) {
  let score = null, failure = null;
  const container = new Element();
  container.querySelector = () => new Element();
  timers.length = 0;
  window.ChantRender.renderChantInto(container, '(c4) A(' + neumes + ') (::)',
    result => { score = result; }, error => { failure = error || new Error('render failed'); });
  for (let i = 0; timers.length && i < 400; i++) timers.shift()();
  assert.ok(score && !failure, neumes + ' did not render: ' + failure);
  const found = [];
  score.notations.forEach(notation => (notation.notes || []).forEach(note => {
    if (!note.pitch) return;
    found.push({
      pitch: note.pitch.octave * 12 + note.pitch.step,
      episema: (note.markings || []).some(m => m instanceof window.exsurge.HorizontalEpisema),
    });
  }));
  return found;
}
const pitches = neumes => notes(neumes).map(note => note.pitch);

test('print-layout hints in brackets add no notes', () => {
  const cases = [
    ['e_[oh:h]c', [16, 12]],
    ["dv[ll:1]/C'B", [14, 12, 11]],
    ['ixgjh/i_[uh:l]j', [19, 24, 21, 22, 24]],
    ['i_0[uh:l]jk', [23, 24, 26]],
    ['e_[oh:h{]dc[oh}]', [16, 14, 12]],
    ['f[ub:0;6mm]e', [17, 16]],
    ['e[oh:h+2.87mm]c', [16, 12]],
    ['f_e/[1]fv.', [17, 16, 17]],
  ];
  for (const [neumes, expected] of cases) assert.deepEqual(pitches(neumes), expected, neumes);
});

test('a hint after an episema leaves the episema on its note', () => {
  assert.deepEqual(notes('e_[oh:h]c'), notes('e_c'));
  assert.equal(notes('e_[oh:h]c')[0].episema, true);
});

test('brackets in the sung text are kept', () => {
  const gabc = '(c4) A[b]c(e_[oh:h]c) (::)';
  assert.equal(window.ChantRender.sanitizeGabc(gabc), '(c4) A[b]c(e_c) (::)');
});
