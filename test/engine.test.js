import assert from 'node:assert/strict';
import {
  CARD_DISTRIBUTION,
  PHASES,
  TOTAL_DECK_CARDS,
  applyAction,
  clearCompletedColumns,
  createDeck,
  createGameState,
  sanitizeStateForPlayer,
  startNewRound,
} from '../public/js/engine.js';
import {
  ADAPTIVE_ANCHORS,
  BOT_DIFFICULTIES,
  chooseBotAction,
  getAdaptiveTierInfo,
  getBotConfig,
  updateAdaptiveSkill,
} from '../public/js/bot.js';

function testDeckDistribution() {
  const deck = createDeck();
  assert.equal(deck.length, TOTAL_DECK_CARDS, 'Deck must have exactly 150 cards');
  const counts = new Map();
  for (const v of deck) counts.set(v, (counts.get(v) || 0) + 1);
  for (const { value, count } of CARD_DISTRIBUTION) {
    assert.equal(counts.get(value), count, `Card value ${value} must appear ${count} times`);
  }
  console.log('✓ Deck distribution verified (150 official cards)');
}

function testTripleDiscardOrderingAndScoring() {
  const state = createGameState(
    [
      { id: 'p1', name: 'A', isBot: false },
      { id: 'p2', name: 'B', isBot: false },
    ],
    { endMode: 'points', targetPoints: 100 }
  );

  // Set deterministic board for p1: col 0 has [9, 9, hidden(5)]
  state.phase = PHASES.CHOOSE_DRAW;
  state.activePlayerIndex = 0;
  state.players[0].setupFlipsDone = 2;
  state.players[1].setupFlipsDone = 2;
  state.players[0].board.forEach((c, i) => {
    c.value = Math.floor(i / 4) + 1;
    c.revealed = i !== 8 && i !== 11; // keep cell 11 hidden so round doesn't end yet
    c.removed = false;
  });
  state.players[0].board[0] = { value: 9, revealed: true, removed: false };
  state.players[0].board[4] = { value: 9, revealed: true, removed: false };
  state.players[0].board[8] = { value: 5, revealed: false, removed: false };
  state.discardPile = [9];

  // p1 draws 9 from discard and swaps into index 8 (replacing 5)
  let r = applyAction(state, 'p1', { type: 'draw_discard' });
  assert.equal(r.ok, true);
  r = applyAction(state, 'p1', { type: 'swap_card', cellIndex: 8 });
  assert.equal(r.ok, true);

  // Official rule check: column 0 removed AND triple (9) placed AFTER swapped-out card (5)
  assert.equal(state.players[0].board[0].removed, true);
  assert.equal(state.players[0].board[4].removed, true);
  assert.equal(state.players[0].board[8].removed, true);
  const top4 = state.discardPile.slice(-4);
  assert.deepEqual(top4, [5, 9, 9, 9], 'Triple must be placed on discard pile AFTER swapped-out card');
  console.log('✓ Column triple removal & official discard ordering verified');
}

function testDoublingRulePositiveAndNonPositive() {
  // Case 1: Round ender has positive score 10, opponent also has 10 -> MUST double to 20
  const s1 = createGameState(
    [
      { id: 'p1', name: 'A', isBot: false },
      { id: 'p2', name: 'B', isBot: false },
    ],
    { endMode: 'points', targetPoints: 100 }
  );
  s1.phase = PHASES.MUST_FLIP;
  s1.activePlayerIndex = 0;
  const vals10 = [1, 1, 1, 1, 2, 2, 1, 1, 0, 0, 0, 0]; // sum = 10, no vertical triples
  s1.players[0].board.forEach((c, i) => {
    c.value = vals10[i];
    c.revealed = i !== 11;
    c.removed = false;
  });
  s1.players[1].board.forEach((c, i) => {
    c.value = vals10[i];
    c.revealed = i !== 11;
    c.removed = false;
  });
  // p1 flips last card -> triggers round end with 10 pts
  assert.equal(applyAction(s1, 'p1', { type: 'flip_card', cellIndex: 11 }).ok, true);
  // p2 takes final turn: draw deck (say 12), discard, flip 11 (0) -> also 10 pts
  s1.deck.push(12);
  assert.equal(applyAction(s1, 'p2', { type: 'draw_deck' }).ok, true);
  assert.equal(applyAction(s1, 'p2', { type: 'discard_drawn' }).ok, true);
  assert.equal(applyAction(s1, 'p2', { type: 'flip_card', cellIndex: 11 }).ok, true);
  assert.equal(s1.phase, PHASES.ROUND_OVER);
  assert.equal(s1.players[0].lastRoundDoubled, true);
  assert.equal(s1.players[0].lastRoundScore, 20);
  assert.equal(s1.players[1].lastRoundScore, 10);

  // Case 2: Round ender has negative score -2, opponent has -4 -> MUST NOT double!
  const s2 = createGameState(
    [
      { id: 'p1', name: 'A', isBot: false },
      { id: 'p2', name: 'B', isBot: false },
    ],
    { endMode: 'points', targetPoints: 100 }
  );
  s2.phase = PHASES.MUST_FLIP;
  s2.activePlayerIndex = 0;
  s2.players[0].board.forEach((c, i) => {
    c.value = i === 0 ? -2 : 0;
    c.revealed = i !== 11;
    c.removed = i >= 1 && i <= 10; // avoid triple of 0s
  });
  s2.players[1].board.forEach((c, i) => {
    c.value = i === 0 || i === 1 ? -2 : 0;
    c.revealed = i !== 11;
    c.removed = i >= 2 && i <= 10;
  });
  assert.equal(applyAction(s2, 'p1', { type: 'flip_card', cellIndex: 11 }).ok, true);
  s2.deck.push(12);
  assert.equal(applyAction(s2, 'p2', { type: 'draw_deck' }).ok, true);
  assert.equal(applyAction(s2, 'p2', { type: 'discard_drawn' }).ok, true);
  assert.equal(applyAction(s2, 'p2', { type: 'flip_card', cellIndex: 11 }).ok, true);
  assert.equal(s2.players[0].lastRoundRawScore, -2);
  assert.equal(s2.players[0].lastRoundDoubled, false, 'Negative score must NEVER be doubled');
  assert.equal(s2.players[0].lastRoundScore, -2);

  // Verify round 2 starter is previous round ender (p1 = index 0)
  startNewRound(s2);
  assert.equal(applyAction(s2, 'p1', { type: 'setup_flip', cellIndex: 0 }).ok, true);
  assert.equal(applyAction(s2, 'p1', { type: 'setup_flip', cellIndex: 1 }).ok, true);
  assert.equal(applyAction(s2, 'p2', { type: 'setup_flip', cellIndex: 0 }).ok, true);
  assert.equal(applyAction(s2, 'p2', { type: 'setup_flip', cellIndex: 1 }).ok, true);
  assert.equal(s2.activePlayerIndex, 0, 'Round 2 must be started by previous round ender');

  console.log('✓ Official doubling rule (positive vs non-positive) & Round 2 starter verified');
}

function testAntiCheatSanitization() {
  const s = createGameState(
    [
      { id: 'p1', name: 'A', isBot: false },
      { id: 'p2', name: 'B', isBot: false },
    ],
    { endMode: 'rounds', targetRounds: 2 }
  );
  s.phase = PHASES.CHOOSE_DRAW;
  s.activePlayerIndex = 0;
  applyAction(s, 'p1', { type: 'draw_deck' });

  const viewForP1 = sanitizeStateForPlayer(s, 'p1');
  const viewForP2 = sanitizeStateForPlayer(s, 'p2');

  assert.equal(typeof viewForP1.drawnCard, 'number', 'Active player sees own drawn card');
  assert.equal(
    viewForP2.drawnCard,
    viewForP1.drawnCard,
    'Other players see the drawn deck card face-up while active player decides'
  );
  assert.equal(viewForP2.drawnCardHidden, false);
  assert.equal(viewForP1.deck, undefined, 'Deck array must never be sent to client');
  assert.ok(
    viewForP1.players.every((p) => p.board.every((c) => c.revealed || c.value === null)),
    'Hidden card values must always be null'
  );
  console.log('✓ Anti-cheat state sanitization (secret deck & hidden boards, visible drawn card) verified');
}

function testBotSkillHierarchy() {
  // Run 80 full 4-player games (Easy vs Medium vs Profi vs Experte) to verify all 4 tiers!
  const wins = { easy: 0, medium: 0, hard: 0, expert: 0 };
  const totalScores = { easy: 0, medium: 0, hard: 0, expert: 0 };
  const GAMES = 80;

  for (let g = 0; g < GAMES; g++) {
    const state = createGameState(
      [
        { id: 'easy', name: 'Easy', isBot: true, botDifficulty: 'easy' },
        { id: 'medium', name: 'Medium', isBot: true, botDifficulty: 'medium' },
        { id: 'hard', name: 'Profi', isBot: true, botDifficulty: 'hard' },
        { id: 'expert', name: 'Experte', isBot: true, botDifficulty: 'expert' },
      ],
      { endMode: 'points', targetPoints: 100 }
    );

    let safety = 0;
    while (state.phase !== PHASES.GAME_OVER && safety < 5000) {
      safety++;
      if (state.phase === PHASES.ROUND_OVER) {
        startNewRound(state);
        continue;
      }
      if (state.phase === PHASES.SETUP_FLIP) {
        const pending = state.players.find((p) => p.setupFlipsDone < 2);
        const act = chooseBotAction(state, pending.id, pending.botDifficulty);
        assert.equal(applyAction(state, pending.id, act).ok, true);
      } else {
        const active = state.players[state.activePlayerIndex];
        const act = chooseBotAction(state, active.id, active.botDifficulty);
        assert.equal(applyAction(state, active.id, act).ok, true);
      }
    }
    assert.equal(state.phase, PHASES.GAME_OVER, 'Bot game must finish cleanly');
    for (const w of state.winners) wins[w]++;
    for (const p of state.players) totalScores[p.id] += p.totalScore;
  }

  const avgEasy = (totalScores.easy / GAMES).toFixed(1);
  const avgMed = (totalScores.medium / GAMES).toFixed(1);
  const avgHard = (totalScores.hard / GAMES).toFixed(1);
  const avgExp = (totalScores.expert / GAMES).toFixed(1);
  console.log(
    `✓ Bot benchmark (${GAMES} games): Wins -> Experte=${wins.expert} (avg ${avgExp}), Profi=${wins.hard} (avg ${avgHard}), Mittel=${wins.medium} (avg ${avgMed}), Leicht=${wins.easy} (avg ${avgEasy})`
  );
  assert.ok(
    totalScores.hard < totalScores.easy && totalScores.expert < totalScores.easy,
    `Profi (${avgHard}) and Experte (${avgExp}) must clearly outperform Leicht (${avgEasy})`
  );
}

function testProfiExpectimaxAndExpertFairCounting() {
  // 1. Clean midgame board (8 low open cards <= 2 + 4 hidden): Profi Expectimax MUST take a 1 from discard (+2.8 > ~1.8 deck EV)
  const cleanState = createGameState(
    [
      { id: 'me', name: 'Me', isBot: true, botDifficulty: 'hard' },
      { id: 'opp', name: 'Opp', isBot: true, botDifficulty: 'hard' },
    ],
    { endMode: 'points', targetPoints: 100 }
  );
  cleanState.phase = PHASES.CHOOSE_DRAW;
  cleanState.activePlayerIndex = 0;
  cleanState.discardPile = [1];
  cleanState.players[0].board = [0, 1, 1, 2, 2, 0, 1, 2, 5, 4, 10, 11].map((v, i) => ({
    value: v,
    revealed: i < 8,
    removed: false,
  }));
  assert.equal(
    chooseBotAction(cleanState, 'me', 'hard').type,
    'draw_discard',
    'Profi Expectimax must take a 1 on a clean midgame board (+2.8 > ~1.8 deck EV)'
  );

  // 2. Open 12 on board: Profi Expectimax MUST reject a 7 from discard (+5.0 < ~6.9 deck EV)
  cleanState.discardPile = [7];
  cleanState.players[0].board[0] = { value: 12, revealed: true, removed: false };
  assert.equal(
    chooseBotAction(cleanState, 'me', 'hard').type,
    'draw_deck',
    'Profi Expectimax must draw from deck instead of taking 7 for an open 12 (+5.0 < ~6.9 deck EV)'
  );

  // 3. Godmode never peeks at hidden cards: changing hidden values must NOT change Godmode decision
  const expStateA = JSON.parse(JSON.stringify(cleanState));
  const expStateB = JSON.parse(JSON.stringify(cleanState));
  expStateA.discardPile = [4];
  expStateB.discardPile = [4];
  for (let i = 4; i < 12; i++) {
    expStateA.players[0].board[i].value = -2;
    expStateB.players[0].board[i].value = 12;
  }
  assert.deepEqual(
    chooseBotAction(expStateA, 'me', 'expert', () => 0.5),
    chooseBotAction(expStateB, 'me', 'expert', () => 0.5),
    'Godmode must never peek at hidden card values'
  );
  // Also verify Godmode produces identical output on sanitized state (all hidden values null)
  const sanitizedExp = sanitizeStateForPlayer(expStateA, 'me');
  assert.deepEqual(
    chooseBotAction(sanitizedExp, 'me', 'expert', () => 0.5),
    chooseBotAction(expStateA, 'me', 'expert', () => 0.5),
    'Godmode must work identically on sanitized public-only state'
  );
  // Also verify blended adaptive Godmode (skill 0.85) never peeks at hidden cards
  assert.deepEqual(
    chooseBotAction(expStateA, 'me', 'adaptive:0.85', () => 0.5),
    chooseBotAction(expStateB, 'me', 'adaptive:0.85', () => 0.5),
    'Adaptive high-skill bot must never peek at hidden card values'
  );

  // 4. D6 Early-Game Discovery: open 10 & 1 with 10 hidden cards and drawn 8 -> MUST discard & flip!
  const earlyState = createGameState(
    [
      { id: 'me', name: 'Me', isBot: true, botDifficulty: 'hard' },
      { id: 'opp', name: 'Opp', isBot: true, botDifficulty: 'hard' },
    ],
    { endMode: 'points', targetPoints: 100 }
  );
  earlyState.phase = PHASES.DECIDE_DRAWN;
  earlyState.activePlayerIndex = 0;
  earlyState.drawnCard = 8;
  earlyState.players[0].board = [5, 10, 6, 4, 3, 7, 2, 1, 9, 8, 5, 4].map((v, i) => ({
    value: v,
    revealed: i === 1 || i === 7,
    removed: false,
  }));
  assert.equal(
    chooseBotAction(earlyState, 'me', 'hard').type,
    'discard_drawn',
    'D6 Profi must discard 8 and flip hidden card early instead of swapping 10 -> 8'
  );

  // Late in the round (only 2 hidden cards left): swapping 10 -> 8 IS profitable again!
  const lateState = JSON.parse(JSON.stringify(earlyState));
  lateState.players[0].board = [2, 10, 1, 3, 2, 0, 1, 1, 2, 0, 5, 4].map((v, i) => ({
    value: v,
    revealed: i < 10,
    removed: false,
  }));
  const lateAct = chooseBotAction(lateState, 'me', 'hard');
  assert.equal(
    lateAct.type,
    'swap_card',
    'Late in the round (2 hidden left), Profi should swap 8 onto open 10'
  );
  assert.equal(lateAct.cellIndex, 1);

  // 5. S4 High-Pair Discovery: on [1,2,?,0, 7,2,8,?, ?,11,7,?] with drawn 8, Profi builds [?,8,8] onto open 7 (idx 10)!
  const pairState = createGameState(
    [
      { id: 'me', name: 'Me', isBot: true, botDifficulty: 'hard' },
      { id: 'opp', name: 'Opp', isBot: true, botDifficulty: 'hard' },
    ],
    { endMode: 'points', targetPoints: 100 }
  );
  pairState.phase = PHASES.DECIDE_DRAWN;
  pairState.activePlayerIndex = 0;
  pairState.drawnCard = 8;
  pairState.players[0].board = [1, 2, 5, 0, 7, 2, 8, 4, 3, 11, 7, 6].map((v, i) => ({
    value: v,
    revealed: ![2, 7, 8, 11].includes(i),
    removed: false,
  }));
  const pairAct = chooseBotAction(pairState, 'me', 'hard');
  assert.equal(pairAct.type, 'swap_card', 'S4 Profi must build the [?,8,8] high pair');
  assert.equal(pairAct.cellIndex, 10, 'S4 Profi must place 8 onto open 7 (idx 10) to create [?,8,8] pair');
  console.log('✓ Profi Expectimax, D6 early-game tempo, S4 high-pair synergy & Godmode v2 invariants verified');
}

function testAdaptiveSkillAndGodmode() {
  assert.equal(BOT_DIFFICULTIES.expert.label, 'Godmode', 'Expert tier must be labeled Godmode');
  assert.equal(ADAPTIVE_ANCHORS.length, 4, 'Adaptive meter must have 4 emoji anchors');

  // Monotonic interpolation checks across all 3 segments
  const c0 = getBotConfig('adaptive:0.0');
  const cMid = getBotConfig('adaptive:0.3333');
  const cPro = getBotConfig('adaptive:0.6667');
  const cGod = getBotConfig('adaptive:1.0');
  assert.ok(c0.hiddenValueNormal > cMid.hiddenValueNormal);
  assert.ok(cMid.hiddenValueNormal > cPro.hiddenValueNormal);
  assert.ok(cPro.twoPlyWeight < 0.01);
  assert.equal(cPro.threePlyGamma, 0);
  assert.equal(cPro.useExactEndgame, false);
  assert.equal(cGod.twoPlyWeight, 0.80);
  assert.equal(cGod.threePlyGamma, 0.15);
  assert.equal(cGod.useExactEndgame, true);
  assert.equal(cGod.exactDenialWeight, 0.85);

  // Fair Elo update checks
  const winUp = updateAdaptiveSkill(0.25, {
    myRank: 0,
    totalPlayers: 4,
    opponentDifficulties: ['adaptive:0.25', 'adaptive:0.25', 'adaptive:0.25'],
    gamesPlayed: 1,
  });
  assert.ok(winUp.nextSkill > 0.25, 'Winning 1st in 4P must increase adaptive skill');

  const lossDown = updateAdaptiveSkill(0.5, {
    myRank: 3,
    totalPlayers: 4,
    opponentDifficulties: ['adaptive:0.5', 'adaptive:0.5', 'adaptive:0.5'],
    gamesPlayed: 6,
  });
  assert.ok(lossDown.nextSkill < 0.5, 'Finishing last in 4P must decrease adaptive skill');

  const bigUpset = updateAdaptiveSkill(0.2, {
    myRank: 0,
    totalPlayers: 2,
    opponentDifficulties: ['hard'],
    gamesPlayed: 6,
  });
  const easyWin = updateAdaptiveSkill(0.2, {
    myRank: 0,
    totalPlayers: 2,
    opponentDifficulties: ['easy'],
    gamesPlayed: 6,
  });
  assert.ok(bigUpset.delta > easyWin.delta, 'Beating Profi must grant more skill gain than beating Leicht');

  // Tier info stays human-readable across full [0, 1] range
  for (const s of [0, 0.18, 0.35, 0.5, 0.7, 0.85, 1.0]) {
    const info = getAdaptiveTierInfo(s);
    assert.ok(info.emoji && info.title && info.percent >= 0 && info.percent <= 100);
  }
  console.log('✓ Adaptive skill interpolation, fair Elo updates & Godmode label verified');
}

testDeckDistribution();
testTripleDiscardOrderingAndScoring();
testDoublingRulePositiveAndNonPositive();
testAntiCheatSanitization();
testBotSkillHierarchy();
testProfiExpectimaxAndExpertFairCounting();
testAdaptiveSkillAndGodmode();
console.log('ALL SKYJO ENGINE & BOT TESTS PASSED!');
