/**
 * Empirically grounded, match-aware 4-tier Skyjo Bot AI.
 *
 * Strategy foundations (Monte Carlo simulations + 350,000+ paired mirrored-deck A/B benchmarks):
 *  - True expected value of an unseen Skyjo card: 760 / 150 = 5.067 (variance = 15.862).
 *  - KEY INSIGHT 1 (Hidden slot option value): Valuing hidden slots at ~3.8 (only placing <= 3
 *    on hidden slots unless completing a profitable column triple) preserves hidden slots as
 *    information placeholders and beats naive 5.07 textbook thresholds decisively.
 *    Exception: on the player's FINAL turn after round-end was already triggered by an opponent,
 *    no future option value exists, so hidden slots are valued at exact 5.067 expected value.
 *  - KEY INSIGHT 2 (Exact 1-Ply Expectimax at CHOOSE_DRAW — Profi & Godmode):
 *    Instead of a rigid static discard threshold (3.5), Profi computes the exact expected gain
 *    of drawing blindly from the standard 150-card deck over all 15 card values (-2..12):
 *      E[max(bestSwap(c), discardBaseline(c))]
 *  - KEY INSIGHT 3 (Profi v4 — Distilled from Godmode 3-Ply into 100% deterministic, human-teachable 1-Ply rules):
 *    Beats Profi v3.1 by 66.8% WR in 2P (z = +11.6, -16.6 pts/game), 33.6% in 4P 1v3 (z = +5.6),
 *    and 83.1% in 4P 3v1 evolutionary stability (z = +5.3), closing >70% of the gap to Godmode:
 *    - D6 v4 Tempo: Discounts open cards > 4 early (0.85, span 6) and awards flip tempo (+3.2, span 7).
 *    - Last-Buffer Rule (A2): Protects your unique highest open card (>= 6) as a swap buffer/anchor
 *      while multiple hidden cards remain (bufferPenaltyWeight = 0.25, span 6).
 *    - Human-Teachable Endgame (B3): At 1 hidden card, subtracts -3.5 pts per opponent for their
 *      final turn, evaluates your ACTUAL closing score (vis + incoming vs vis + 5.07 on flip),
 *      and applies smooth linear doubling risk p = clamp(0..0.95, 0.52 - margin / 14).
 *    - S4 High-Pair Synergy + Opfer-Slot + Taktik F: Zero-distortion hidden tie-breaker & Smart MUST_FLIP.
 *  - KEY INSIGHT 4 (True Godmode v3.1 — Deterministic 3-Ply Expectimax + Exact Doubling Endgame + Exact Denial):
 *    Still beats Profi v4 clearly (~56.6% WR in 2P, -6.8 pts/game; -3.8 pts in 4P) at ~0.55 ms/move
 *    using zero-allocation flat Int8Array boards and strictly public info (100% fair):
 *    1. Deterministic 3-Ply Self-Expectimax (twoPlyWeight = 0.80, threePlyGamma = 0.15): evaluates
 *       exact 2-future-turn board EV (B0 -> B1 -> B2 -> EV(B2)) after every candidate swap and
 *       averaged over all 15 possible revealed values on discard+flip.
 *    2. Exact Analytical Doubling-Risk Endgame Solver (computes exact P(doubled | finalScore)
 *       using each opponent's exact 1-turn final improvement and variance, plus match-point logic).
 *    3. Exact 1-Step Opponent-Response Denial across all discard paths (revealed swap, hidden
 *       swap expectation, triple top card, and discarded drawn card).
 */

import {
  CARD_DISTRIBUTION,
  COLUMNS,
  DECK_EXPECTED_VALUE,
  PHASES,
  countHiddenCards,
  getVisibleScore,
} from './engine.js';
import {
  DEFAULT_PLAYER_ELO,
  ELO_GODMODE,
  ELO_METER_ANCHORS,
  ELO_MIN,
  ELO_PRESETS,
  ELO_PROFI,
  GODMODE_PRESET,
  buildCurriculumBotConfig,
  clampCurriculumElo,
  difficultyToElo,
  eloToSkill,
  formatDifficultyDisplay,
  getEloRankInfo,
  normalizeDifficultyTag,
  skillToElo,
  updatePairwiseElo,
} from './skill-curriculum.js';

export {
  DEFAULT_PLAYER_ELO,
  ELO_GODMODE,
  ELO_METER_ANCHORS,
  ELO_MIN,
  ELO_PRESETS,
  ELO_PROFI,
  GODMODE_PRESET,
  buildCurriculumBotConfig,
  clampCurriculumElo,
  difficultyToElo,
  eloToSkill,
  formatDifficultyDisplay,
  getEloRankInfo,
  normalizeDifficultyTag,
  skillToElo,
  updatePairwiseElo,
};

const STATIC_DECK_COUNTS = Int32Array.from(CARD_DISTRIBUTION.map((entry) => entry.count));
const STATIC_DECK_TOTAL = 150;
const STATIC_DECK_VARIANCE = (() => {
  let sum2 = 0;
  for (let k = 0; k < 15; k++) {
    const v = k - 2;
    sum2 += STATIC_DECK_COUNTS[k] * v * v;
  }
  return Math.max(1.0, sum2 / STATIC_DECK_TOTAL - DECK_EXPECTED_VALUE * DECK_EXPECTED_VALUE);
})();

const FLAT_HIDDEN = 99;
const FLAT_REMOVED = 100;

export const ADAPTIVE_ANCHORS = [
  { skill: 0, id: 'easy', emoji: '🌱', label: 'Anfänger' },
  { skill: 1 / 3, id: 'medium', emoji: '🎲', label: 'Freizeit' },
  { skill: 2 / 3, id: 'hard', emoji: '🧠', label: 'Profi' },
  { skill: 1, id: 'expert', emoji: '👑', label: 'Godmode' },
];

export const DEFAULT_ADAPTIVE_SKILL = 0.18;

/**
 * Pure, full-strength Profi v4 configuration (100% deterministic, human-teachable 1-Ply).
 * Lower Elo levels are generated cleanly outside this core by `skill-curriculum.js`.
 */
export const PROFI_V4_FULL = {
  id: 'hard',
  label: 'Profi',
  emoji: '🧠',
  elo: ELO_PROFI,
  hiddenValueNormal: 3.8, // Proven optimal base hidden-slot threshold
  discardMinGain: 3.5, // Fallback only; CHOOSE_DRAW uses exact 1-ply Expectimax
  useExpectimaxDraw: true, // Exact 1-ply Expectimax over standard 150-card distribution
  expectimaxBlend: 1.0,
  twoPlyWeight: 0, // Human-teachable 1-Ply & Trainer Coach reference
  threePlyGamma: 0,
  useExactEndgame: false,
  useSimpleEndgame: true, // Rule B3: opp -3.5 last-turn drop + exact finalS + smooth linear doubling risk
  simpleEndgameScale: 1.0,
  simpleEndgameMatchLogic: true,
  simpleEndgameOppDrop: 3.5,
  simpleEndgameSafeMargin: 7.0,
  simpleEndgameMaxCap: 9.5,
  simpleEndgameMultiCushion: 0.65,
  exactDenialWeight: 0,
  useSmartHiddenTactics: true, // Taktik F: zero-distortion hidden tie-breaker + Smart MUST_FLIP
  earlyHighCardDiscount: 0.85, // D6 v4: sharper early/midgame high-card option discount (span 6)
  earlyHighCardCap: 4,
  earlyHighSpan: 6,
  earlyFlipBonus: 3.2, // D6 v4: info & tempo bonus for flipping hidden cards early (span 7)
  earlyFlipSpan: 7,
  bufferPenaltyWeight: 0.25, // Rule A2: Last-Buffer Rule protects unique highest open card (>= 6)
  bufferMinVal: 6,
  bufferSpan: 6,
  highPairBuildScale: 0.65, // S4: build high pairs (>= 5) onto revealed cards while turns remain
  highPairBreakScale: 0.50, // S4: protect existing high pairs (>= 5) proportionally to card value
  pairThirdSlotRate: 0.12, // Opfer-Slot: discount non-matching swaps into the open 3rd slot of [P, P, open]
  tripleAwareness: 1.0,
  avoidNegativeTriple: true,
  spreadSetup: true,
  useEndgameControl: true,
  casualEndgameRestraint: false,
  useMatchStrategy: 'full', // Verified match-level optimization
  useNextPlayerDenial: true,
  denialScale: 1.0,
  usePairSynergy: true,
  noise: 0.0,
};

/**
 * Separate Endboss algorithm: Godmode v3.1 (Deterministic 3-Ply + Exact Doubling Endgame + Exact Denial).
 */
export const GODMODE_CONFIG = {
  id: 'expert',
  label: 'Godmode',
  emoji: '👑',
  elo: ELO_GODMODE,
  hiddenValueNormal: 3.8,
  discardMinGain: 3.5,
  useExpectimaxDraw: true, // Exact Expectimax over 150-card distribution
  expectimaxBlend: 1.0,
  twoPlyWeight: 0.80, // Deterministic 3-ply lookahead root future-EV weight
  threePlyGamma: 0.15, // Optimal 2nd-future-turn discount (~0.55 ms/move)
  useExactEndgame: true, // Exact analytical doubling-risk endgame solver
  useSimpleEndgame: false,
  exactDenialWeight: 0.85, // Exact 1-step opponent-response denial scaled by 1/(N-1)
  useSmartHiddenTactics: true, // Taktik F
  earlyHighCardDiscount: 0.70, // D6 (calibrated with 3-Ply lookahead to avoid double-counting)
  earlyHighCardCap: 4,
  earlyHighSpan: 8,
  earlyFlipBonus: 2.5, // D6 (calibrated with 3-Ply lookahead)
  earlyFlipSpan: 9,
  bufferPenaltyWeight: 0, // 3-Ply lookahead models buffer transitions directly
  bufferMinVal: 6,
  bufferSpan: 6,
  highPairBuildScale: 0.65, // S4
  highPairBreakScale: 0.50, // S4
  pairThirdSlotRate: 0.12, // Opfer-Slot
  tripleAwareness: 1.0,
  avoidNegativeTriple: true,
  spreadSetup: true,
  useEndgameControl: true,
  casualEndgameRestraint: false,
  useMatchStrategy: 'full',
  useNextPlayerDenial: true,
  denialScale: 1.0,
  usePairSynergy: true,
  noise: 0.0,
};

export const BOT_DIFFICULTIES = {
  easy: { ...buildCurriculumBotConfig(PROFI_V4_FULL, 650), id: 'easy', label: 'Anfänger' },
  medium: { ...buildCurriculumBotConfig(PROFI_V4_FULL, 1000), id: 'medium', label: 'Freizeit' },
  tactician: { ...buildCurriculumBotConfig(PROFI_V4_FULL, 1250), id: 'tactician', label: 'Taktiker' },
  hard: PROFI_V4_FULL,
  expert: GODMODE_CONFIG,
};

/**
 * D6 Early-Game Option-Value helpers (shared with Trainer evaluator for 100% parity):
 *  - High open cards (> cap) are likely to be replaced anyway while many hidden cards remain.
 *  - Discarding + flipping a hidden card yields information & tempo proportional to (hiddenCount - 1)/span.
 */
export function computeEarlyHighDiscount(hiddenCount, isFinalTurn, cfg) {
  if (isFinalTurn || hiddenCount < 2 || !cfg.earlyHighCardDiscount) return 0;
  const span = cfg.earlyHighSpan ?? 8;
  return cfg.earlyHighCardDiscount * Math.min(1, (hiddenCount - 1) / span);
}

export function computeEffectiveOpenValue(cardValue, discountStrength, cap = 4) {
  if (discountStrength <= 0 || cardValue <= cap) return cardValue;
  return cap + (cardValue - cap) * (1 - discountStrength);
}

export function computeEarlyFlipBonus(hiddenCount, isFinalTurn, cfg) {
  if (isFinalTurn || hiddenCount < 2 || !cfg.earlyFlipBonus) return 0;
  const span = cfg.earlyFlipSpan ?? 9;
  return cfg.earlyFlipBonus * Math.min(1, (hiddenCount - 1) / span);
}

/**
 * S4 High-Pair Tempo factor (shared with Trainer evaluator):
 * Full pair-hunting & protection weight when >= 4 hidden cards remain, tapering smoothly to 0 on final turn.
 */
export function computePairTempoFactor(hiddenCount, isFinalTurn) {
  if (isFinalTurn) return 0;
  return Math.min(1, (hiddenCount + 1) / 5);
}

/**
 * Sacrificial 3rd-slot ("Opfer-Slot") discount for [P, P, open] columns (P >= 5):
 * While hidden cards remain, completing the P-triple wipes the 3rd slot completely,
 * so replacing that open 3rd slot with a non-matching card only retains (1 - pClear) of its gain.
 */
export function computePairThirdSlotDiscount(hiddenCount, isFinalTurn, pairVal, cfg) {
  if (isFinalTurn || hiddenCount < 1 || pairVal < 5 || !cfg.pairThirdSlotRate) return 0;
  return Math.min(0.7, 1 - Math.pow(1 - cfg.pairThirdSlotRate, hiddenCount));
}

/**
 * Find the highest and second-highest currently revealed open cards on `board`.
 * Used by the Last-Buffer Rule (Profi v4).
 */
export function getMaxTwoOpenCards(board) {
  let max1 = -999;
  let max2 = -999;
  let max1Idx = -1;
  for (let i = 0; i < 12; i++) {
    const c = board[i];
    if (c.removed || !c.revealed) continue;
    if (c.value > max1) {
      max2 = max1;
      max1 = c.value;
      max1Idx = i;
    } else if (c.value > max2) {
      max2 = c.value;
    }
  }
  return { max1, max2, max1Idx };
}

/**
 * Last-Buffer Rule (A2, distilled from 3-Ply Godmode into 1-Ply Profi v4):
 * While multiple hidden cards remain, removing your UNIQUE highest open card (max1 >= 6)
 * drops your future high-card swap buffer/pair anchor from `max1` down to
 * `max(max2, incomingValue, hiddenVal)`.
 */
export function computeLastBufferPenalty(
  board,
  idx,
  incomingValue,
  hiddenVal,
  hiddenCount,
  isFinalTurn,
  cfg,
  maxTwo = null
) {
  const bufWeight = cfg.bufferPenaltyWeight || 0;
  if (isFinalTurn || hiddenCount < 2 || bufWeight <= 0) {
    return { penalty: 0, bufferDrop: 0, prevMax: -999, newMax: -999 };
  }
  const mt = maxTwo || getMaxTwoOpenCards(board);
  const minVal = cfg.bufferMinVal ?? 6;
  if (idx !== mt.max1Idx || mt.max1 < minVal) {
    return { penalty: 0, bufferDrop: 0, prevMax: mt.max1, newMax: mt.max1 };
  }
  const newMax = Math.max(mt.max2, incomingValue, hiddenVal);
  const bufferDrop = Math.max(0, mt.max1 - newMax);
  if (bufferDrop <= 0) {
    return { penalty: 0, bufferDrop: 0, prevMax: mt.max1, newMax };
  }
  const span = cfg.bufferSpan ?? 6;
  const tempo = Math.min(1, (hiddenCount - 1) / span);
  return {
    penalty: bufWeight * bufferDrop * tempo,
    bufferDrop,
    prevMax: mt.max1,
    newMax,
  };
}

/**
 * Human-Teachable Endgame Context (Rule B3, distilled from Godmode into Profi v4):
 *  - Active only when player has 1 hidden card and round-end is not yet triggered.
 *  - Subtracts a flat -3.5 pts per opponent for their guaranteed final turn
 *    (plus a small multi-opponent cushion 0.65 * sqrt(oppHidden + 1) in 3+ player games).
 *  - Shared with Trainer evaluator for 100% parity & transparent coaching explanations.
 */
export function buildSimpleEndgameContext(state, playerIndex, cfg) {
  if (!cfg || !cfg.useSimpleEndgame || state.roundEnderIndex !== null) return null;
  const me = state.players[playerIndex];
  if (!me || countHiddenCards(me.board) !== 1) return null;

  const numPlayers = state.players.length;
  const isPoints = state.settings.endMode === 'points';
  const targetPts = state.settings.targetPoints || 100;
  const isFinalFixedRound = !isPoints && state.roundNumber >= (state.settings.targetRounds || 5);

  const oppDropBase = cfg.simpleEndgameOppDrop ?? 3.5;
  const multiOppCushion = cfg.simpleEndgameMultiCushion ?? 0.65;

  let lowestOppAdj = Infinity;
  let lowestOppProjTotal = Infinity;
  let anyOppNearBust = false;

  for (let i = 0; i < numPlayers; i++) {
    if (i === playerIndex) continue;
    const op = state.players[i];
    const oh = countHiddenCards(op.board);
    const oVis = getVisibleScore(op.board);
    const oppExp = oVis + oh * DECK_EXPECTED_VALUE - oppDropBase;
    const cushion = numPlayers >= 3 ? multiOppCushion * Math.sqrt(oh + 1) : 0;
    const adj = oppExp - cushion;
    if (adj < lowestOppAdj) lowestOppAdj = adj;
    const projT = op.totalScore + oppExp;
    if (projT < lowestOppProjTotal) lowestOppProjTotal = projT;
    if (isPoints && projT >= targetPts - 5) anyOppNearBust = true;
  }

  return {
    myVisible: getVisibleScore(me.board),
    myTotal: me.totalScore,
    numPlayers,
    isPoints,
    targetPts,
    isMatchDeciding: cfg.simpleEndgameMatchLogic !== false && (isFinalFixedRound || anyOppNearBust),
    lowestOppAdj,
    lowestOppProjTotal,
    oppDropBase,
    penaltyScale: cfg.simpleEndgameScale ?? 1.0,
    maxStallCap: cfg.simpleEndgameMaxCap ?? 9.5,
    safeMargin: cfg.simpleEndgameSafeMargin ?? 7.0,
    turnCounter: state.turnCounter || 0,
    roundNumber: state.roundNumber || 1,
  };
}

/**
 * Evaluate Profi v4's human-teachable closing risk for a concrete closing score `finalS`:
 *  - margin = lowestOppAdj - finalS
 *  - estDoubProb = clamp(0..0.95, 0.52 - margin / (2 * safeMargin))
 *  - base doubling penalty = estDoubProb * finalS (plus danger-zone & matchball logic)
 */
export function evalSimpleEndgameRisk(egCtx, finalS) {
  if (!egCtx) {
    return {
      penalty: 0,
      estDoubProb: 0,
      margin: Infinity,
      inDangerZone: false,
      comebackStall: false,
      safeClose: false,
    };
  }

  let cap = egCtx.maxStallCap;
  const avgTurns = egCtx.turnCounter / Math.max(1, egCtx.roundNumber);
  if (avgTurns > 140) cap = Math.max(0, cap - (avgTurns - 140) * 0.3);

  const margin = egCtx.lowestOppAdj - finalS;
  let penalty = 0;
  let estDoubProb = 0;
  let inDangerZone = false;
  let comebackStall = false;
  let safeClose = false;

  if (finalS > 0) {
    estDoubProb = Math.max(0, Math.min(0.95, 0.52 - margin / (egCtx.safeMargin * 2)));
    penalty = estDoubProb * finalS;
    if (egCtx.isPoints && egCtx.myTotal + finalS * 2 >= egCtx.targetPts && estDoubProb > 0.15) {
      penalty += 7.0 * estDoubProb;
      inDangerZone = true;
    }
  }

  if (egCtx.isMatchDeciding) {
    const myProj = egCtx.myTotal + finalS + estDoubProb * finalS;
    if (myProj > egCtx.lowestOppProjTotal + 2.5) {
      penalty += 6.5;
      comebackStall = true;
    } else if (myProj < egCtx.lowestOppProjTotal - 2.0 && estDoubProb < 0.25) {
      penalty -= 2.5;
      safeClose = true;
    }
  }

  const scale = egCtx.penaltyScale ?? 1.0;
  return {
    penalty: Math.min(cap, penalty) * scale,
    estDoubProb,
    margin,
    inDangerZone,
    comebackStall,
    safeClose,
  };
}

function clamp01(x) {
  const n = Number(x);
  if (!Number.isFinite(n)) return DEFAULT_ADAPTIVE_SKILL;
  return Math.max(0, Math.min(1, n));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Build a continuous, 100% fair bot configuration for any curriculum Elo (600..1500)
 * or legacy [0, 1] skill value. Delegates cleanly to `skill-curriculum.js`.
 */
export function createAdaptiveBotConfig(rawSkillOrElo) {
  const num = Number(rawSkillOrElo);
  if (Number.isFinite(num) && num > 1.01) {
    return buildCurriculumBotConfig(PROFI_V4_FULL, num, { adaptive: true });
  }
  const skill = clamp01(num);
  // Legacy 0..1 mapping: [0, 1) -> curriculum [600..1500], 1.0 -> Godmode
  if (skill >= 0.999) {
    return {
      ...GODMODE_CONFIG,
      id: 'adaptive',
      label: 'Adaptiv (Godmode)',
      skillValue: 1,
    };
  }
  const elo = skillToElo(Math.min(1, skill / (2 / 3)));
  return buildCurriculumBotConfig(PROFI_V4_FULL, elo, { adaptive: true });
}

/**
 * Backwards-compatible tier metadata helper for [0, 1] skill or Elo values.
 */
export function getAdaptiveTierInfo(rawSkillOrElo) {
  const num = Number(rawSkillOrElo);
  if (Number.isFinite(num) && num > 1.01) {
    const info = getEloRankInfo(num);
    return { ...info, skill: eloToSkill(num) };
  }
  const skill = clamp01(num);
  const elo = skill >= 0.92 ? ELO_GODMODE : skillToElo(Math.min(1, skill / (2 / 3)));
  const info = getEloRankInfo(elo, skill >= 0.92);
  return { ...info, skill, percent: skill * 100 };
}

export function getDifficultySkillValue(difficulty) {
  if (difficulty === 'expert') return 1;
  const elo = difficultyToElo(difficulty);
  return eloToSkill(elo) * (2 / 3);
}

/**
 * Backwards-compatible skill update wrapper (internally uses Pairwise Elo).
 */
export function updateAdaptiveSkill(
  currentSkill,
  { myRank, totalPlayers, opponentDifficulties = [], gamesPlayed = 0 }
) {
  const skill = clamp01(currentSkill);
  const prevElo = skillToElo(Math.min(1, skill / (2 / 3)));
  const res = updatePairwiseElo(prevElo, {
    myRank,
    totalPlayers,
    opponentDifficulties,
    gamesPlayed,
  });
  const nextSkill = clamp01(eloToSkill(res.nextElo) * (2 / 3));
  return {
    prevSkill: skill,
    nextSkill,
    delta: nextSkill - skill,
    prevElo: res.prevElo,
    nextElo: res.nextElo,
    eloDelta: res.delta,
  };
}

export function getBotConfig(difficulty) {
  if (difficulty && typeof difficulty === 'object') {
    return difficulty;
  }
  if (typeof difficulty === 'string') {
    if (difficulty.startsWith('elo:')) {
      const elo = parseFloat(difficulty.slice(4));
      return buildCurriculumBotConfig(PROFI_V4_FULL, elo);
    }
    if (difficulty.startsWith('adaptive:')) {
      const val = parseFloat(difficulty.slice('adaptive:'.length));
      return createAdaptiveBotConfig(val);
    }
    if (BOT_DIFFICULTIES[difficulty]) {
      return BOT_DIFFICULTIES[difficulty];
    }
  }
  return BOT_DIFFICULTIES.medium;
}

/**
 * Taktik F zero-distortion tie-breaker for choosing WHICH hidden slot to replace
 * when placing a low card onto a face-down position (does NOT alter hiddenVal = 3.8).
 */
export function computeHiddenSlotTieBreaker(board, idx) {
  const col = idx % 4;
  const others = COLUMNS[col].filter((i) => i !== idx).map((i) => board[i]);
  const rev = others.filter((c) => !c.removed && c.revealed);

  if (rev.length === 2 && rev[0].value === rev[1].value) {
    if (rev[0].value < 0) return 1000; // Disarm negative pair (prevent mandatory negative triple!)
    if (rev[0].value > 0) return -1000; // Never overwrite the 3rd slot of a positive pair!
    return 100; // 0-0 pair
  }
  if (rev.length === 0) return 300; // Completely hidden [?, ?, ?] column
  if (rev.length === 2) return 150; // Dead mixed column (two distinct open values)
  // Exactly 1 revealed card in this column
  if (rev[0].value >= 5) return -100; // Keep high-card column open for pairs/triples
  if (rev[0].value < 0) return 20;
  return 50; // Low single (0..4)
}

/**
 * Taktik F priority score for choosing WHICH hidden card to reveal during MUST_FLIP.
 */
export function computeSmartFlipPriority(board, idx) {
  const col = idx % 4;
  const others = COLUMNS[col].filter((i) => i !== idx).map((i) => board[i]);
  const rev = others.filter((c) => !c.removed && c.revealed);

  if (rev.length === 2 && rev[0].value === rev[1].value) {
    if (rev[0].value > 0) return 200 + rev[0].value * 10; // Free shot at immediate positive triple
    if (rev[0].value < 0) return -1000; // Avoid triggering mandatory negative triple!
    return 30;
  }
  if (rev.length === 1 && rev[0].value >= 5) return 100 + rev[0].value; // High single: max info/pair EV
  if (rev.length === 0) return 60; // Clean [?, ?, ?] column
  if (rev.length === 1 && rev[0].value >= 0) return 40; // Low single
  if (rev.length === 2) return 20; // Dead mixed column
  return 10; // Single negative card
}

// ============================================================================
// Godmode v3 Helpers: Zero-Allocation Deterministic 3-Ply Expectimax,
// Exact Doubling-Risk Endgame Solver & Exact 1-Step Opponent Denial
// (Strictly reads publicly visible card states; never peeks at hidden values)
// ============================================================================

function normCdf(z) {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t) *
      Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}

function encodePublicBoardFlat(board) {
  const out = new Int8Array(12);
  for (let i = 0; i < 12; i++) {
    const c = board[i];
    out[i] = c.removed ? FLAT_REMOVED : c.revealed ? c.value : FLAT_HIDDEN;
  }
  return out;
}

function countHiddenFlat(b) {
  let h = 0;
  for (let i = 0; i < 12; i++) {
    if (b[i] === FLAT_HIDDEN) h++;
  }
  return h;
}

function applyFlatSwap(b, idx, val) {
  const old = b[idx];
  b[idx] = val;
  const c0 = idx % 4;
  const v0 = b[c0];
  const v1 = b[c0 + 4];
  const v2 = b[c0 + 8];
  if (v0 < 50 && v0 === v1 && v1 === v2) {
    b[c0] = FLAT_REMOVED;
    b[c0 + 4] = FLAT_REMOVED;
    b[c0 + 8] = FLAT_REMOVED;
    return (old + 128) | 0x1000;
  }
  return old + 128;
}

function undoFlatSwap(b, idx, undo, val) {
  if (undo & 0x1000) {
    const c0 = idx % 4;
    b[c0] = val;
    b[c0 + 4] = val;
    b[c0 + 8] = val;
  }
  b[idx] = (undo & 0xff) - 128;
}

function getBestFlipFlat(b) {
  let bestIdx = -1;
  let bestPrio = -99999;
  for (let c = 0; c < 4; c++) {
    const v0 = b[c];
    const v1 = b[c + 4];
    const v2 = b[c + 8];
    if (v0 === FLAT_REMOVED) continue;
    let hIdx = -1;
    if (v0 === FLAT_HIDDEN) hIdx = c;
    else if (v1 === FLAT_HIDDEN) hIdx = c + 4;
    else if (v2 === FLAT_HIDDEN) hIdx = c + 8;
    if (hIdx === -1) continue;

    let rCount = 0;
    let r0 = 0;
    let r1 = 0;
    if (c !== hIdx && v0 < 50) {
      r0 = v0;
      rCount++;
    }
    if (c + 4 !== hIdx && v1 < 50) {
      if (rCount === 0) r0 = v1;
      else r1 = v1;
      rCount++;
    }
    if (c + 8 !== hIdx && v2 < 50) {
      if (rCount === 0) r0 = v2;
      else r1 = v2;
      rCount++;
    }

    let prio;
    if (rCount === 2 && r0 === r1) prio = r0 > 0 ? 200 + r0 * 10 : r0 < 0 ? -1000 : 30;
    else if (rCount === 1 && r0 >= 5) prio = 100 + r0;
    else if (rCount === 0) prio = 60;
    else if (rCount === 1 && r0 >= 0) prio = 40;
    else if (rCount === 2) prio = 20;
    else prio = 10;

    if (prio > bestPrio) {
      bestPrio = prio;
      bestIdx = hIdx;
    }
  }
  return bestIdx;
}

/**
 * Zero-allocation exact 1-turn expected future improvement E_c[max(bestSwap(B, c), 0)] on flat board `b`.
 * Captures worst-open-card replacement, hidden-slot value, both [v,v,?] and [v,v,open]
 * triple jackpots, and high-pair building opportunities.
 */
function exact1TurnRawEVFlat(b, hiddenVal) {
  let hc = 0;
  let maxOpen = -999;
  let pCount = 0;
  const pVals = [0, 0, 0, 0];
  const pThird = [0, 0, 0, 0];
  let sCount = 0;
  const sVals = [0, 0, 0, 0];

  for (let c = 0; c < 4; c++) {
    const v0 = b[c];
    const v1 = b[c + 4];
    const v2 = b[c + 8];
    if (v0 === FLAT_REMOVED) continue;
    let rCount = 0;
    let r0 = 0;
    let r1 = 0;
    let r2 = 0;
    if (v0 === FLAT_HIDDEN) {
      hc++;
    } else {
      r0 = v0;
      rCount++;
      if (v0 > maxOpen) maxOpen = v0;
    }
    if (v1 === FLAT_HIDDEN) {
      hc++;
    } else {
      if (rCount === 0) r0 = v1;
      else r1 = v1;
      rCount++;
      if (v1 > maxOpen) maxOpen = v1;
    }
    if (v2 === FLAT_HIDDEN) {
      hc++;
    } else {
      if (rCount === 0) r0 = v2;
      else if (rCount === 1) r1 = v2;
      else r2 = v2;
      rCount++;
      if (v2 > maxOpen) maxOpen = v2;
    }

    if (rCount === 2 && r0 === r1) {
      pVals[pCount] = r0;
      pThird[pCount] = hiddenVal;
      pCount++;
    } else if (rCount === 3) {
      if (r0 === r1 && r2 !== r0) {
        pVals[pCount] = r0;
        pThird[pCount] = r2;
        pCount++;
      } else if (r0 === r2 && r1 !== r0) {
        pVals[pCount] = r0;
        pThird[pCount] = r1;
        pCount++;
      } else if (r1 === r2 && r0 !== r1) {
        pVals[pCount] = r1;
        pThird[pCount] = r0;
        pCount++;
      }
    } else if (rCount === 1 && r0 >= 5) {
      sVals[sCount++] = r0;
    }
  }

  if (hc === 0) return 0;
  const pairTempo = Math.min(1, (hc + 1) / 5);
  const bestBase = maxOpen > hiddenVal ? maxOpen : hiddenVal;
  let wSum = 0;

  for (let k = 0; k < 15; k++) {
    const v = k - 2;
    let bestGain = bestBase - v;
    if (v > 0) {
      for (let p = 0; p < pCount; p++) {
        if (pVals[p] === v) {
          const tg = pThird[p] + 2 * v;
          if (tg > bestGain) bestGain = tg;
        }
      }
    }
    if (v >= 5 && maxOpen > -999) {
      for (let s = 0; s < sCount; s++) {
        if (sVals[s] === v) {
          const pg = maxOpen - v + 0.55 * v * pairTempo;
          if (pg > bestGain) bestGain = pg;
        }
      }
    }
    if (bestGain > 0) wSum += STATIC_DECK_COUNTS[k] * bestGain;
  }
  return wSum / STATIC_DECK_TOTAL;
}

/**
 * Deterministic 3-Ply future board EV (2 full future self-turns: B1 -> B2 -> exact1TurnRawEV(B2)):
 *   - gamma <= 0: falls back immediately to exact 1-turn EV (2-ply from root)
 *   - gamma > 0:  evaluates exact 15-way flip branch + deduplicated top strategic swap slots per drawn card
 */
function exactFutureBoardEVFlat(b, hiddenVal, gamma) {
  const hc = countHiddenFlat(b);
  if (hc === 0) return 0;
  if (gamma <= 0) return exact1TurnRawEVFlat(b, hiddenVal);

  // 1. Precompute exact flip branch for future turn 1 (averaged over all 15 revealed values)
  const fIdx = getBestFlipFlat(b);
  let flipTurn1EV = 0;
  if (fIdx >= 0) {
    let fSum = 0;
    for (let k = 0; k < 15; k++) {
      const v1 = k - 2;
      const undo = applyFlatSwap(b, fIdx, v1);
      const immT = undo & 0x1000 ? (v1 > 0 ? 3 * v1 : v1 < 0 ? 3 * v1 - 2 : 0) : 0;
      const ev2 = exact1TurnRawEVFlat(b, hiddenVal);
      undoFlatSwap(b, fIdx, undo, v1);
      fSum += STATIC_DECK_COUNTS[k] * (immT + gamma * ev2);
    }
    flipTurn1EV = fSum / STATIC_DECK_TOTAL;
  }

  // 2. Identify strategically distinct candidate slots on `b` (at most 5 unique slots per draw)
  let maxOpenIdx = -1;
  let maxOpenVal = -999;
  let maxNonPairIdx = -1;
  let maxNonPairVal = -999;
  let bestHiddenIdx = -1;
  let bestHiddenTb = -9999;
  const pairSlotByVal = new Int8Array(15).fill(-1);
  const buildPairSlotByVal = new Int8Array(15).fill(-1);

  for (let c = 0; c < 4; c++) {
    const i0 = c;
    const i1 = c + 4;
    const i2 = c + 8;
    const v0 = b[i0];
    const v1 = b[i1];
    const v2 = b[i2];
    if (v0 === FLAT_REMOVED) continue;

    let rCount = 0;
    if (v0 < 50) rCount++;
    if (v1 < 50) rCount++;
    if (v2 < 50) rCount++;

    if (rCount >= 2) {
      if (v0 < 50 && v0 === v1 && v2 !== v0) pairSlotByVal[v0 + 2] = i2;
      else if (v0 < 50 && v0 === v2 && v1 !== v0) pairSlotByVal[v0 + 2] = i1;
      else if (v1 < 50 && v1 === v2 && v0 !== v1) pairSlotByVal[v1 + 2] = i0;
    }

    const idxs = [i0, i1, i2];
    const vs = [v0, v1, v2];
    for (let j = 0; j < 3; j++) {
      const v = vs[j];
      const o1 = vs[(j + 1) % 3];
      const o2 = vs[(j + 2) % 3];
      if (v < 50) {
        if (v > maxOpenVal) {
          maxOpenVal = v;
          maxOpenIdx = idxs[j];
        }
        const inHighPair = v >= 5 && (o1 === v || o2 === v);
        if (!inHighPair && v > maxNonPairVal) {
          maxNonPairVal = v;
          maxNonPairIdx = idxs[j];
        }
        if (rCount === 2) {
          const otherRev = o1 < 50 ? o1 : o2;
          if (otherRev >= 5 && otherRev !== v) buildPairSlotByVal[otherRev + 2] = idxs[j];
        }
      } else if (v === FLAT_HIDDEN) {
        let tb = 300;
        if (o1 < 50 && o2 < 50) {
          tb = o1 === o2 ? (o1 < 0 ? 1000 : o1 > 0 ? -1000 : 100) : 150;
        } else if (o1 < 50 || o2 < 50) {
          const ov = o1 < 50 ? o1 : o2;
          tb = ov >= 5 ? -100 : ov < 0 ? 20 : 50;
        }
        if (tb > bestHiddenTb) {
          bestHiddenTb = tb;
          bestHiddenIdx = idxs[j];
        }
      }
    }
  }

  let wSum = 0;
  const candBuf = new Int8Array(5);

  for (let k = 0; k < 15; k++) {
    const c1 = k - 2;
    let bestTurn1 = flipTurn1EV;
    let nCands = 0;

    const addCand = (idx) => {
      if (idx < 0) return;
      for (let i = 0; i < nCands; i++) {
        if (candBuf[i] === idx) return;
      }
      candBuf[nCands++] = idx;
    };
    addCand(maxOpenIdx);
    addCand(maxNonPairIdx);
    addCand(bestHiddenIdx);
    addCand(pairSlotByVal[k]);
    addCand(buildPairSlotByVal[k]);

    for (let i = 0; i < nCands; i++) {
      const idx = candBuf[i];
      const oldV = b[idx];
      const curVal = oldV === FLAT_HIDDEN ? hiddenVal : oldV;
      const undo = applyFlatSwap(b, idx, c1);
      const immT = undo & 0x1000 ? (c1 > 0 ? 3 * c1 : c1 < 0 ? 3 * c1 - 2 : 0) : 0;
      const ev2 = exact1TurnRawEVFlat(b, hiddenVal);
      undoFlatSwap(b, idx, undo, c1);
      const val = curVal - c1 + immT + gamma * ev2;
      if (val > bestTurn1) bestTurn1 = val;
    }

    wSum += STATIC_DECK_COUNTS[k] * bestTurn1;
  }

  return wSum / STATIC_DECK_TOTAL;
}

/**
 * Fast D6+S4 swap score used internally for opponent response & final-turn modeling.
 * Strictly reads only revealed cells (100% fair).
 */
function fastOppSwapScore(board, incoming, hiddenVal, isFinalTurn, refCfg) {
  const hc = countHiddenCards(board);
  const disc = computeEarlyHighDiscount(hc, isFinalTurn, refCfg);
  const pairTempo = computePairTempoFactor(hc, isFinalTurn);
  const highCap = refCfg.earlyHighCardCap ?? 4;
  let bestScore = -Infinity;

  for (let idx = 0; idx < 12; idx++) {
    const cell = board[idx];
    if (cell.removed) continue;
    const col = COLUMNS[idx % 4];
    const oA = col[0] === idx ? board[col[1]] : board[col[0]];
    const oB = col[2] === idx ? board[col[1]] : board[col[2]];

    let gain =
      cell.revealed && disc > 0
        ? computeEffectiveOpenValue(cell.value, disc, highCap) -
          computeEffectiveOpenValue(incoming, disc, highCap)
        : (cell.revealed ? cell.value : hiddenVal) - incoming;

    const aRev = !oA.removed && oA.revealed;
    const bRev = !oB.removed && oB.revealed;
    if (aRev && bRev && oA.value === incoming && oB.value === incoming) {
      gain += incoming > 0 ? 3 * incoming : incoming < 0 ? 3 * incoming - 2.0 : 0;
    } else {
      if (
        cell.revealed &&
        cell.value >= 5 &&
        ((aRev && oA.value === cell.value) || (bRev && oB.value === cell.value))
      ) {
        gain -= refCfg.highPairBreakScale * cell.value * pairTempo;
      }
      if (!isFinalTurn && aRev !== bRev) {
        const ov = aRev ? oA.value : oB.value;
        if (ov === incoming) {
          if (incoming >= 5 && cell.revealed) {
            gain += refCfg.highPairBuildScale * incoming * pairTempo;
          } else if (incoming >= 2 && incoming < 5) {
            gain += 0.3;
          }
        }
      }
    }
    if (gain > bestScore) bestScore = gain;
  }
  return bestScore;
}

/**
 * Exact 1-step opponent-response denial table:
 * For each card value c (-2..12), computes how much EXTRA EV the immediate next player
 * gains from seeing c on top of the discard pile vs drawing blindly from the deck.
 */
function computeExactOppModel(nextBoard, isFinalTurn) {
  const refCfg = BOT_DIFFICULTIES.expert;
  const hc = countHiddenCards(nextBoard);
  const hiddenVal = isFinalTurn ? DECK_EXPECTED_VALUE : refCfg.hiddenValueNormal;
  const flipB = computeEarlyFlipBonus(hc, isFinalTurn, refCfg);
  const scores = new Float64Array(15);
  let wSum = 0;
  for (let k = 0; k < 15; k++) {
    const sc = fastOppSwapScore(nextBoard, k - 2, hiddenVal, isFinalTurn, refCfg);
    scores[k] = sc;
    wSum += STATIC_DECK_COUNTS[k] * Math.max(sc, hc > 0 ? flipB : -Infinity);
  }
  const oppEv = wSum / STATIC_DECK_TOTAL;
  const extra = new Float64Array(15);
  let avgExtraW = 0;
  for (let k = 0; k < 15; k++) {
    const ex = Math.max(0, scores[k] - oppEv);
    extra[k] = ex;
    avgExtraW += STATIC_DECK_COUNTS[k] * ex;
  }
  return { extra, avgExtra: avgExtraW / STATIC_DECK_TOTAL };
}

/**
 * Precompute each opponent's exact final-turn score distribution (mean & std)
 * when I end the round (accounting for exact 1-turn final improvement).
 */
function precomputeOppFinalDistributions(state, myIdx) {
  const refCfg = BOT_DIFFICULTIES.expert;
  const numPlayers = state.players.length;
  const opps = [];
  for (let i = 0; i < numPlayers; i++) {
    if (i === myIdx) continue;
    const op = state.players[i];
    const oh = countHiddenCards(op.board);
    const vis = getVisibleScore(op.board);
    let deckImpSum = 0;
    const swapScores = new Float64Array(15);
    for (let k = 0; k < 15; k++) {
      const sc = fastOppSwapScore(op.board, k - 2, DECK_EXPECTED_VALUE, true, refCfg);
      swapScores[k] = sc;
      deckImpSum += STATIC_DECK_COUNTS[k] * Math.max(0, sc);
    }
    const deckImp = deckImpSum / STATIC_DECK_TOTAL;
    const isImmediateNext = i === (myIdx + 1) % numPlayers;
    const baseImp = isImmediateNext ? deckImp : deckImp + 0.5;
    opps.push({
      totalScore: op.totalScore,
      isImmediateNext,
      baseMean: vis + oh * DECK_EXPECTED_VALUE - baseImp,
      deckImp,
      swapScores,
      std: Math.sqrt(Math.max(1.5, oh * STATIC_DECK_VARIANCE + 4.0)),
    });
  }
  return opps;
}

/**
 * Exact analytical doubling + match-point closing risk breakdown for ending the round
 * with final score `finalS` while handing `discardCardForNext` (or null if hidden)
 * to the immediate next player.
 */
function computeExactCloseDetails(state, myIdx, finalS, discardCardForNext, oppFinalDists, maxStallCap) {
  const me = state.players[myIdx];
  const isPoints = state.settings.endMode === 'points';
  const targetPts = state.settings.targetPoints || 100;
  const isFinalFixedRound = !isPoints && state.roundNumber >= (state.settings.targetRounds || 5);

  let probAllStrictlyHigher = 1.0;
  let anyOppNearBust = false;
  let lowestOppProjTotal = Infinity;

  for (let i = 0; i < oppFinalDists.length; i++) {
    const o = oppFinalDists[i];
    let oppMean = o.baseMean;
    if (o.isImmediateNext && typeof discardCardForNext === 'number') {
      const extraFromDisc = Math.max(0, o.swapScores[discardCardForNext + 2] - o.deckImp);
      oppMean -= extraFromDisc;
    }
    if (finalS > 0) {
      const z = (finalS + 0.5 - oppMean) / o.std;
      probAllStrictlyHigher *= 1 - normCdf(z);
    }
    const projT = o.totalScore + oppMean;
    if (projT < lowestOppProjTotal) lowestOppProjTotal = projT;
    if (isPoints && projT >= targetPts - 5) anyOppNearBust = true;
  }

  const pDoubled = finalS > 0 ? 1 - probAllStrictlyHigher : 0;
  let penalty = pDoubled * finalS;
  let inDangerZone = false;
  let comebackStall = false;
  let safeClose = false;

  // Match-point bust danger when doubling would cross targetPoints
  if (isPoints && finalS > 0 && me.totalScore + finalS * 2 >= targetPts && pDoubled > 0.12) {
    penalty += 8.0 * pDoubled;
    inDangerZone = true;
  }

  // Match-deciding round: Comeback-Stall vs Safe Closer Mode
  const isMatchDeciding = isFinalFixedRound || anyOppNearBust;
  const myProjTotal = me.totalScore + finalS + pDoubled * finalS;
  if (isMatchDeciding) {
    if (myProjTotal > lowestOppProjTotal + 2.5) {
      penalty += 6.5;
      comebackStall = true;
    } else if (myProjTotal < lowestOppProjTotal - 2.0 && pDoubled < 0.25) {
      penalty -= 2.5;
      safeClose = true;
    }
  }

  return {
    penalty: Math.min(maxStallCap, penalty),
    pDoubled,
    inDangerZone,
    comebackStall,
    safeClose,
  };
}

function computeExactClosePenalty(state, myIdx, finalS, discardCardForNext, oppFinalDists, maxStallCap) {
  return computeExactCloseDetails(state, myIdx, finalS, discardCardForNext, oppFinalDists, maxStallCap)
    .penalty;
}

/**
 * Build Godmode v3 auxiliary context (3-Ply flat board, exact opponent model, exact endgame
 * distributions & flip caches). Shared between chooseBotAction() and the Trainer evaluator
 * to guarantee 100% mathematical parity with zero duplicated lookahead code.
 */
export function buildGodmodeContext(state, playerIndex, cfg, hiddenVal) {
  const player = state.players[playerIndex];
  const isFinalTurn = state.roundEnderIndex !== null;
  const numPlayers = state.players.length;
  const nextPlayer = state.players[(playerIndex + 1) % numPlayers];
  const hiddenCount = countHiddenCards(player.board);

  const w2 = !isFinalTurn && cfg.twoPlyWeight > 0 ? cfg.twoPlyWeight : 0;
  const gamma = !isFinalTurn && cfg.threePlyGamma > 0 ? cfg.threePlyGamma : 0;
  const exactDw =
    cfg.exactDenialWeight > 0 && nextPlayer && nextPlayer.id !== player.id
      ? cfg.exactDenialWeight / Math.max(1, numPlayers - 1)
      : 0;
  const useExactEG = !isFinalTurn && hiddenCount === 1 && Boolean(cfg.useExactEndgame);

  if (!(w2 > 0 || exactDw > 0 || useExactEG)) {
    return null;
  }

  const flatBoard = w2 > 0 ? encodePublicBoardFlat(player.board) : null;
  const baseFutureEV = w2 > 0 ? exactFutureBoardEVFlat(flatBoard, hiddenVal, gamma) : 0;

  let flipFutureDelta = 0;
  if (w2 > 0 && hiddenCount > 0) {
    const fIdx = getBestFlipFlat(flatBoard);
    if (fIdx >= 0) {
      let evSum = 0;
      for (let k = 0; k < 15; k++) {
        const w = STATIC_DECK_COUNTS[k];
        const v = k - 2;
        const undo = applyFlatSwap(flatBoard, fIdx, v);
        const immTriple = undo & 0x1000 ? (v > 0 ? 3 * v : v < 0 ? 3 * v - 2.0 : 0) : 0;
        const ev = exactFutureBoardEVFlat(flatBoard, hiddenVal, gamma);
        undoFlatSwap(flatBoard, fIdx, undo, v);
        evSum += w * (immTriple + w2 * (ev - baseFutureEV));
      }
      flipFutureDelta = evSum / STATIC_DECK_TOTAL;
    }
  }

  const oppModel = exactDw > 0 ? computeExactOppModel(nextPlayer.board, isFinalTurn) : null;
  const heuristicDenialScale =
    cfg.exactDenialWeight > 0 ? Math.max(0, 1 - cfg.exactDenialWeight / 0.85) : 1;

  let oppFinalDists = null;
  let flipEndgameCache = null;
  let flipPDoubledCache = null;
  let maxStallCap = 9.0;
  const visScore = useExactEG ? getVisibleScore(player.board) : 0;

  if (useExactEG) {
    // Runaway-standoff guard only on extreme rounds (never triggers in normal play)
    const avgTurnsPerRound = (state.turnCounter || 0) / Math.max(1, state.roundNumber || 1);
    if (avgTurnsPerRound > 140) {
      maxStallCap = Math.max(0, 9.0 - (avgTurnsPerRound - 140) * 0.3);
    }
    oppFinalDists = precomputeOppFinalDistributions(state, playerIndex);
    flipEndgameCache = new Float64Array(15);
    flipPDoubledCache = new Float64Array(15);
    const lastHiddenIdx = player.board.findIndex((c) => !c.removed && !c.revealed);
    const others = COLUMNS[lastHiddenIdx % 4]
      .filter((i) => i !== lastHiddenIdx)
      .map((i) => player.board[i]);
    const hasPair =
      others.every((c) => !c.removed && c.revealed) && others[0].value === others[1].value;
    const pairV = hasPair ? others[0].value : 999;

    for (let d = 0; d < 15; d++) {
      const cv = d - 2;
      let penSum = 0;
      let pSum = 0;
      for (let k = 0; k < 15; k++) {
        const w = STATIC_DECK_COUNTS[k];
        const v = k - 2;
        const finalS = v === pairV ? visScore - 2 * v : visScore + v;
        const det = computeExactCloseDetails(
          state,
          playerIndex,
          finalS,
          cv,
          oppFinalDists,
          maxStallCap
        );
        penSum += w * det.penalty;
        pSum += w * det.pDoubled;
      }
      flipEndgameCache[d] = penSum / STATIC_DECK_TOTAL;
      flipPDoubledCache[d] = pSum / STATIC_DECK_TOTAL;
    }
  }

  return {
    state,
    playerIndex,
    w2,
    gamma,
    flatBoard,
    baseFutureEV,
    flipFutureDelta,
    exactDw,
    oppModel,
    heuristicDenialScale,
    useExactEG,
    visScore,
    oppFinalDists,
    flipEndgameCache,
    flipPDoubledCache,
    maxStallCap,
  };
}

/**
 * Evaluate the 3-Ply future-EV delta of swapping `incomingValue` into `idx` on `godCtx.flatBoard`.
 */
export function evalGodmodeSwapFutureDelta(godCtx, idx, incomingValue, hiddenVal) {
  if (!godCtx || !(godCtx.w2 > 0) || !godCtx.flatBoard) return 0;
  const undo = applyFlatSwap(godCtx.flatBoard, idx, incomingValue);
  const ev = exactFutureBoardEVFlat(godCtx.flatBoard, hiddenVal, godCtx.gamma);
  undoFlatSwap(godCtx.flatBoard, idx, undo, incomingValue);
  return godCtx.w2 * (ev - godCtx.baseFutureEV);
}

/**
 * Evaluate exact doubling-risk & match-point closing breakdown for ending on `finalS`.
 */
export function evalGodmodeCloseRisk(godCtx, finalS, discardCardForNext) {
  if (!godCtx || !godCtx.useExactEG) {
    return { penalty: 0, pDoubled: 0, inDangerZone: false, comebackStall: false, safeClose: false };
  }
  return computeExactCloseDetails(
    godCtx.state,
    godCtx.playerIndex,
    finalS,
    discardCardForNext,
    godCtx.oppFinalDists,
    godCtx.maxStallCap
  );
}

/**
 * Choose the next legal action for a bot given the current game state.
 * Uses only information legally visible to that player (never peeks at hidden cards).
 */
export function chooseBotAction(state, playerId, difficulty = 'medium', rng = Math.random) {
  const cfg = getBotConfig(difficulty);
  const playerIndex = state.players.findIndex((p) => p.id === playerId);
  if (playerIndex === -1) return null;
  const player = state.players[playerIndex];

  // 1. Initial 2-card flip
  if (state.phase === PHASES.SETUP_FLIP) {
    const hiddenIndices = [];
    for (let i = 0; i < 12; i++) {
      if (!player.board[i].removed && !player.board[i].revealed) {
        hiddenIndices.push(i);
      }
    }
    if (hiddenIndices.length === 0) return null;

    const spreadSetup =
      cfg.spreadSetup !== undefined
        ? Boolean(cfg.spreadSetup)
        : cfg.id !== 'easy' && (typeof cfg.skillValue !== 'number' || cfg.skillValue >= 0.16);
    if (player.setupFlipsDone === 1 && spreadSetup) {
      const revealedCols = new Set();
      for (let i = 0; i < 12; i++) {
        if (player.board[i].revealed) revealedCols.add(i % 4);
      }
      const otherColIndices = hiddenIndices.filter((i) => !revealedCols.has(i % 4));
      if (otherColIndices.length > 0) {
        return {
          type: 'setup_flip',
          cellIndex: otherColIndices[Math.floor(rng() * otherColIndices.length)],
        };
      }
    }

    return {
      type: 'setup_flip',
      cellIndex: hiddenIndices[Math.floor(rng() * hiddenIndices.length)],
    };
  }

  // 5. Fast path for MUST_FLIP (empirically verified: Taktik F beats shallow flip lookahead!)
  if (state.phase === PHASES.MUST_FLIP) {
    const bestFlip = chooseBestFlipIndex(player.board, cfg, rng);
    return { type: 'flip_card', cellIndex: bestFlip };
  }

  const isFinalTurn = state.roundEnderIndex !== null;
  const numPlayers = state.players.length;
  const nextPlayer = state.players[(playerIndex + 1) % numPlayers];
  const hiddenCount = countHiddenCards(player.board);

  const matchCtx = analyzeMatchContext(state, playerIndex, cfg, DECK_EXPECTED_VALUE);
  const hiddenVal = isFinalTurn
    ? DECK_EXPECTED_VALUE
    : cfg.hiddenValueNormal + matchCtx.hiddenValShift;

  // Build Godmode v3.1 context (only when active) and Profi v4 human-teachable endgame context
  const godCtx = buildGodmodeContext(state, playerIndex, cfg, hiddenVal);
  const simpleEgCtx =
    godCtx && godCtx.useExactEG ? null : buildSimpleEndgameContext(state, playerIndex, cfg);

  // 2. Decide whether to draw from discard pile or deck
  if (state.phase === PHASES.CHOOSE_DRAW) {
    const discardTop =
      state.discardPile && state.discardPile.length > 0
        ? state.discardPile[state.discardPile.length - 1]
        : state.discardTop;

    if (typeof discardTop === 'number') {
      const bestSwap = evaluateBestSwap(
        player.board,
        discardTop,
        hiddenVal,
        isFinalTurn,
        matchCtx,
        nextPlayer,
        cfg,
        rng,
        godCtx,
        simpleEgCtx
      );

      const dynamicThreshold =
        bestSwap && bestSwap.completesProfitableTriple
          ? 0.5
          : isFinalTurn
            ? Math.min(cfg.discardMinGain, 2.0)
            : cfg.discardMinGain;

      const expectimaxBlend = cfg.useExpectimaxDraw ? (cfg.expectimaxBlend ?? 1.0) : 0;
      if (expectimaxBlend > 0) {
        const expectedDeckGain = computeExpectedDeckGain(
          player.board,
          hiddenVal,
          isFinalTurn,
          matchCtx,
          nextPlayer,
          cfg,
          godCtx,
          simpleEgCtx
        );
        // Guard against negative/zero-EV discard ping-pong when active endgame stalling is enabled
        const minAccept =
          cfg.useExactEndgame || cfg.useSimpleEndgame
            ? Math.max(0.05, expectedDeckGain)
            : expectedDeckGain;
        const effectiveThreshold =
          expectimaxBlend >= 1
            ? minAccept
            : lerp(dynamicThreshold, minAccept, expectimaxBlend);
        if (bestSwap && bestSwap.score > effectiveThreshold) {
          return { type: 'draw_discard' };
        }
        return { type: 'draw_deck' };
      }

      if (bestSwap && bestSwap.score > dynamicThreshold) {
        return { type: 'draw_discard' };
      }
    }
    return { type: 'draw_deck' };
  }

  // 3. Must place card taken from discard pile
  if (state.phase === PHASES.PLACE_DISCARD) {
    const bestSwap = evaluateBestSwap(
      player.board,
      state.drawnCard,
      hiddenVal,
      isFinalTurn,
      matchCtx,
      nextPlayer,
      cfg,
      rng,
      godCtx,
      simpleEgCtx
    );
    if (bestSwap) {
      return { type: 'swap_card', cellIndex: bestSwap.cellIndex };
    }
    const fallbackIdx = player.board.findIndex((c) => !c.removed);
    return { type: 'swap_card', cellIndex: fallbackIdx };
  }

  // 4. Drawn card from deck: swap OR discard + flip hidden
  if (state.phase === PHASES.DECIDE_DRAWN) {
    const drawn = state.drawnCard;
    const bestSwap = evaluateBestSwap(
      player.board,
      drawn,
      hiddenVal,
      isFinalTurn,
      matchCtx,
      nextPlayer,
      cfg,
      rng,
      godCtx,
      simpleEgCtx
    );

    if (hiddenCount === 0) {
      return { type: 'swap_card', cellIndex: bestSwap.cellIndex };
    }

    const discardBaseline = computeDiscardBaseline(
      drawn,
      hiddenCount,
      isFinalTurn,
      matchCtx,
      nextPlayer,
      player.id,
      cfg,
      godCtx,
      simpleEgCtx
    );

    if (bestSwap && bestSwap.score > discardBaseline) {
      return { type: 'swap_card', cellIndex: bestSwap.cellIndex };
    }

    return { type: 'discard_drawn' };
  }

  return null;
}

function computeDiscardBaseline(
  cardValue,
  hiddenCount,
  isFinalTurn,
  matchCtx,
  nextPlayer,
  myId,
  cfg,
  godCtx = null,
  simpleEgCtx = null
) {
  if (hiddenCount === 0) return -Infinity;
  let baseline = 0;

  if (hiddenCount === 1 && !isFinalTurn) {
    if (godCtx && godCtx.useExactEG) {
      baseline -= godCtx.flipEndgameCache[cardValue + 2];
    } else if (simpleEgCtx) {
      baseline -= evalSimpleEndgameRisk(simpleEgCtx, simpleEgCtx.myVisible + DECK_EXPECTED_VALUE).penalty;
    } else if (matchCtx.stallUrgency > 0) {
      baseline -= matchCtx.stallUrgency;
    } else if (matchCtx.closeUrgency > 0) {
      baseline += matchCtx.closeUrgency;
    }
  }

  // D6: Early-game information & tempo value of flipping a hidden card
  baseline += computeEarlyFlipBonus(hiddenCount, isFinalTurn, cfg);

  // Godmode 3-ply exact 15-way flip lookahead delta
  if (godCtx && godCtx.w2 > 0) {
    baseline += godCtx.flipFutureDelta;
  }

  const denScale = cfg.denialScale ?? 1.0;
  if (godCtx && godCtx.oppModel) {
    baseline -= godCtx.exactDw * godCtx.oppModel.extra[cardValue + 2];
    if (
      godCtx.heuristicDenialScale > 0 &&
      cfg.useNextPlayerDenial &&
      denScale > 0 &&
      nextPlayer &&
      nextPlayer.id !== myId
    ) {
      baseline -=
        godCtx.heuristicDenialScale * denScale * computeDiscardFeedPenalty(cardValue, nextPlayer.board);
    }
  } else if (cfg.useNextPlayerDenial && denScale > 0 && nextPlayer && nextPlayer.id !== myId) {
    baseline -= denScale * computeDiscardFeedPenalty(cardValue, nextPlayer.board);
  }

  return baseline;
}

/**
 * Exact Expectimax expected gain of drawing blindly from the draw pile,
 * averaged over all 15 possible card values (-2..12) weighted by the standard 150-card deck.
 */
function computeExpectedDeckGain(
  board,
  hiddenVal,
  isFinalTurn,
  matchCtx,
  nextPlayer,
  cfg,
  godCtx = null,
  simpleEgCtx = null
) {
  const hiddenCount = countHiddenCards(board);
  const detCfg = cfg.noise > 0 ? { ...cfg, noise: 0 } : cfg;
  const zeroRng = () => 0.5;

  let weightedSum = 0;

  for (let k = 0; k < 15; k++) {
    const w = STATIC_DECK_COUNTS[k];
    const cardVal = k - 2;
    const swap = evaluateBestSwap(
      board,
      cardVal,
      hiddenVal,
      isFinalTurn,
      matchCtx,
      nextPlayer,
      detCfg,
      zeroRng,
      godCtx,
      simpleEgCtx
    );
    const discardBase = computeDiscardBaseline(
      cardVal,
      hiddenCount,
      isFinalTurn,
      matchCtx,
      nextPlayer,
      null,
      detCfg,
      godCtx,
      simpleEgCtx
    );
    const bestActionScore = Math.max(swap ? swap.score : -Infinity, discardBase);
    weightedSum += w * bestActionScore;
  }

  return weightedSum / STATIC_DECK_TOTAL;
}

/**
 * Analyze current-round doubling risk and match-level standing (totalScore vs targetPoints/targetRounds).
 */
function analyzeMatchContext(state, playerIndex, cfg, expectedHiddenVal = DECK_EXPECTED_VALUE) {
  const result = {
    stallUrgency: 0,
    closeUrgency: 0,
    hiddenValShift: 0,
  };

  if (state.roundEnderIndex !== null) {
    return result;
  }

  const numPlayers = state.players.length;
  const me = state.players[playerIndex];
  const myHidden = countHiddenCards(me.board);
  const myVisible = getVisibleScore(me.board);
  const myExpectedRound = myVisible + myHidden * expectedHiddenVal;

  // Casual restraint for Easy bot: don't blindly end the round while sitting on high open cards
  if (cfg.casualEndgameRestraint) {
    if (myHidden === 1) {
      const maxOpen = getMaxRevealedCard(me.board);
      if (myVisible >= 22 || maxOpen >= 9) {
        result.stallUrgency = 6.5;
      } else if (myVisible >= 15 || maxOpen >= 7) {
        result.stallUrgency = 3.2;
      }
    } else if (myHidden === 2) {
      const maxOpen = getMaxRevealedCard(me.board);
      if (maxOpen >= 9) {
        result.hiddenValShift = -0.8;
      }
    }
    return result;
  }

  if (!cfg.useEndgameControl || myHidden !== 1) {
    return result;
  }

  const isPointsMode = state.settings.endMode === 'points';
  const targetPoints = state.settings.targetPoints || 100;
  const isFinalFixedRound =
    !isPointsMode && state.roundNumber >= (state.settings.targetRounds || 5);

  let lowestOppRound = Infinity;
  let lowestProjectedTotal = me.totalScore + myExpectedRound;
  let overallLeaderIdx = playerIndex;
  let anyOpponentNearBust = false;

  for (let i = 0; i < numPlayers; i++) {
    const p = state.players[i];
    const h = countHiddenCards(p.board);
    const expR = getVisibleScore(p.board) + h * expectedHiddenVal;
    const projT = p.totalScore + expR;

    if (i !== playerIndex) {
      const cushion = cfg.useMatchStrategy === 'full' && numPlayers >= 3 ? 0.5 * Math.sqrt(h) : 0;
      const adjustedOppRound = expR - cushion;
      if (adjustedOppRound < lowestOppRound) {
        lowestOppRound = adjustedOppRound;
      }
      if (isPointsMode && projT >= targetPoints - 5) {
        anyOpponentNearBust = true;
      }
    }

    if (projT < lowestProjectedTotal) {
      lowestProjectedTotal = projT;
      overallLeaderIdx = i;
    }
  }

  const deficit = myExpectedRound - lowestOppRound;
  const amILeadingOverall = overallLeaderIdx === playerIndex;
  const matchGapBehindLeader = me.totalScore + myExpectedRound - lowestProjectedTotal;
  const isMatchDecidingRound = isFinalFixedRound || anyOpponentNearBust;

  // 1. Round-level doubling protection
  if (myExpectedRound > 0) {
    if (deficit >= 4) {
      result.stallUrgency = Math.min(10, 3.5 + deficit * 0.35);
    } else if (deficit > -1 && myExpectedRound >= 14) {
      result.stallUrgency = 2.5;
    }
  }

  if (cfg.useMatchStrategy === 'none') {
    return result;
  }

  // 2. Danger-zone bust protection: avoid getting doubled over targetPoints
  if (
    isPointsMode &&
    myExpectedRound > 0 &&
    me.totalScore + myExpectedRound * 2 >= targetPoints &&
    deficit > -3.5
  ) {
    result.stallUrgency = Math.max(result.stallUrgency, 5.5);
  }

  if (cfg.useMatchStrategy !== 'full') {
    return result;
  }

  // 3. Comeback-Stall: never voluntarily close into a losing match total on match point
  if (isMatchDecidingRound && !amILeadingOverall && matchGapBehindLeader >= 3) {
    result.stallUrgency = Math.max(result.stallUrgency, 7.5);
  }

  // 4. Safe Closer Mode: close decisively on match point when leading in 2P or non-positive score
  if (isMatchDecidingRound && amILeadingOverall) {
    if (myExpectedRound <= 0 || (numPlayers === 2 && deficit <= -2)) {
      result.stallUrgency = 0;
      result.closeUrgency = 2.0;
    }
  }

  return result;
}

function getMaxRevealedCard(board) {
  let max = -Infinity;
  for (let i = 0; i < board.length; i++) {
    if (!board[i].removed && board[i].revealed && board[i].value > max) {
      max = board[i].value;
    }
  }
  return max;
}

/**
 * Evaluate swapping `incomingValue` into every legal slot of `board`.
 */
function evaluateBestSwap(
  board,
  incomingValue,
  hiddenVal,
  isFinalTurn,
  matchCtx,
  nextPlayer,
  cfg,
  rng,
  godCtx = null,
  simpleEgCtx = null
) {
  const hiddenCount = countHiddenCards(board);
  const discountStrength = computeEarlyHighDiscount(hiddenCount, isFinalTurn, cfg);
  const highCap = cfg.earlyHighCardCap ?? 4;
  const maxTwo =
    !isFinalTurn && hiddenCount >= 2 && cfg.bufferPenaltyWeight > 0
      ? getMaxTwoOpenCards(board)
      : null;
  let best = null;

  for (let idx = 0; idx < 12; idx++) {
    const cell = board[idx];
    if (cell.removed) continue;

    const col = idx % 4;
    const colIndices = COLUMNS[col];
    const otherCells = colIndices.filter((i) => i !== idx).map((i) => board[i]);

    let gain;
    if (cell.revealed && discountStrength > 0) {
      gain =
        computeEffectiveOpenValue(cell.value, discountStrength, highCap) -
        computeEffectiveOpenValue(incomingValue, discountStrength, highCap);
    } else {
      const currentSlotValue = cell.revealed ? cell.value : hiddenVal;
      gain = currentSlotValue - incomingValue;
    }

    // Column triple detection
    const bothOthersRevealed = otherCells.every((c) => !c.removed && c.revealed);
    const othersMatch = bothOthersRevealed && otherCells[0].value === otherCells[1].value;
    const completesTriple = othersMatch && otherCells[0].value === incomingValue;

    let completesProfitableTriple = false;
    if (completesTriple) {
      const spotsTriple = cfg.tripleAwareness >= 1 || rng() < cfg.tripleAwareness;
      if (spotsTriple) {
        const tripleDelta = 3 * incomingValue;
        if (tripleDelta > 0) {
          gain += tripleDelta;
          completesProfitableTriple = true;
        } else if (tripleDelta < 0 && cfg.avoidNegativeTriple) {
          gain += tripleDelta - 2.0;
        }
      }
    } else if (cell.revealed && othersMatch && gain > 0) {
      // Opfer-Slot discount: 3rd open card in a high pair [P, P, open] gets wiped when 3rd P arrives
      const thirdSlotDisc = computePairThirdSlotDiscount(
        hiddenCount,
        isFinalTurn,
        otherCells[0].value,
        cfg
      );
      if (thirdSlotDisc > 0) {
        gain *= 1 - thirdSlotDisc;
      }
    }

    // S4 High-pair synergy: build high pairs (>= 5) onto revealed cards AND protect existing pairs
    if (cfg.usePairSynergy && !completesTriple) {
      const revealedOthers = otherCells.filter((c) => !c.removed && c.revealed);
      const pairTempo = computePairTempoFactor(hiddenCount, isFinalTurn);

      if (
        cell.revealed &&
        cell.value >= 5 &&
        revealedOthers.some((c) => c.value === cell.value)
      ) {
        if (cfg.highPairBreakScale > 0) {
          gain -= cfg.highPairBreakScale * cell.value * pairTempo;
        } else {
          gain -= 0.45;
        }
      }

      if (
        !isFinalTurn &&
        revealedOthers.length === 1 &&
        revealedOthers[0].value === incomingValue
      ) {
        if (cfg.highPairBuildScale > 0 && incomingValue >= 5) {
          if (cell.revealed) {
            gain += cfg.highPairBuildScale * incomingValue * pairTempo;
          }
        } else if (incomingValue >= 2) {
          gain += incomingValue >= 6 ? 0.55 : 0.3;
        }
      }
    }

    // Rule A2 (Last-Buffer Rule): Protect unique highest open card (>= 6) while hidden cards remain
    if (maxTwo && !completesTriple) {
      const buf = computeLastBufferPenalty(
        board,
        idx,
        incomingValue,
        hiddenVal,
        hiddenCount,
        isFinalTurn,
        cfg,
        maxTwo
      );
      if (buf.penalty > 0) {
        gain -= buf.penalty;
      }
    }

    // Godmode deterministic 3-ply future board-EV delta (in-place flat Int8Array, zero allocations)
    if (godCtx && godCtx.w2 > 0) {
      const undo = applyFlatSwap(godCtx.flatBoard, idx, incomingValue);
      const ev = exactFutureBoardEVFlat(godCtx.flatBoard, hiddenVal, godCtx.gamma);
      undoFlatSwap(godCtx.flatBoard, idx, undo, incomingValue);
      gain += godCtx.w2 * (ev - godCtx.baseFutureEV);
    }

    // Endgame stall / close control on the LAST hidden card
    if (!cell.revealed && hiddenCount === 1 && !isFinalTurn) {
      if (godCtx && godCtx.useExactEG) {
        const finalS = completesTriple
          ? godCtx.visScore - 2 * incomingValue
          : godCtx.visScore + incomingValue;
        const discForNext = completesTriple ? incomingValue : null;
        gain -= computeExactClosePenalty(
          godCtx.state,
          godCtx.playerIndex,
          finalS,
          discForNext,
          godCtx.oppFinalDists,
          godCtx.maxStallCap
        );
      } else if (simpleEgCtx) {
        const finalS = completesTriple
          ? simpleEgCtx.myVisible - 2 * incomingValue
          : simpleEgCtx.myVisible + incomingValue;
        gain -= evalSimpleEndgameRisk(simpleEgCtx, finalS).penalty;
      } else if (matchCtx.stallUrgency > 0) {
        gain -= matchCtx.stallUrgency;
      } else if (matchCtx.closeUrgency > 0) {
        gain += matchCtx.closeUrgency;
      }
    }

    // Next-player denial (Exact 1-step opponent model for Godmode, heuristic feed penalty for Profi)
    const denScale = cfg.denialScale ?? 1.0;
    if (godCtx && godCtx.oppModel) {
      if (completesTriple) {
        gain -= godCtx.exactDw * godCtx.oppModel.extra[incomingValue + 2];
      } else if (cell.revealed) {
        gain -= godCtx.exactDw * godCtx.oppModel.extra[cell.value + 2];
        if (godCtx.heuristicDenialScale > 0 && cfg.useNextPlayerDenial && denScale > 0 && nextPlayer) {
          gain -=
            godCtx.heuristicDenialScale * denScale * computeDiscardFeedPenalty(cell.value, nextPlayer.board);
        }
      } else {
        gain -= godCtx.exactDw * godCtx.oppModel.avgExtra;
      }
    } else if (
      cfg.useNextPlayerDenial &&
      denScale > 0 &&
      cell.revealed &&
      nextPlayer &&
      !completesTriple
    ) {
      gain -= denScale * computeDiscardFeedPenalty(cell.value, nextPlayer.board);
    }

    // Difficulty noise
    if (cfg.noise > 0) {
      gain += (rng() - 0.5) * 2 * cfg.noise;
    }

    // Zero-distortion hidden-slot tie-breaker (Taktik F)
    const tieBreaker =
      cfg.useSmartHiddenTactics && !cell.revealed
        ? computeHiddenSlotTieBreaker(board, idx)
        : 0;

    if (
      !best ||
      gain > best.score + 1e-9 ||
      (Math.abs(gain - best.score) <= 1e-9 && tieBreaker > best.tieBreaker)
    ) {
      best = {
        cellIndex: idx,
        score: gain,
        completesProfitableTriple,
        tieBreaker,
      };
    }
  }

  return best;
}

/**
 * Choose which hidden card to flip during MUST_FLIP.
 */
function chooseBestFlipIndex(board, cfg, rng) {
  const candidates = [];

  for (let idx = 0; idx < 12; idx++) {
    const cell = board[idx];
    if (cell.removed || cell.revealed) continue;

    let priority;
    if (cfg.useSmartHiddenTactics) {
      priority = computeSmartFlipPriority(board, idx) + (cfg.noise > 0 ? rng() * 0.01 : 0);
    } else {
      priority = rng() * 0.25;
      if (cfg.usePairSynergy) {
        const col = idx % 4;
        const others = COLUMNS[col]
          .filter((i) => i !== idx)
          .map((i) => board[i]);
        const rev = others.filter((c) => !c.removed && c.revealed);

        if (rev.length === 2 && rev[0].value === rev[1].value) {
          if (rev[0].value > 0) {
            priority += 2.0 + rev[0].value * 0.2;
          } else if (rev[0].value < 0 && cfg.avoidNegativeTriple) {
            priority -= 3.0;
          }
        } else if (rev.length === 1 && rev[0].value >= 7) {
          priority += 0.4;
        }
      }
    }

    candidates.push({ idx, priority });
  }

  candidates.sort((a, b) => b.priority - a.priority || a.idx - b.idx);
  return candidates[0]?.idx ?? 0;
}

/**
 * Penalize discarding a card that directly helps the immediate next player.
 */
function computeDiscardFeedPenalty(cardValue, nextBoard) {
  if (!nextBoard) return 0;
  let penalty = 0;

  if (cardValue <= -2) penalty += 1.8;
  else if (cardValue <= 0) penalty += 1.1;
  else if (cardValue === 1) penalty += 0.5;

  if (cardValue >= 4) {
    for (let c = 0; c < COLUMNS.length; c++) {
      const cells = COLUMNS[c].map((i) => nextBoard[i]);
      const matchingRevealed = cells.filter(
        (cell) => !cell.removed && cell.revealed && cell.value === cardValue
      );
      if (matchingRevealed.length === 2) {
        penalty += Math.min(4.5, cardValue * 0.35);
        break;
      }
    }
  }

  return penalty;
}
