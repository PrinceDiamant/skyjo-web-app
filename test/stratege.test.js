// The Stratege level must sit clearly between Taktiker and Profi
import assert from 'node:assert/strict';
import { normalizeDifficultyTag, difficultyToElo, eloToSkill } from '../public/js/skill-curriculum.js';

assert.equal(normalizeDifficultyTag('elo:1375'), 'elo:1375');
const skill = (tag) => eloToSkill(difficultyToElo(tag));
assert.ok(skill('tactician') < skill('elo:1375') && skill('elo:1375') < skill('hard'));
