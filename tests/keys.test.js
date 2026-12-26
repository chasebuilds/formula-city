import test from 'node:test';
import assert from 'node:assert/strict';
import { isApplyKey } from '../docs/js/text.js';

test('Enter applies once, not on auto-repeat or mid-IME', () => {
  assert.equal(isApplyKey({ key: 'Enter' }), true);
  assert.equal(isApplyKey({ key: 'Enter', repeat: true }), false);
  assert.equal(isApplyKey({ key: 'Enter', isComposing: true }), false);
  assert.equal(isApplyKey({ key: 'a' }), false);
});
