/**
 * Official Skyjo Game Engine (shared between client-side Singleplayer and server-side Multiplayer).
 *
 * Official 150-card deck distribution:
 *   5 × -2
 *  10 × -1
 *  15 ×  0
 *  10 ×  1..12
 *
 * Grid layout: 4 vertical columns × 3 rows (indices 0..11).
 * Vertical column c (0..3) has indices [c, c + 4, c + 8].
 */

export const CARD_DISTRIBUTION = [
  { value: -2, count: 5 },
  { value: -1, count: 10 },
  { value: 0, count: 15 },
  { value: 1, count: 10 },
  { value: 2, count: 10 },
  { value: 3, count: 10 },
  { value: 4, count: 10 },
  { value: 5, count: 10 },
  { value: 6, count: 10 },
  { value: 7, count: 10 },
  { value: 8, count: 10 },
  { value: 9, count: 10 },
  { value: 10, count: 10 },
  { value: 11, count: 10 },
  { value: 12, count: 10 },
];

export const TOTAL_DECK_CARDS = 150;
export const DECK_EXPECTED_VALUE = 760 / 150; // 5.066666...

export const COLUMNS = [
  [0, 4, 8],
  [1, 5, 9],
  [2, 6, 10],
  [3, 7, 11],
];

export const PHASES = {
  SETUP_FLIP: 'setup_flip',
  CHOOSE_DRAW: 'choose_draw',
  PLACE_DISCARD: 'place_discard',
  DECIDE_DRAWN: 'decide_drawn',
  MUST_FLIP: 'must_flip',
  ROUND_OVER: 'round_over',
  GAME_OVER: 'game_over',
};

export function createDeck(rng = Math.random) {
  const deck = [];
  for (const { value, count } of CARD_DISTRIBUTION) {
    for (let i = 0; i < count; i++) {
      deck.push(value);
    }
  }
  return shuffleArray(deck, rng);
}

export function shuffleArray(arr, rng = Math.random) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export function createBoardFromDeck(deck) {
  const board = [];
  for (let i = 0; i < 12; i++) {
    board.push({
      value: deck.pop(),
      revealed: false,
      removed: false,
    });
  }
  return board;
}

export function countHiddenCards(board) {
  let count = 0;
  for (let i = 0; i < board.length; i++) {
    if (!board[i].removed && !board[i].revealed) count++;
  }
  return count;
}

export function countRevealedCards(board) {
  let count = 0;
  for (let i = 0; i < board.length; i++) {
    if (!board[i].removed && board[i].revealed) count++;
  }
  return count;
}

export function getVisibleScore(board) {
  let sum = 0;
  for (let i = 0; i < board.length; i++) {
    if (!board[i].removed && board[i].revealed && typeof board[i].value === 'number') {
      sum += board[i].value;
    }
  }
  return sum;
}

export function getTotalBoardScore(board) {
  let sum = 0;
  for (let i = 0; i < board.length; i++) {
    if (!board[i].removed && typeof board[i].value === 'number') {
      sum += board[i].value;
    }
  }
  return sum;
}

/**
 * Create a new Skyjo game state.
 * players: [{ id, name, isBot, botDifficulty }]
 * settings: { endMode: 'points'|'rounds', targetPoints: 50..200, targetRounds: 1..20 }
 */
export function createGameState(players, settings = {}, rng = Math.random) {
  const normalizedSettings = {
    endMode: settings.endMode === 'rounds' ? 'rounds' : 'points',
    targetPoints: clampInt(settings.targetPoints ?? 100, 50, 200),
    targetRounds: clampInt(settings.targetRounds ?? 5, 1, 20),
  };

  const state = {
    settings: normalizedSettings,
    roundNumber: 0,
    phase: PHASES.SETUP_FLIP,
    players: players.map((p) => ({
      id: p.id,
      name: p.name,
      isBot: Boolean(p.isBot),
      botDifficulty: p.botDifficulty || 'medium',
      board: [],
      totalScore: 0,
      lastRoundScore: null,
      lastRoundRawScore: null,
      lastRoundDoubled: false,
      setupFlipsDone: 0,
    })),
    deck: [],
    discardPile: [],
    activePlayerIndex: 0,
    drawnCard: null, // number | null (only during PLACE_DISCARD or DECIDE_DRAWN)
    drawnSource: null, // 'deck' | 'discard' | null
    roundEnderIndex: null,
    previousRoundEnderIndex: null,
    finalTurnsRemaining: null,
    roundHistory: [],
    lastEvent: null,
    winners: [],
    turnCounter: 0,
  };

  startNewRound(state, rng);
  return state;
}

export function startNewRound(state, rng = Math.random) {
  state.roundNumber += 1;
  state.deck = createDeck(rng);
  state.discardPile = [];
  state.drawnCard = null;
  state.drawnSource = null;
  state.roundEnderIndex = null;
  state.finalTurnsRemaining = null;
  state.phase = PHASES.SETUP_FLIP;
  state.lastEvent = { type: 'round_started', roundNumber: state.roundNumber };

  for (const player of state.players) {
    player.board = createBoardFromDeck(state.deck);
    player.setupFlipsDone = 0;
    player.lastRoundScore = null;
    player.lastRoundRawScore = null;
    player.lastRoundDoubled = false;
  }

  // Flip top card to start discard pile
  state.discardPile.push(state.deck.pop());
  return state;
}

function ensureDeckHasCard(state, rng = Math.random) {
  if (state.deck.length > 0) return true;
  if (state.discardPile.length <= 1) return false;
  const topDiscard = state.discardPile.pop();
  state.deck = shuffleArray(state.discardPile, rng);
  state.discardPile = [topDiscard];
  return state.deck.length > 0;
}

/**
 * Check all 4 vertical columns of a player's board for a triple (Drilling).
 * Official rule: 3 identical face-up cards in a vertical column MUST be placed
 * on top of the discard pile (AFTER any swapped-out card).
 * Returns list of cleared columns: [{ col, value }].
 */
export function clearCompletedColumns(state, playerIndex) {
  const board = state.players[playerIndex].board;
  const cleared = [];

  for (let c = 0; c < COLUMNS.length; c++) {
    const indices = COLUMNS[c];
    const cells = indices.map((idx) => board[idx]);
    if (
      cells.every((cell) => !cell.removed && cell.revealed) &&
      cells[0].value === cells[1].value &&
      cells[1].value === cells[2].value
    ) {
      const val = cells[0].value;
      for (const idx of indices) {
        board[idx].removed = true;
        state.discardPile.push(val);
      }
      cleared.push({ col: c, value: val, indices });
    }
  }

  return cleared;
}

/**
 * Determine who begins the round after everyone has flipped 2 initial cards.
 * Official rule:
 * - Round 1: Highest sum of the 2 flipped cards (tiebreaker: highest single card, then random).
 * - Round 2+: Player who ended the previous round.
 */
function resolveStartingPlayer(state, rng = Math.random) {
  if (
    state.roundNumber > 1 &&
    state.previousRoundEnderIndex !== null &&
    state.previousRoundEnderIndex >= 0 &&
    state.previousRoundEnderIndex < state.players.length
  ) {
    return state.previousRoundEnderIndex;
  }

  let bestSum = -Infinity;
  let bestMaxCard = -Infinity;
  let candidates = [];

  for (let i = 0; i < state.players.length; i++) {
    const board = state.players[i].board;
    const revealedValues = board
      .filter((c) => !c.removed && c.revealed)
      .map((c) => c.value);
    const sum = revealedValues.reduce((a, b) => a + b, 0);
    const maxCard = revealedValues.length ? Math.max(...revealedValues) : -Infinity;

    if (sum > bestSum || (sum === bestSum && maxCard > bestMaxCard)) {
      bestSum = sum;
      bestMaxCard = maxCard;
      candidates = [i];
    } else if (sum === bestSum && maxCard === bestMaxCard) {
      candidates.push(i);
    }
  }

  return candidates[Math.floor(rng() * candidates.length)];
}

/**
 * Apply an action to the game state. Validates legality strictly.
 * Returns { ok: boolean, error?: string, events: Array }
 */
export function applyAction(state, playerId, action, rng = Math.random) {
  const playerIndex = state.players.findIndex((p) => p.id === playerId);
  if (playerIndex === -1) {
    return { ok: false, error: 'Spieler nicht gefunden.', events: [] };
  }

  const player = state.players[playerIndex];
  const events = [];

  // Phase: SETUP_FLIP (everyone flips 2 initial cards)
  if (state.phase === PHASES.SETUP_FLIP) {
    if (action.type !== 'setup_flip') {
      return { ok: false, error: 'Bitte decke zuerst 2 Startkarten auf.', events: [] };
    }
    if (player.setupFlipsDone >= 2) {
      return { ok: false, error: 'Du hast bereits 2 Karten aufgedeckt.', events: [] };
    }
    const idx = action.cellIndex;
    if (!Number.isInteger(idx) || idx < 0 || idx >= 12) {
      return { ok: false, error: 'Ungültige Kartenposition.', events: [] };
    }
    const cell = player.board[idx];
    if (cell.removed || cell.revealed) {
      return { ok: false, error: 'Diese Karte ist bereits aufgedeckt.', events: [] };
    }

    cell.revealed = true;
    player.setupFlipsDone += 1;
    events.push({ type: 'setup_flipped', playerId, cellIndex: idx, value: cell.value });

    // Check if all players finished flipping 2 cards
    if (state.players.every((p) => p.setupFlipsDone >= 2)) {
      state.activePlayerIndex = resolveStartingPlayer(state, rng);
      state.phase = PHASES.CHOOSE_DRAW;
      state.turnCounter += 1;
      events.push({
        type: 'play_started',
        startingPlayerId: state.players[state.activePlayerIndex].id,
      });
    }

    state.lastEvent = events[events.length - 1];
    return { ok: true, events };
  }

  // All remaining playing phases require it to be this player's turn
  if (
    state.phase === PHASES.ROUND_OVER ||
    state.phase === PHASES.GAME_OVER
  ) {
    return { ok: false, error: 'Die Runde ist bereits beendet.', events: [] };
  }

  if (playerIndex !== state.activePlayerIndex) {
    return { ok: false, error: 'Du bist aktuell nicht am Zug.', events: [] };
  }

  // Phase: CHOOSE_DRAW
  if (state.phase === PHASES.CHOOSE_DRAW) {
    if (action.type === 'draw_discard') {
      if (state.discardPile.length === 0) {
        return { ok: false, error: 'Der Ablagestapel ist leer.', events: [] };
      }
      const card = state.discardPile.pop();
      state.drawnCard = card;
      state.drawnSource = 'discard';
      state.phase = PHASES.PLACE_DISCARD;
      events.push({ type: 'drew_discard', playerId, value: card });
      state.lastEvent = events[events.length - 1];
      return { ok: true, events };
    }

    if (action.type === 'draw_deck') {
      if (!ensureDeckHasCard(state, rng)) {
        return { ok: false, error: 'Keine Karten mehr im Stapel.', events: [] };
      }
      const card = state.deck.pop();
      // Immediately reshuffle if deck just emptied so deck count stays accurate
      ensureDeckHasCard(state, rng);
      state.drawnCard = card;
      state.drawnSource = 'deck';
      state.phase = PHASES.DECIDE_DRAWN;
      events.push({ type: 'drew_deck', playerId, value: card });
      state.lastEvent = events[events.length - 1];
      return { ok: true, events };
    }

    return { ok: false, error: 'Ziehe zuerst eine Karte vom Nachzieh- oder Ablagestapel.', events: [] };
  }

  // Phase: PLACE_DISCARD (must swap drawn discard card with one of player's cards)
  if (state.phase === PHASES.PLACE_DISCARD) {
    if (action.type !== 'swap_card') {
      return { ok: false, error: 'Die Karte vom Ablagestapel muss getauscht werden.', events: [] };
    }
    return executeSwap(state, playerIndex, action.cellIndex, events, rng);
  }

  // Phase: DECIDE_DRAWN (swap with a card OR discard drawn card & flip hidden)
  if (state.phase === PHASES.DECIDE_DRAWN) {
    if (action.type === 'swap_card') {
      return executeSwap(state, playerIndex, action.cellIndex, events, rng);
    }

    if (action.type === 'discard_drawn') {
      const hiddenCount = countHiddenCards(player.board);
      if (hiddenCount === 0) {
        return { ok: false, error: 'Keine verdeckte Karte zum Aufdecken vorhanden.', events: [] };
      }
      const discardedValue = state.drawnCard;
      state.discardPile.push(discardedValue);
      state.drawnCard = null;
      state.drawnSource = null;
      state.phase = PHASES.MUST_FLIP;
      events.push({ type: 'discarded_drawn', playerId, value: discardedValue });
      state.lastEvent = events[events.length - 1];
      return { ok: true, events };
    }

    return { ok: false, error: 'Tausche die gezogene Karte oder wirf sie ab.', events: [] };
  }

  // Phase: MUST_FLIP (after discarding drawn deck card, must flip one hidden card)
  if (state.phase === PHASES.MUST_FLIP) {
    if (action.type !== 'flip_card') {
      return { ok: false, error: 'Bitte decke eine deiner verdeckten Karten auf.', events: [] };
    }
    const idx = action.cellIndex;
    if (!Number.isInteger(idx) || idx < 0 || idx >= 12) {
      return { ok: false, error: 'Ungültige Kartenposition.', events: [] };
    }
    const cell = player.board[idx];
    if (cell.removed || cell.revealed) {
      return { ok: false, error: 'Wähle eine verdeckte Karte zum Aufdecken.', events: [] };
    }

    cell.revealed = true;
    events.push({ type: 'flipped_card', playerId, cellIndex: idx, value: cell.value });

    const cleared = clearCompletedColumns(state, playerIndex);
    for (const colInfo of cleared) {
      events.push({ type: 'column_cleared', playerId, ...colInfo });
    }

    finishTurn(state, playerIndex, events);
    state.lastEvent = events[events.length - 1];
    return { ok: true, events };
  }

  return { ok: false, error: 'Ungültiger Spielzustand.', events: [] };
}

function executeSwap(state, playerIndex, cellIndex, events) {
  const player = state.players[playerIndex];
  if (!Number.isInteger(cellIndex) || cellIndex < 0 || cellIndex >= 12) {
    return { ok: false, error: 'Ungültige Kartenposition.', events: [] };
  }
  const cell = player.board[cellIndex];
  if (cell.removed) {
    return { ok: false, error: 'Diese Spalte wurde bereits abgeräumt.', events: [] };
  }

  const newValue = state.drawnCard;
  const oldValue = cell.value;
  const wasRevealed = cell.revealed;

  cell.value = newValue;
  cell.revealed = true;

  // Swapped-out card goes onto discard pile BEFORE any completed column triple!
  state.discardPile.push(oldValue);
  state.drawnCard = null;
  state.drawnSource = null;

  events.push({
    type: 'swapped_card',
    playerId: player.id,
    cellIndex,
    newValue,
    oldValue,
    wasRevealed,
  });

  // Official rule: completed triple goes onto discard pile AFTER the swapped-out card
  const cleared = clearCompletedColumns(state, playerIndex);
  for (const colInfo of cleared) {
    events.push({ type: 'column_cleared', playerId: player.id, ...colInfo });
  }

  finishTurn(state, playerIndex, events);
  state.lastEvent = events[events.length - 1];
  return { ok: true, events };
}

function finishTurn(state, playerIndex, events) {
  const player = state.players[playerIndex];

  // Check if this player just triggered round end
  if (state.roundEnderIndex === null && countHiddenCards(player.board) === 0) {
    state.roundEnderIndex = playerIndex;
    state.finalTurnsRemaining = state.players.length - 1;
    events.push({ type: 'round_end_triggered', playerId: player.id });
  } else if (state.roundEnderIndex !== null) {
    state.finalTurnsRemaining -= 1;
  }

  if (state.roundEnderIndex !== null && state.finalTurnsRemaining <= 0) {
    finalizeRound(state, events);
    return;
  }

  state.activePlayerIndex = (playerIndex + 1) % state.players.length;
  state.phase = PHASES.CHOOSE_DRAW;
  state.turnCounter += 1;
}

function finalizeRound(state, events) {
  // 1. Flip all remaining face-down cards and apply triple rule to newly revealed columns
  for (let i = 0; i < state.players.length; i++) {
    const p = state.players[i];
    for (const cell of p.board) {
      if (!cell.removed && !cell.revealed) {
        cell.revealed = true;
      }
    }
    const cleared = clearCompletedColumns(state, i);
    for (const colInfo of cleared) {
      events.push({ type: 'column_cleared', playerId: p.id, ...colInfo });
    }
  }

  // 2. Compute raw round scores
  const rawScores = state.players.map((p) => getTotalBoardScore(p.board));

  // 3. Apply doubling rule for the round ender (only if raw score > 0 and not strictly lowest)
  const enderIdx = state.roundEnderIndex;
  let minOtherScore = Infinity;
  for (let i = 0; i < rawScores.length; i++) {
    if (i !== enderIdx && rawScores[i] < minOtherScore) {
      minOtherScore = rawScores[i];
    }
  }

  const roundEntry = {
    roundNumber: state.roundNumber,
    enderId: state.players[enderIdx]?.id || null,
    scores: {},
  };

  for (let i = 0; i < state.players.length; i++) {
    const p = state.players[i];
    const raw = rawScores[i];
    const shouldDouble = i === enderIdx && raw > 0 && minOtherScore <= raw;
    const finalRoundScore = shouldDouble ? raw * 2 : raw;

    p.lastRoundRawScore = raw;
    p.lastRoundDoubled = shouldDouble;
    p.lastRoundScore = finalRoundScore;
    p.totalScore += finalRoundScore;

    roundEntry.scores[p.id] = {
      raw,
      final: finalRoundScore,
      doubled: shouldDouble,
      total: p.totalScore,
    };
  }

  state.roundHistory.push(roundEntry);
  state.previousRoundEnderIndex = enderIdx;

  // 4. Check game end condition
  const reachedPointLimit =
    state.settings.endMode === 'points' &&
    state.players.some((p) => p.totalScore >= state.settings.targetPoints);
  const reachedRoundLimit =
    state.settings.endMode === 'rounds' &&
    state.roundNumber >= state.settings.targetRounds;

  if (reachedPointLimit || reachedRoundLimit) {
    const minTotal = Math.min(...state.players.map((p) => p.totalScore));
    state.winners = state.players
      .filter((p) => p.totalScore === minTotal)
      .map((p) => p.id);
    state.phase = PHASES.GAME_OVER;
    events.push({ type: 'game_over', winners: state.winners, roundEntry });
  } else {
    state.phase = PHASES.ROUND_OVER;
    events.push({ type: 'round_over', roundEntry });
  }
}

/**
 * Produce an anti-cheat sanitized view of GameState for a specific viewer.
 * Hidden card values and deck contents are NEVER exposed to any client.
 * A drawn card is intentionally visible to all players (open play, like at a real table).
 */
export function sanitizeStateForPlayer(state, viewerPlayerId) {
  const isRoundComplete =
    state.phase === PHASES.ROUND_OVER || state.phase === PHASES.GAME_OVER;
  const activePlayer = state.players[state.activePlayerIndex];
  const isViewerActive = activePlayer && activePlayer.id === viewerPlayerId;

  const sanitizedDrawnCard = state.drawnCard === null ? null : state.drawnCard;

  return {
    settings: { ...state.settings },
    roundNumber: state.roundNumber,
    phase: state.phase,
    activePlayerIndex: state.activePlayerIndex,
    activePlayerId: activePlayer ? activePlayer.id : null,
    drawnCard: sanitizedDrawnCard,
    drawnCardHidden: false,
    drawnSource: state.drawnSource,
    deckCount: state.deck.length,
    discardTop:
      state.discardPile.length > 0
        ? state.discardPile[state.discardPile.length - 1]
        : null,
    discardCount: state.discardPile.length,
    roundEnderIndex: state.roundEnderIndex,
    roundEnderId:
      state.roundEnderIndex !== null
        ? state.players[state.roundEnderIndex]?.id ?? null
        : null,
    finalTurnsRemaining: state.finalTurnsRemaining,
    roundHistory: state.roundHistory,
    winners: state.winners,
    turnCounter: state.turnCounter,
    lastEvent: sanitizeEvent(state.lastEvent, viewerPlayerId),
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      isBot: p.isBot,
      botDifficulty: p.botDifficulty,
      totalScore: p.totalScore,
      lastRoundScore: p.lastRoundScore,
      lastRoundRawScore: p.lastRoundRawScore,
      lastRoundDoubled: p.lastRoundDoubled,
      setupFlipsDone: p.setupFlipsDone,
      visibleScore: getVisibleScore(p.board),
      hiddenCount: countHiddenCards(p.board),
      board: p.board.map((cell) => ({
        value: cell.revealed || isRoundComplete ? cell.value : null,
        revealed: cell.revealed,
        removed: cell.removed,
      })),
    })),
  };
}

function sanitizeEvent(ev) {
  if (!ev) return null;
  return { ...ev };
}

function clampInt(val, min, max) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}
