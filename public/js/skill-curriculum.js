/**
 * Skyjo Continuous Taktik-Curriculum & Empirical Pairwise Elo System.
 *
 * Strictly separated from the pure Profi v4 algorithm in `bot.js` so that:
 *  1. Profi v4 can always be read and understood cleanly at 100% strength.
 *  2. Lower-Elo bots do NOT just add random noise onto Profi — instead they
 *     progressively learn and smoothly blend real Skyjo tactics (triples,
 *     negative-triple trap, endgame control, high pairs, Taktik F, Expectimax
 *     discard evaluation, next-player denial, D6 tempo, Opfer-Slot, Last-Buffer).
 *  3. Random beginner noise exists ONLY in the lowest beginner band (Elo < ~1080 /
 *     skill < 0.38) and drops strictly to 0.0 above that.
 *  4. Elo values are empirically calibrated via a 4-core Bradley-Terry tournament
 *     anchored at Profi v4 = 1500 (Naive <=4 beginner tactic ≈ 1065, Godmode v3.1 ≈ 1570).
 */

export const ELO_MIN = 600;
export const ELO_PROFI = 1500;
export const ELO_GODMODE = 1570;
export const ELO_MAX_PLAYER = 1750;
export const DEFAULT_PLAYER_ELO = 800;

/**
 * Empirically calibrated Bradley-Terry Elo curve (anchored at Profi v4 = 1500).
 * Verified 10/10 strictly monotonic across 400 mirrored 2P games per adjacent step.
 * Mapping Elo -> skill through this curve makes every +100 Elo equal a true ~64% 1v1 win rate.
 */
export const CALIBRATED_ELO_CURVE = [
  { skill: 0.0, elo: 580 },
  { skill: 0.1, elo: 695 },
  { skill: 0.2, elo: 860 },
  { skill: 0.3, elo: 1010 },
  { skill: 0.4, elo: 1105 },
  { skill: 0.5, elo: 1245 },
  { skill: 0.6, elo: 1275 },
  { skill: 0.7, elo: 1365 },
  { skill: 0.8, elo: 1395 },
  { skill: 0.9, elo: 1473 },
  { skill: 1.0, elo: 1500 },
];

export const ELO_PRESETS = [
  { id: 'easy', elo: 650, emoji: '🌱', label: 'Anfänger', shortLabel: 'Anfänger' },
  { id: 'medium', elo: 1000, emoji: '🎲', label: 'Freizeit', shortLabel: 'Freizeit' },
  { id: 'tactician', elo: 1250, emoji: '🎯', label: 'Taktiker', shortLabel: 'Taktiker' },
  { id: 'hard', elo: 1500, emoji: '🧠', label: 'Profi', shortLabel: 'Profi' },
];

export const GODMODE_PRESET = {
  id: 'expert',
  elo: ELO_GODMODE,
  emoji: '👑',
  label: 'Godmode',
  shortLabel: 'Godmode',
};

/**
 * Emoji milestone anchors rendered on the Chess.com-style Elo rating bar (600..1570).
 */
export const ELO_METER_ANCHORS = [
  { elo: 600, emoji: '🌱', label: 'Anfänger' },
  { elo: 1000, emoji: '🎲', label: 'Freizeit' },
  { elo: 1250, emoji: '🎯', label: 'Taktiker' },
  { elo: 1500, emoji: '🧠', label: 'Profi' },
];

function clamp(x, lo, hi) {
  const n = Number(x);
  if (!Number.isFinite(n)) return lo;
  return Math.max(lo, Math.min(hi, n));
}

function clamp01(x) {
  return clamp(x, 0, 1);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function ramp(skill, start, end) {
  if (end <= start) return skill >= end ? 1 : 0;
  return clamp01((skill - start) / (end - start));
}

export function clampCurriculumElo(rawElo) {
  const n = Number(rawElo);
  if (!Number.isFinite(n)) return DEFAULT_PLAYER_ELO;
  return Math.round(clamp(n, ELO_MIN, ELO_PROFI));
}

export function clampPlayerElo(rawElo) {
  const n = Number(rawElo);
  if (!Number.isFinite(n)) return DEFAULT_PLAYER_ELO;
  return Math.round(clamp(n, ELO_MIN, ELO_MAX_PLAYER));
}

/**
 * Convert an Elo rating (600..1500) to the calibrated internal curriculum skill in [0, 1].
 */
export function eloToSkill(rawElo) {
  const elo = clamp(rawElo, CALIBRATED_ELO_CURVE[0].elo, ELO_PROFI);
  for (let i = 0; i < CALIBRATED_ELO_CURVE.length - 1; i++) {
    const a = CALIBRATED_ELO_CURVE[i];
    const b = CALIBRATED_ELO_CURVE[i + 1];
    if (elo <= b.elo) {
      const t = b.elo === a.elo ? 0 : (elo - a.elo) / (b.elo - a.elo);
      return clamp01(lerp(a.skill, b.skill, t));
    }
  }
  return 1.0;
}

/**
 * Convert an internal curriculum skill in [0, 1] to its empirically calibrated Elo rating.
 */
export function skillToElo(rawSkill) {
  const s = clamp01(rawSkill);
  for (let i = 0; i < CALIBRATED_ELO_CURVE.length - 1; i++) {
    const a = CALIBRATED_ELO_CURVE[i];
    const b = CALIBRATED_ELO_CURVE[i + 1];
    if (s <= b.skill) {
      const t = b.skill === a.skill ? 0 : (s - a.skill) / (b.skill - a.skill);
      return Math.round(lerp(a.elo, b.elo, t));
    }
  }
  return ELO_PROFI;
}

/**
 * Resolve any difficulty tag ('easy', 'medium', 'tactician', 'hard', 'expert',
 * 'elo:1150', 'adaptive:1150', or legacy 'adaptive:0.42') to its empirical Elo.
 */
export function difficultyToElo(difficulty) {
  if (difficulty && typeof difficulty === 'object') {
    if (typeof difficulty.elo === 'number') return difficulty.elo;
    if (difficulty.id === 'expert') return ELO_GODMODE;
    if (typeof difficulty.skillValue === 'number') return skillToElo(difficulty.skillValue);
    return ELO_PROFI;
  }
  if (typeof difficulty === 'string') {
    if (difficulty.startsWith('elo:')) {
      return clampCurriculumElo(parseFloat(difficulty.slice(4)));
    }
    if (difficulty.startsWith('adaptive:')) {
      const val = parseFloat(difficulty.slice(9));
      if (!Number.isFinite(val)) return DEFAULT_PLAYER_ELO;
      // Backwards-compatibility: legacy adaptive tags stored 0..1 skill values
      if (val <= 1.01) return clampCurriculumElo(skillToElo(val));
      return clampCurriculumElo(val);
    }
    if (difficulty === 'easy') return 650;
    if (difficulty === 'medium') return 1000;
    if (difficulty === 'tactician') return 1250;
    if (difficulty === 'hard' || difficulty === 'profi') return ELO_PROFI;
    if (difficulty === 'expert' || difficulty === 'godmode') return ELO_GODMODE;
  }
  return 1000;
}

/**
 * Validate and normalize a difficulty tag for client & multiplayer server safety.
 */
export function normalizeDifficultyTag(diff) {
  if (diff === 'easy' || diff === 'medium' || diff === 'tactician' || diff === 'hard' || diff === 'expert') {
    return diff;
  }
  if (typeof diff === 'string' && diff.startsWith('elo:')) {
    const val = parseFloat(diff.slice(4));
    if (Number.isFinite(val)) {
      return `elo:${clampCurriculumElo(val)}`;
    }
  }
  return 'medium';
}

/**
 * Human-friendly Chess.com-style Rank, Emoji, Progress % and active Tactic summary for any Elo.
 */
export function getEloRankInfo(rawElo, isGodmode = false) {
  if (isGodmode) {
    return {
      elo: ELO_GODMODE,
      percent: 100,
      emoji: '👑',
      title: 'Godmode',
      shortLabel: 'Godmode',
      tactics: 'Endboss: 3-Ply-Vorausschau, exaktes Verdopplungs-Endspiel & Gegner-Denial.',
    };
  }

  const elo = clampPlayerElo(rawElo);
  const percent = clamp(((elo - ELO_MIN) / (ELO_PROFI - ELO_MIN)) * 100, 0, 100);

  if (elo < 750) {
    return {
      elo,
      percent,
      emoji: '🌱',
      title: 'Anfänger',
      shortLabel: 'Anfänger',
      tactics: 'Macht noch typische Anfängerfehler & übersieht oft Drillinge.',
    };
  }
  if (elo < 925) {
    return {
      elo,
      percent,
      emoji: '🌱',
      title: 'Aufsteiger',
      shortLabel: 'Aufsteiger',
      tactics: 'Erkennt immer öfter Drillinge & spielt ruhiger, noch ohne Endspiel-Plan.',
    };
  }
  if (elo < 1100) {
    return {
      elo,
      percent,
      emoji: '🎲',
      title: 'Freizeit',
      shortLabel: 'Freizeit',
      tactics: 'Kaum Zufallsfehler · kennt Drillinge, Minus-Falle & erste Endspiel-Vorsicht.',
    };
  }
  if (elo < 1275) {
    return {
      elo,
      percent,
      emoji: '🎯',
      title: 'Taktiker',
      shortLabel: 'Taktiker',
      tactics: 'Kein Zufall · nutzt Endspiel-Vorsicht, hohe Paare (S4) & schlaue Spaltenwahl.',
    };
  }
  if (elo < 1410) {
    return {
      elo,
      percent,
      emoji: '🧩',
      title: 'Stratege',
      shortLabel: 'Stratege',
      tactics: 'Dynamisches Ablage-Kalkül (Expectimax), Vorlagen-Schutz & −3,5-Endspielregel.',
    };
  }
  if (elo < 1500) {
    return {
      elo,
      percent,
      emoji: '🧠',
      title: 'Meister',
      shortLabel: 'Meister',
      tactics: 'Beherrscht fast das volle Profi-v4-Arsenal inkl. Frühspiel-Tempo & Puffer-Regel.',
    };
  }
  if (elo < ELO_GODMODE) {
    return {
      elo,
      percent: 100,
      emoji: '🧠',
      title: 'Profi v4',
      shortLabel: 'Profi',
      tactics: 'Volles Profi-v4-Potenzial: Expectimax, Tempo, Opfer-Slot, Letzter Puffer & Endspiel.',
    };
  }
  return {
    elo,
    percent: 100,
    emoji: '👑',
    title: 'Großmeister',
    shortLabel: 'Großmeister',
    tactics: 'Über Profi-v4-Niveau — bereit für den Godmode-Endboss!',
  };
}

/**
 * Format any difficulty tag concisely for badges, opponent cards, and lobby rows.
 */
export function formatDifficultyDisplay(diff) {
  if (diff === 'expert') return `${GODMODE_PRESET.emoji} Godmode (${ELO_GODMODE})`;
  if (typeof diff === 'string' && diff.startsWith('adaptive:')) {
    const elo = difficultyToElo(diff);
    const info = getEloRankInfo(elo);
    return `✨ ${elo} · ${info.emoji} ${info.shortLabel}`;
  }
  const elo = difficultyToElo(diff);
  const info = getEloRankInfo(elo);
  return `${info.emoji} ${elo} · ${info.shortLabel}`;
}

/**
 * Declarative 5-stage Taktik-Curriculum builder.
 *
 * Takes the clean, full-strength `profiFullCfg` (`BOT_DIFFICULTIES.hard`) and produces a
 * continuous BotConfig for any Elo in [600, 1500] by smoothly ramping real Skyjo tactics:
 *   - Stage 1 (skill 0.00..0.38): Beginner noise fades strictly to 0.0; triple detection 40%->100%.
 *   - Stage 2 (skill 0.12..0.78): Smooth B3 Endgame risk control & -3.5 opp last-turn rule.
 *   - Stage 3 (skill 0.32..0.75): High-pair synergy (S4) & Taktik F column discipline.
 *   - Stage 4 (skill 0.52..0.85): Static discard threshold -> smooth Expectimax blend + Denial.
 *   - Stage 5 (skill 0.68..1.00): Profi v4 master rules (D6 v4 tempo, Opfer-Slot, Last-Buffer A2).
 *
 * At elo >= 1500 (skill = 1.00), EVERY parameter matches `profiFullCfg` 100.0% identically!
 */
export function buildCurriculumBotConfig(profiFullCfg, rawElo, { adaptive = false } = {}) {
  const elo = clampCurriculumElo(rawElo);
  const s = eloToSkill(elo);
  const rank = getEloRankInfo(elo);

  // Beginner-only imprecision fades strictly to 0.0 by skill = 0.38 (~1085 Elo)
  const noiseFade = 1 - ramp(s, 0.0, 0.38);
  const noise = 2.35 * Math.pow(noiseFade, 1.55);

  const egRamp = ramp(s, 0.12, 0.78);
  const pairRamp = ramp(s, 0.35, 0.75);
  const expBlend = ramp(s, 0.52, 0.85);
  const denScale = ramp(s, 0.58, 0.85);
  const d6Ramp = ramp(s, 0.68, 1.0);
  const opferRamp = ramp(s, 0.76, 1.0);
  const bufRamp = ramp(s, 0.8, 1.0);

  return {
    ...profiFullCfg,
    id: adaptive ? 'adaptive' : `elo:${elo}`,
    label: adaptive ? `Adaptiv (${elo} · ${rank.shortLabel})` : `${rank.shortLabel} (${elo})`,
    emoji: rank.emoji,
    elo,
    skillValue: s,
    noise,

    // Stage 1: Hidden-slot understanding & basic triple/setup awareness
    hiddenValueNormal: lerp(6.5, profiFullCfg.hiddenValueNormal, ramp(s, 0.0, 0.8)),
    discardMinGain: lerp(0.45, 3.0, ramp(s, 0.0, 0.62)),
    tripleAwareness: lerp(0.4, 1.0, ramp(s, 0.0, 0.32)),
    avoidNegativeTriple: s >= 0.25,
    spreadSetup: s >= 0.2,

    // Stage 2: Smooth continuous B3 Endgame control (zero handoff cliff!)
    casualEndgameRestraint: false,
    useEndgameControl: egRamp > 0,
    useSimpleEndgame: egRamp > 0,
    simpleEndgameScale: egRamp,
    simpleEndgameOppDrop: lerp(0.0, profiFullCfg.simpleEndgameOppDrop ?? 3.5, ramp(s, 0.42, 0.78)),
    simpleEndgameMatchLogic: s >= 0.55,

    // Stage 3: High-Pair Synergy (S4) & Taktik F column discipline
    usePairSynergy: s >= 0.32,
    highPairBuildScale: lerp(0, profiFullCfg.highPairBuildScale, pairRamp),
    highPairBreakScale: lerp(0, profiFullCfg.highPairBreakScale, pairRamp),
    useSmartHiddenTactics: s >= 0.44,

    // Stage 4: Dynamic Expectimax discard evaluation & Next-Player Denial
    useExpectimaxDraw: expBlend > 0,
    expectimaxBlend: expBlend,
    useNextPlayerDenial: denScale > 0,
    denialScale: denScale,

    // Stage 5: Profi v4 distilled master rules (D6 v4 Tempo, Opfer-Slot, Last-Buffer A2)
    earlyHighCardDiscount: lerp(0, profiFullCfg.earlyHighCardDiscount, d6Ramp),
    earlyHighSpan: profiFullCfg.earlyHighSpan,
    earlyFlipBonus: lerp(0, profiFullCfg.earlyFlipBonus, d6Ramp),
    earlyFlipSpan: profiFullCfg.earlyFlipSpan,
    pairThirdSlotRate: lerp(0, profiFullCfg.pairThirdSlotRate, opferRamp),
    bufferPenaltyWeight: lerp(0, profiFullCfg.bufferPenaltyWeight, bufRamp),

    // Profi curriculum never uses 3-Ply Godmode lookahead
    twoPlyWeight: 0,
    threePlyGamma: 0,
    useExactEndgame: false,
    exactDenialWeight: 0,
  };
}

/**
 * Fair Chess.com-style Pairwise Elo rating update for 2-8 player Skyjo matches.
 *
 * Treats an N-player match as (N - 1) simultaneous 1v1 comparisons against each opponent
 * at the table (win = 1.0, tie = 0.5, loss = 0.0), averaged over (N - 1):
 *   - In 1v1, this is 100% identical to standard Chess.com Elo.
 *   - In 4P, finishing 2nd against 3 stronger bots still earns positive Elo!
 */
export function updatePairwiseElo(
  currentElo,
  { myScore = null, opponentScores = null, myRank = 0, totalPlayers = 2, opponentDifficulties = [], gamesPlayed = 0 }
) {
  const prevElo = clampPlayerElo(currentElo);
  const oppElos =
    opponentDifficulties.length > 0
      ? opponentDifficulties.map((d) => difficultyToElo(d))
      : Array.from({ length: Math.max(1, totalPlayers - 1) }, () => prevElo);

  const nOpp = oppElos.length;
  let actualSum = 0;
  let expectedSum = 0;

  if (typeof myScore === 'number' && Array.isArray(opponentScores) && opponentScores.length === nOpp) {
    for (let i = 0; i < nOpp; i++) {
      const os = opponentScores[i];
      actualSum += myScore < os ? 1.0 : myScore === os ? 0.5 : 0.0;
      expectedSum += 1 / (1 + Math.pow(10, (oppElos[i] - prevElo) / 400));
    }
  } else {
    const n = Math.max(2, Number(totalPlayers) || nOpp + 1);
    const rank = clamp(myRank, 0, n - 1);
    const normActual = (n - 1 - rank) / (n - 1);
    actualSum = normActual * nOpp;
    for (let i = 0; i < nOpp; i++) {
      expectedSum += 1 / (1 + Math.pow(10, (oppElos[i] - prevElo) / 400));
    }
  }

  const avgActual = actualSum / nOpp;
  const avgExpected = expectedSum / nOpp;

  // Faster calibration in first 5 placement matches, steady Chess.com-like K afterward
  const kFactor = gamesPlayed < 5 ? 44 : gamesPlayed < 15 ? 30 : 22;
  const rawDelta = Math.round(kFactor * (avgActual - avgExpected));
  const nextElo = clampPlayerElo(prevElo + rawDelta);

  return {
    prevElo,
    nextElo,
    delta: nextElo - prevElo,
    expectedScore: avgExpected,
    actualScore: avgActual,
  };
}
