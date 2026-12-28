/**
 * Shared 60fps Skyjo Card Animation Engine (Flying Glide + 3D Flip + Triple Sweep).
 *
 * Designed to be 100% non-blocking (pointer-events: none overlay), layout-shift-free,
 * and shared identically between both the main Skyjo app and Skyjo Strategy Trainer.
 */

import { COLUMNS, PHASES } from './engine.js';

const REDUCED_MOTION =
  typeof window !== 'undefined' &&
  window.matchMedia &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const hideTokens = new WeakMap();

function getColorClass(value) {
  if (value <= -1) return 'val-neg';
  if (value === 0) return 'val-zero';
  if (value <= 4) return 'val-low';
  if (value <= 8) return 'val-mid';
  return 'val-high';
}

function renderFaceMarkup(value, compact = false) {
  const cls = getColorClass(value);
  const ul = value === 6 || value === 9 ? ' underlined' : '';
  if (compact) {
    return `
      <div class="skyjo-card anim-card-face ${cls} compact-anim-card">
        <span class="card-main-num${ul}">${value}</span>
      </div>
    `;
  }
  return `
    <div class="skyjo-card anim-card-face ${cls}">
      <span class="card-corner tl${ul}">${value}</span>
      <span class="card-main-num${ul}">${value}</span>
      <span class="card-corner br${ul}">${value}</span>
    </div>
  `;
}

function renderBackMarkup(compact = false) {
  if (compact) {
    return `<div class="skyjo-card card-back compact-back anim-card-face"></div>`;
  }
  return `
    <div class="skyjo-card card-back anim-card-face">
      <div class="card-back-mosaic"><span>SKYJO</span></div>
    </div>
  `;
}

function ensureOverlayLayer() {
  if (typeof document === 'undefined') return null;
  let layer = document.getElementById('skyjo-card-anim-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'skyjo-card-anim-layer';
    layer.className = 'card-anim-layer';
    layer.setAttribute('aria-hidden', 'true');
    document.body.appendChild(layer);
  }
  return layer;
}

function isUsableRect(rect) {
  return Boolean(rect && rect.width >= 4 && rect.height >= 4);
}

export function captureRect(el) {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!isUsableRect(r)) return null;
  return {
    left: r.left,
    top: r.top,
    width: r.width,
    height: r.height,
    isMini: el.classList.contains('mini-cell'),
  };
}

function temporarilyHideElement(el, durationMs) {
  if (!el) return;
  const token = (hideTokens.get(el) || 0) + 1;
  hideTokens.set(el, token);
  el.style.visibility = 'hidden';
  window.setTimeout(() => {
    if (hideTokens.get(el) === token) {
      el.style.visibility = '';
    }
  }, durationMs);
}

/**
 * Turn the back away (0° -> 90°), then the face in (-90° -> 0°). The face never
 * passes a mirrored angle, so this does not depend on backface-visibility.
 */
function animateFlipFaces(wrapper, { duration, delay, midScale = 1 }) {
  const timing = { duration, delay, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' };
  const flat = 'scale(1) rotateY(0deg)';
  const backEdge = `scale(${midScale}) rotateY(90deg)`;
  const faceEdge = `scale(${midScale}) rotateY(-90deg)`;
  wrapper
    .querySelector('.flip-3d-front')
    .animate([{ transform: flat }, { transform: backEdge, offset: 0.5 }, { transform: backEdge }], timing);
  return wrapper
    .querySelector('.flip-3d-back')
    .animate([{ transform: faceEdge }, { transform: faceEdge, offset: 0.5 }, { transform: flat }], timing);
}

/**
 * Fly a card smoothly across the viewport from `fromRect` to `toRect`,
 * optionally flipping 180° in 3D from card-back to face-up during flight.
 *
 * Uses center-aligned geometry at the larger endpoint's native resolution so cards
 * flying to/from compact opponent mini-cells never blur, clip, or overflow cell bounds.
 */
export function flyCard({
  fromRect,
  toRect,
  value = null,
  flip = false,
  faceDownOnly = false,
  duration = 340,
  delay = 0,
  arcLift = 26,
  hideTargetEl = null,
  goldenGlow = false,
}) {
  if (REDUCED_MOTION || !isUsableRect(fromRect) || !isUsableRect(toRect)) return 0;
  const layer = ensureOverlayLayer();
  if (!layer) return 0;

  const isFromMini = fromRect.isMini;
  const isToMini = toRect.isMini;
  const compactFace = isToMini;
  const compactBack = isFromMini && !flip;

  // Render at the larger endpoint's size centered on fromRect's center to prevent upscaling blur/overflow
  const baseW = Math.max(fromRect.width, toRect.width);
  const baseH = Math.max(fromRect.height, toRect.height);
  const fromCx = fromRect.left + fromRect.width * 0.5;
  const fromCy = fromRect.top + fromRect.height * 0.5;
  const toCx = toRect.left + toRect.width * 0.5;
  const toCy = toRect.top + toRect.height * 0.5;

  const startScaleX = fromRect.width / baseW;
  const startScaleY = fromRect.height / baseH;
  const endScaleX = toRect.width / baseW;
  const endScaleY = toRect.height / baseH;

  const wrapper = document.createElement('div');
  wrapper.className = `flying-card-wrap${goldenGlow ? ' triple-glow' : ''}`;
  wrapper.style.left = `${(fromCx - baseW * 0.5).toFixed(1)}px`;
  wrapper.style.top = `${(fromCy - baseH * 0.5).toFixed(1)}px`;
  wrapper.style.width = `${baseW.toFixed(1)}px`;
  wrapper.style.height = `${baseH.toFixed(1)}px`;
  wrapper.style.transformOrigin = 'center center';

  if (flip && typeof value === 'number') {
    wrapper.innerHTML = `
      <div class="flip-3d-front">${renderBackMarkup(isFromMini)}</div>
      <div class="flip-3d-back">${renderFaceMarkup(value, compactFace)}</div>
    `;
  } else if (faceDownOnly || typeof value !== 'number') {
    wrapper.innerHTML = renderBackMarkup(compactBack);
  } else {
    wrapper.innerHTML = renderFaceMarkup(value, compactFace);
  }

  if (hideTargetEl) {
    temporarilyHideElement(hideTargetEl, delay + duration);
  }

  layer.appendChild(wrapper);

  const dx = toCx - fromCx;
  const dy = toCy - fromCy;

  // Gentle arc & scale interpolation without blowing up inside small opponent headers
  const effectiveArc = isFromMini || isToMini ? Math.min(arcLift, 16) : arcLift;
  const midX = dx * 0.52;
  const midY = dy * 0.52 - effectiveArc;
  const boost = isFromMini || isToMini ? 1.02 : 1.05;
  const midScaleX = Math.min(1.06, ((startScaleX + endScaleX) * 0.5) * boost);
  const midScaleY = Math.min(1.06, ((startScaleY + endScaleY) * 0.5) * boost);
  const tiltDeg = Math.max(-6, Math.min(6, dx * 0.018));

  const moveAnim = wrapper.animate(
    [
      {
        transform: `translate3d(0px, 0px, 0px) scale(${startScaleX.toFixed(3)}, ${startScaleY.toFixed(3)}) rotate(0deg)`,
        opacity: 1,
      },
      {
        transform: `translate3d(${midX.toFixed(1)}px, ${midY.toFixed(1)}px, 0px) scale(${midScaleX.toFixed(3)}, ${midScaleY.toFixed(3)}) rotate(${tiltDeg.toFixed(1)}deg)`,
        opacity: 1,
        offset: 0.5,
      },
      {
        transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0px) scale(${endScaleX.toFixed(3)}, ${endScaleY.toFixed(3)}) rotate(0deg)`,
        opacity: 1,
      },
    ],
    {
      duration,
      delay,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      fill: 'both',
    }
  );

  if (flip && typeof value === 'number') {
    animateFlipFaces(wrapper, {
      duration: Math.round(duration * 0.85),
      delay: delay + Math.round(duration * 0.08),
    });
  }

  moveAnim.onfinish = () => {
    wrapper.remove();
  };
  moveAnim.oncancel = () => {
    wrapper.remove();
  };

  return delay + duration;
}

/**
 * Play a crisp 3D card-flip reveal directly on top of a target slot element.
 */
export function flipCardInPlace({
  targetEl,
  value,
  duration = 360,
  delay = 0,
}) {
  if (REDUCED_MOTION || !targetEl || typeof value !== 'number') return 0;
  const rect = captureRect(targetEl);
  if (!rect) return 0;
  const layer = ensureOverlayLayer();
  if (!layer) return 0;

  const compact = rect.isMini;
  const wrapper = document.createElement('div');
  wrapper.className = 'flying-card-wrap in-place-flip';
  wrapper.style.left = `${rect.left}px`;
  wrapper.style.top = `${rect.top}px`;
  wrapper.style.width = `${rect.width}px`;
  wrapper.style.height = `${rect.height}px`;
  wrapper.innerHTML = `
    <div class="flip-3d-front">${renderBackMarkup(compact)}</div>
    <div class="flip-3d-back">${renderFaceMarkup(value, compact)}</div>
  `;

  temporarilyHideElement(targetEl, delay + duration);
  layer.appendChild(wrapper);

  const anim = animateFlipFaces(wrapper, { duration, delay, midScale: compact ? 1.04 : 1.09 });

  anim.onfinish = () => wrapper.remove();
  anim.oncancel = () => wrapper.remove();
  return delay + duration;
}

/**
 * Capture key table element rects BEFORE a re-render so outgoing positions
 * (like the spotlight card before it hides) are accurately preserved.
 */
export function captureTableSnapshotRects(resolver) {
  return {
    deck: captureRect(resolver.getDeckEl()),
    discard: captureRect(resolver.getDiscardEl()),
    spotlight: captureRect(resolver.getSpotlightCardEl()),
  };
}

/**
 * Automatically detect what changed between `prevGame` and `nextGame` and
 * orchestrate all matching glide, 3D flip, and column-clear animations!
 *
 * resolver: {
 *   getDeckEl: () => Element | null,
 *   getDiscardEl: () => Element | null,
 *   getSpotlightCardEl: () => Element | null,
 *   getCellEl: (playerId, cellIndex) => Element | null,
 * }
 */
export function animateGameTransition(prevGame, nextGame, prevRects, resolver) {
  if (REDUCED_MOTION || !prevGame || !nextGame) return 0;
  // Don't animate across different rounds
  if (prevGame.roundNumber !== nextGame.roundNumber) return 0;

  const deckRect = captureRect(resolver.getDeckEl()) || prevRects?.deck;
  const discardEl = resolver.getDiscardEl();
  const discardRect = captureRect(discardEl) || prevRects?.discard;
  const spotlightEl = resolver.getSpotlightCardEl();
  const spotlightRect = captureRect(spotlightEl) || prevRects?.spotlight;

  // 1. Drew from Deck -> glide & 3D-flip to Spotlight (for BOTH human & opponents!)
  if (
    prevGame.phase === PHASES.CHOOSE_DRAW &&
    nextGame.phase === PHASES.DECIDE_DRAWN &&
    typeof nextGame.drawnCard === 'number'
  ) {
    return flyCard({
      fromRect: deckRect,
      toRect: spotlightRect,
      value: nextGame.drawnCard,
      flip: true,
      duration: 360,
      arcLift: 28,
      hideTargetEl: spotlightEl,
    });
  }

  // 2. Drew from Discard -> glide face-up from Discard to Spotlight
  if (
    prevGame.phase === PHASES.CHOOSE_DRAW &&
    nextGame.phase === PHASES.PLACE_DISCARD &&
    typeof nextGame.drawnCard === 'number'
  ) {
    return flyCard({
      fromRect: prevRects?.discard || discardRect,
      toRect: spotlightRect,
      value: nextGame.drawnCard,
      flip: false,
      duration: 300,
      arcLift: 22,
      hideTargetEl: spotlightEl,
    });
  }

  // 3. Discarded drawn deck card -> glide from Spotlight to Discard pile
  if (
    prevGame.phase === PHASES.DECIDE_DRAWN &&
    nextGame.phase === PHASES.MUST_FLIP &&
    typeof prevGame.drawnCard === 'number'
  ) {
    return flyCard({
      fromRect: prevRects?.spotlight || spotlightRect,
      toRect: discardRect,
      value: prevGame.drawnCard,
      flip: false,
      duration: 280,
      arcLift: 20,
      hideTargetEl: discardEl,
    });
  }

  // 4. Swapped drawn card onto a board slot (from DECIDE_DRAWN or PLACE_DISCARD)
  if (
    (prevGame.phase === PHASES.DECIDE_DRAWN || prevGame.phase === PHASES.PLACE_DISCARD) &&
    prevGame.drawnCard !== null &&
    nextGame.drawnCard === null
  ) {
    let maxDur = 0;
    const actorId = prevGame.activePlayerId || prevGame.players[prevGame.activePlayerIndex]?.id;
    const prevPlayer = prevGame.players.find((p) => p.id === actorId);
    const nextPlayer = nextGame.players.find((p) => p.id === actorId);
    if (prevPlayer && nextPlayer) {
      const incomingVal = prevGame.drawnCard;
      const clearedCols = findNewlyClearedColumns(prevPlayer.board, nextPlayer.board);

      let swapIdx = -1;
      if (clearedCols.length > 0) {
        // Pick the slot inside the cleared column that was NOT already revealing incomingVal
        const colCells = COLUMNS[clearedCols[0]];
        swapIdx = colCells.find(
          (i) => !prevPlayer.board[i].revealed || prevPlayer.board[i].value !== incomingVal
        );
        if (swapIdx === undefined) swapIdx = colCells[0];
      } else {
        for (let i = 0; i < 12; i++) {
          const pc = prevPlayer.board[i];
          const nc = nextPlayer.board[i];
          if (pc.removed !== nc.removed || pc.revealed !== nc.revealed || pc.value !== nc.value) {
            swapIdx = i;
            break;
          }
        }
        // Fallback: same value replaced same value (e.g. stalling open swap 5 -> 5)
        if (swapIdx === -1 && nextGame.lastEvent?.type === 'swapped_card') {
          swapIdx = nextGame.lastEvent.cellIndex;
        }
      }

      if (swapIdx >= 0) {
        const targetCellEl = resolver.getCellEl(actorId, swapIdx);
        const targetRect = captureRect(targetCellEl);
        const prevCell = prevPlayer.board[swapIdx];
        const fromSpot = prevRects?.spotlight || deckRect;

        // Incoming card glides from Spotlight -> Board slot
        maxDur = Math.max(
          maxDur,
          flyCard({
            fromRect: fromSpot,
            toRect: targetRect,
            value: incomingVal,
            flip: false,
            duration: 330,
            arcLift: 24,
            hideTargetEl: clearedCols.length === 0 ? targetCellEl : null,
          })
        );

        // Outgoing replaced card glides from Board slot -> Discard pile (3D-flips if it was hidden!)
        const replacedVal =
          prevCell.revealed
            ? prevCell.value
            : clearedCols.length === 0 && typeof nextGame.discardTop === 'number'
              ? nextGame.discardTop
              : null;

        maxDur = Math.max(
          maxDur,
          flyCard({
            fromRect: targetRect,
            toRect: discardRect,
            value: replacedVal,
            flip: !prevCell.revealed && typeof replacedVal === 'number',
            faceDownOnly: !prevCell.revealed && replacedVal === null,
            duration: 350,
            delay: 40,
            arcLift: 26,
            hideTargetEl: clearedCols.length === 0 ? discardEl : null,
          })
        );

        // If swap completed a column triple, sweep all 3 cards to discard with golden glow!
        if (clearedCols.length > 0) {
          maxDur = Math.max(
            maxDur,
            animateClearedColumns(actorId, clearedCols, incomingVal, discardRect, discardEl, resolver, 240)
          );
        }
      }
    }

    // If swap triggered ROUND_OVER / GAME_OVER, gently flip any other newly revealed cards
    if (nextGame.phase === PHASES.ROUND_OVER || nextGame.phase === PHASES.GAME_OVER) {
      maxDur = Math.max(maxDur, animateNewlyRevealedFlips(prevGame, nextGame, resolver, 220, 30));
    }
    return maxDur;
  }

  // 5. Setup flips & MUST_FLIP reveals (and any resulting column clears!)
  let staggerIndex = 0;
  let maxDur = 0;
  for (let p = 0; p < nextGame.players.length; p++) {
    const prevP = prevGame.players[p];
    const nextP = nextGame.players[p];
    if (!prevP || !nextP) continue;

    const clearedCols = findNewlyClearedColumns(prevP.board, nextP.board);
    const clearedSet = new Set(clearedCols.flatMap((c) => COLUMNS[c]));

    for (let i = 0; i < 12; i++) {
      const pc = prevP.board[i];
      const nc = nextP.board[i];
      if (!pc.removed && !pc.revealed && nc.revealed && !nc.removed && typeof nc.value === 'number') {
        const cellEl = resolver.getCellEl(nextP.id, i);
        maxDur = Math.max(
          maxDur,
          flipCardInPlace({
            targetEl: cellEl,
            value: nc.value,
            duration: 360,
            delay: Math.min(240, staggerIndex * 35),
          })
        );
        staggerIndex++;
      }
    }

    if (clearedCols.length > 0) {
      for (const col of clearedCols) {
        // Determine triple value from the 2 previously revealed cards in that column
        const knownCell = COLUMNS[col]
          .map((i) => prevP.board[i])
          .find((c) => c.revealed && typeof c.value === 'number');
        const tripleVal = knownCell ? knownCell.value : nextGame.discardTop;
        maxDur = Math.max(
          maxDur,
          animateClearedColumns(nextP.id, [col], tripleVal, discardRect, discardEl, resolver, 180)
        );
      }
    }

    // Also flip any hidden card in a cleared column that was just flipped to complete the triple
    if (clearedSet.size > 0 && prevGame.phase === PHASES.MUST_FLIP) {
      for (const idx of clearedSet) {
        if (!prevP.board[idx].revealed) {
          const cellEl = resolver.getCellEl(nextP.id, idx);
          if (typeof nextGame.discardTop === 'number') {
            maxDur = Math.max(
              maxDur,
              flipCardInPlace({ targetEl: cellEl, value: nextGame.discardTop, duration: 240, delay: 0 })
            );
          }
        }
      }
    }
  }
  return maxDur;
}

function findNewlyClearedColumns(prevBoard, nextBoard) {
  const cols = [];
  for (let c = 0; c < COLUMNS.length; c++) {
    const indices = COLUMNS[c];
    const wasCleared = indices.every((i) => prevBoard[i].removed);
    const nowCleared = indices.every((i) => nextBoard[i].removed);
    if (!wasCleared && nowCleared) cols.push(c);
  }
  return cols;
}

function animateClearedColumns(playerId, cols, cardValue, discardRect, discardEl, resolver, baseDelay) {
  let step = 0;
  let maxDur = 0;
  for (const c of cols) {
    for (const idx of COLUMNS[c]) {
      const fromRect = captureRect(resolver.getCellEl(playerId, idx));
      maxDur = Math.max(
        maxDur,
        flyCard({
          fromRect,
          toRect: discardRect,
          value: cardValue,
          flip: false,
          duration: 380,
          delay: baseDelay + step * 70,
          arcLift: 32,
          hideTargetEl: step === 2 ? discardEl : null,
          goldenGlow: true,
        })
      );
      step++;
    }
  }
  return maxDur;
}

function animateNewlyRevealedFlips(prevGame, nextGame, resolver, baseDelay, staggerMs) {
  let count = 0;
  let maxDur = 0;
  for (let p = 0; p < nextGame.players.length; p++) {
    const prevP = prevGame.players[p];
    const nextP = nextGame.players[p];
    if (!prevP || !nextP) continue;
    for (let i = 0; i < 12; i++) {
      const pc = prevP.board[i];
      const nc = nextP.board[i];
      if (!pc.removed && !pc.revealed && nc.revealed && !nc.removed && typeof nc.value === 'number') {
        const cellEl = resolver.getCellEl(nextP.id, i);
        maxDur = Math.max(
          maxDur,
          flipCardInPlace({
            targetEl: cellEl,
            value: nc.value,
            duration: 320,
            delay: baseDelay + Math.min(280, count * staggerMs),
          })
        );
        count++;
      }
    }
  }
  return maxDur;
}

/**
 * Show a bold, non-blocking center flash banner when a player reveals their last card
 * and triggers the final turn for all remaining players.
 */
export function showFinalRoundBanner({ enderName, enderScore = null, isMe = false }) {
  if (typeof document === 'undefined') return;

  // Remove any previous banner cleanly
  document.querySelectorAll('.final-round-flash').forEach((el) => el.remove());

  const scorePart = typeof enderScore === 'number' ? ` (${enderScore} Pkt.)` : '';
  const subText = isMe
    ? `Du hast alle Karten offen${scorePart} — alle anderen haben noch 1 Zug!`
    : `${enderName} hat alle Karten offen${scorePart} — dein letzter Zug kommt!`;

  const banner = document.createElement('div');
  banner.className = 'final-round-flash';
  banner.innerHTML = `
    <div class="final-flash-card">
      <div class="final-flash-title">🏁 LETZTER ZUG!</div>
      <div class="final-flash-sub"></div>
    </div>
  `;
  banner.querySelector('.final-flash-sub').textContent = subText;
  document.body.appendChild(banner);

  window.setTimeout(() => {
    banner.classList.add('fade-out');
    window.setTimeout(() => banner.remove(), 340);
  }, 2100);
}
