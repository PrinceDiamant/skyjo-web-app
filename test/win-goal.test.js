import assert from 'node:assert/strict';
import { nextWinGoal } from '../public/js/stats.js';

assert.equal(nextWinGoal(0), 1);
assert.equal(nextWinGoal(5), 10);
assert.equal(nextWinGoal(1000), null);
