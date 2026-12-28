/**
 * Skyjo Mobile-First PWA Client Application.
 *
 * - 7 clean dedicated screens (Home, Singleplayer Setup, Multiplayer, Lobby, Game Table, Stats, Rules)
 * - Client-side offline Singleplayer with Save & Resume + 5-Stage Taktik-Curriculum + Pairwise Elo
 * - Authoritative WebSocket Multiplayer with 5-box room code, QR-code invite, explicit + Bot lobby,
 *   cookie session reload recovery, and 30s reconnect countdown
 * - Synchronized 60fps flying card & 3D flip animations with overlap-free table stage
 */

import {
  DECK_EXPECTED_VALUE,
  PHASES,
  countHiddenCards,
  applyAction,
  createGameState,
  sanitizeStateForPlayer,
  startNewRound,
} from './engine.js';
import { chooseBotAction } from './bot.js';
import {
  ELO_MIN,
  ELO_PROFI,
  ELO_GODMODE,
  ELO_METER_ANCHORS,
  DEFAULT_PLAYER_ELO,
  difficultyToElo,
  normalizeDifficultyTag,
  getEloRankInfo,
  updatePairwiseElo,
} from './skill-curriculum.js';
import { sound } from './audio.js';
import {
  loadStats,
  nextWinGoal,
  recordSingleplayerGame,
  recordSingleplayerRound,
  recordSingleplayerTriple,
  resetStats,
  loadAdaptiveSkillState,
  saveAdaptiveSkillState,
  resetAdaptiveSkillState,
  saveSavedSingleplayerGame,
  loadSavedSingleplayerGame,
  clearSavedSingleplayerGame,
} from './stats.js';
import {
  captureTableSnapshotRects,
  animateGameTransition,
  showFinalRoundBanner,
} from './card-anim.js';
import { renderQrSvg } from './qr.js';

const BOT_NAMES = ['Klara', 'Milo', 'Nora', 'Timo', 'Lina', 'Felix', 'Hannah', 'Emil'];
const THEME_KEY = 'skyjo_theme_v2';
const NAME_KEY = 'skyjo_player_name_v1';
const SP_CFG_KEY = 'skyjo_sp_config_v2';
const SETTINGS_KEY = 'skyjo_settings_v1';
const TABLES = ['petrol', 'wald', 'nacht', 'beere'];
const BOT_SPEEDS = { slow: 1.6, normal: 1, fast: 0.6 };

function loadSettings() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
  } catch {}
  return {
    table: TABLES.includes(saved.table) ? saved.table : 'petrol',
    botSpeed: Object.hasOwn(BOT_SPEEDS, saved.botSpeed) ? saved.botSpeed : 'normal',
  };
}

// Unified 6-tier scale used consistently in Singleplayer, Lobby Bots & Disconnect Replacement
const UNIFIED_BOT_TIERS = [
  { tag: 'easy', elo: 650, emoji: '🌱', label: 'Anfänger' },
  { tag: 'medium', elo: 1000, emoji: '🎲', label: 'Freizeit' },
  { tag: 'tactician', elo: 1250, emoji: '🎯', label: 'Taktiker' },
  { tag: 'elo:1375', elo: 1375, emoji: '🧩', label: 'Stratege' },
  { tag: 'hard', elo: 1500, emoji: '🧠', label: 'Profi' },
  { tag: 'expert', elo: ELO_GODMODE, emoji: '👑', label: 'Godmode' },
];

const $ = (id) => document.getElementById(id);

function loadSavedSpConfig() {
  const fallback = {
    playerCount: 4,
    endPreset: 'classic', // 'quick' | 'classic' | 'custom'
    endMode: 'points',
    targetPoints: 100,
    targetRounds: 5,
    adaptive: true,
    masterElo: 1000,
    masterGodmode: false,
    botDifficulties: ['elo:1000', 'elo:1000', 'elo:1000', 'elo:1000', 'elo:1000', 'elo:1000', 'elo:1000'],
  };
  try {
    const raw = localStorage.getItem(SP_CFG_KEY);
    if (!raw) return fallback;
    const p = JSON.parse(raw);
    return {
      ...fallback,
      ...p,
      playerCount: Math.max(2, Math.min(8, Number(p.playerCount) || 4)),
      targetPoints: Math.max(50, Math.min(200, Number(p.targetPoints) || 100)),
      targetRounds: Math.max(1, Math.min(15, Number(p.targetRounds) || 5)),
      botDifficulties: Array.isArray(p.botDifficulties) && p.botDifficulties.length === 7
        ? p.botDifficulties.map(normalizeDifficultyTag)
        : fallback.botDifficulties,
    };
  } catch {
    return fallback;
  }
}

function persistSpConfig() {
  try {
    localStorage.setItem(SP_CFG_KEY, JSON.stringify(appState.spConfig));
  } catch {}
}

const appState = {
  view: 'home',
  prevView: 'home',
  mode: null, // 'single' | 'multi'
  playerName: localStorage.getItem(NAME_KEY) || '',
  activeRoomFromSession: null,

  settings: loadSettings(),
  spConfig: loadSavedSpConfig(),
  spSkill: loadAdaptiveSkillState(),
  spLastSkillChange: null,
  spRawState: null,
  spBotTimer: null,
  spRecordedRound: 0,
  spRecordedGame: false,
  goodSwapStreak: 0,

  mpRoomCode: null,
  mpWs: null,
  mpConnState: 'idle', // 'idle' | 'connecting' | 'connected' | 'reconnecting'
  mpReconnectTimer: null,
  mpReconnectAttempt: 0,
  mpVerifyingSession: false,
  mpPongTimer: null,
  mpRoom: null,
  mpServerOffsetMs: 0,
  mpTickInterval: null,
  mpIntentionalLeave: false,

  currentViewState: null,
  prevRenderedGame: null,
  prevMyBoardSnap: null,
  shownSummaryKey: null,
  lastFinalRoundShownKey: null,
  zoomedOpponentId: null,
  oppLastCell: {},
  deferredBannerTimer: null,
  deferredBannerState: null,
  confirmAction: null,
  deferredInstallPrompt: null,
  toastTimer: null,
};

// ============================================================================
// ICONS, THEME, SOUND, TOAST & NAVIGATION
// ============================================================================

function setView(viewName, { recordPrev = true } = {}) {
  if (recordPrev && appState.view !== viewName) {
    appState.prevView = appState.view;
  }
  appState.view = viewName;

  for (const el of document.querySelectorAll('.view')) {
    el.classList.toggle('active', el.id === `view-${viewName}`);
  }
  document.body.classList.toggle(
    'has-sticky-footer',
    viewName === 'sp-setup' || viewName === 'lobby'
  );

  // Always reset scroll position on screen transitions (fixes menu scroll bug!)
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  const activeView = $(`view-${viewName}`);
  if (activeView) {
    const scroller = activeView.querySelector('.page-scroll');
    if (scroller) scroller.scrollTop = 0;
  }

  if (viewName === 'home') {
    refreshHomeIdentityAndBanners();
  } else if (viewName === 'sp-setup') {
    renderSingleplayerSetup();
  } else if (viewName === 'online') {
    updateOnlineIndicator();
  }
}

function showToast(message, durationMs = 2400) {
  const el = $('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(appState.toastTimer);
  appState.toastTimer = setTimeout(() => {
    el.classList.add('hidden');
  }, durationMs);
}

function applyTheme(theme) {
  const resolved = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', resolved);
  localStorage.setItem(THEME_KEY, resolved);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--bg-app').trim());
  }
}

function renderSettings() {
  const { table, botSpeed } = appState.settings;
  const theme = document.documentElement.dataset.theme;
  const mark = (attr, value) =>
    document.querySelectorAll(`[${attr}]`).forEach((btn) => {
      const on = btn.getAttribute(attr) === String(value);
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
  mark('data-set-theme', theme);
  mark('data-set-table', table);
  mark('data-set-speed', botSpeed);
  mark('data-set-vibration', sound.vibration);
  $('set-volume').value = String(Math.round(sound.volume * 100));
}

function saveSetting(key, value) {
  appState.settings[key] = value;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(appState.settings));
}

function applyTable(table) {
  document.documentElement.dataset.table = table;
  applyTheme(document.documentElement.dataset.theme);
}

function openModal(id) {
  const el = $(id);
  if (el) el.classList.remove('hidden');
}

function closeModal(id) {
  const el = $(id);
  if (el) el.classList.add('hidden');
}

function closeAllModals() {
  document.querySelectorAll('.modal-backdrop').forEach((el) => el.classList.add('hidden'));
}

function openConfirmModal({ title, description, confirmLabel = 'Bestätigen', onConfirm }) {
  $('modal-confirm-title').textContent = title;
  $('modal-confirm-desc').textContent = description;
  $('btn-confirm-ok').textContent = confirmLabel;
  appState.confirmAction = onConfirm;
  openModal('modal-confirm');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getEffectiveName() {
  return (appState.playerName || '').trim() || 'Du';
}

function formatPlayerNameWithSelf(name, isMe) {
  const clean = String(name || '').trim() || (isMe ? 'Du' : 'Spieler');
  if (!isMe || clean.toLowerCase() === 'du') return escapeHtml(clean);
  return `${escapeHtml(clean)} (Du)`;
}

function getCardColorClass(value) {
  if (value <= -1) return 'val-neg';
  if (value === 0) return 'val-zero';
  if (value <= 4) return 'val-low';
  if (value <= 8) return 'val-mid';
  return 'val-high';
}

// Consistent 6/9 underlines on BOTH main digit and corner indices
function renderCardMarkup(value, extraClass = '') {
  const colorCls = getCardColorClass(value);
  const underlineCls = value === 6 || value === 9 ? ' underlined' : '';
  return `
    <div class="skyjo-card ${colorCls} ${extraClass}">
      <span class="card-corner tl${underlineCls}">${value}</span>
      <span class="card-main-num${underlineCls}">${value}</span>
      <span class="card-corner br${underlineCls}">${value}</span>
    </div>
  `;
}

function renderBackCardMarkup(extraClass = '') {
  return `
    <div class="skyjo-card card-back ${extraClass}">
      <div class="card-back-mosaic"><span>SKYJO</span></div>
    </div>
  `;
}

function mapDifficultyToUnifiedTier(diff) {
  const norm = normalizeDifficultyTag(diff);
  if (norm === 'expert') return UNIFIED_BOT_TIERS[5];
  const elo = difficultyToElo(norm);
  if (elo <= 825) return UNIFIED_BOT_TIERS[0];
  if (elo <= 1125) return UNIFIED_BOT_TIERS[1];
  if (elo <= 1312) return UNIFIED_BOT_TIERS[2];
  if (elo <= 1437) return UNIFIED_BOT_TIERS[3];
  return UNIFIED_BOT_TIERS[4];
}

function formatBotShortLabel(diff) {
  const norm = normalizeDifficultyTag(diff);
  if (norm === 'expert') return '👑 Godmode';
  const elo = difficultyToElo(norm);
  const info = getEloRankInfo(elo);
  return `${info.emoji} ${info.shortLabel} (${elo})`;
}

// ============================================================================
// HOME SCREEN & IDENTITY
// ============================================================================

function refreshHomeIdentityAndBanners() {
  $('home-name-label').textContent = getEffectiveName();
  appState.spSkill = loadAdaptiveSkillState();
  const rank = getEloRankInfo(appState.spSkill.elo);
  $('home-elo-label').textContent = `${rank.emoji} ${rank.elo}`;

  // Saved Singleplayer resume banner
  const saved = loadSavedSingleplayerGame();
  const spBanner = $('saved-sp-banner');
  if (saved && saved.state && saved.state.phase !== PHASES.GAME_OVER) {
    const pCount = saved.state.players.length;
    $('saved-sp-label').textContent = `Runde ${saved.state.roundNumber} · ${pCount} Spieler`;
    spBanner.classList.remove('hidden');
  } else {
    spBanner.classList.add('hidden');
  }

  // Active Multiplayer rejoin banner
  if (appState.activeRoomFromSession) {
    $('rejoin-room-label').textContent = `Raum ${appState.activeRoomFromSession}`;
    $('rejoin-banner').classList.remove('hidden');
  } else {
    $('rejoin-banner').classList.add('hidden');
  }
}

async function savePlayerName(rawName) {
  const cleaned = String(rawName || '').trim().replace(/\s+/g, ' ').slice(0, 18);
  appState.playerName = cleaned;
  localStorage.setItem(NAME_KEY, cleaned);
  refreshHomeIdentityAndBanners();
  if (navigator.onLine) {
    try {
      await fetch('/api/session/name', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ name: getEffectiveName() }),
      });
    } catch {}
  }
}

// ============================================================================
// ELO METER (Only shown in Stats Screen & Game-Over Summary — never duplicated)
// ============================================================================

function renderEloMeterHtml(elo, { trendHtml = '', headerLabel = 'Dein Elo-Rating' } = {}) {
  const info = getEloRankInfo(elo);
  const pct = Math.max(0, Math.min(100, info.percent));
  const nodesHtml = ELO_METER_ANCHORS.map((anchor) => {
    const pos = ((anchor.elo - ELO_MIN) / (ELO_PROFI - ELO_MIN)) * 100;
    const isNearest = Math.abs(info.elo - anchor.elo) < 160;
    return `
      <div class="skill-node${isNearest ? ' is-nearest' : ''}" style="left:${pos.toFixed(1)}%">
        <span class="skill-node-emoji">${anchor.emoji}</span>
        <span class="skill-node-label">${anchor.elo}</span>
      </div>
    `;
  }).join('');

  return `
    <div class="skill-meter-box">
      <div class="skill-header">
        <span class="skill-header-title">${escapeHtml(headerLabel)}</span>
        <div class="skill-header-badges">
          <span class="skill-tier-badge">${info.emoji} ${info.elo} · ${escapeHtml(info.title)}</span>
          ${trendHtml}
        </div>
      </div>
      <div class="skill-meter">
        <div class="skill-track-wrap">
          <div class="skill-track">
            <div class="skill-fill" style="width:${pct.toFixed(1)}%"></div>
          </div>
          <div class="skill-thumb" style="left:${pct.toFixed(1)}%"></div>
        </div>
        <div class="skill-nodes">${nodesHtml}</div>
      </div>
    </div>
  `;
}

// ============================================================================
// SINGLEPLAYER SETUP SCREEN
// ============================================================================

function renderSingleplayerSetup() {
  const cfg = appState.spConfig;
  appState.spSkill = loadAdaptiveSkillState();

  // Player count stepper
  $('sp-players-val').textContent = String(cfg.playerCount);
  $('sp-players-dec').disabled = cfg.playerCount <= 2;
  $('sp-players-inc').disabled = cfg.playerCount >= 8;

  // Game end presets & custom steppers
  $('sp-preset-quick').classList.toggle('active', cfg.endPreset === 'quick');
  $('sp-preset-classic').classList.toggle('active', cfg.endPreset === 'classic');
  $('sp-preset-custom').classList.toggle('active', cfg.endPreset === 'custom');
  $('sp-custom-end-wrap').classList.toggle('hidden', cfg.endPreset !== 'custom');

  $('sp-end-points').classList.toggle('active', cfg.endMode === 'points');
  $('sp-end-rounds').classList.toggle('active', cfg.endMode === 'rounds');
  $('sp-points-control').classList.toggle('hidden', cfg.endMode !== 'points');
  $('sp-rounds-control').classList.toggle('hidden', cfg.endMode !== 'rounds');

  $('sp-points-val').textContent = `${cfg.targetPoints} Pkt.`;
  $('sp-points-dec').disabled = cfg.targetPoints <= 50;
  $('sp-points-inc').disabled = cfg.targetPoints >= 200;

  $('sp-rounds-val').textContent = cfg.targetRounds === 1 ? '1 Runde' : `${cfg.targetRounds} Runden`;
  $('sp-rounds-dec').disabled = cfg.targetRounds <= 1;
  $('sp-rounds-inc').disabled = cfg.targetRounds >= 15;

  $('sp-end-summary').textContent =
    cfg.endMode === 'points'
      ? `Bis ${cfg.targetPoints} Pkt.`
      : `${cfg.targetRounds} ${cfg.targetRounds === 1 ? 'Runde' : 'Runden'}`;

  // Adaptive vs Manual toggle
  $('sp-mode-adaptive').classList.toggle('active', cfg.adaptive);
  $('sp-mode-manual').classList.toggle('active', !cfg.adaptive);
  $('sp-adaptive-card').classList.toggle('hidden', !cfg.adaptive);
  $('sp-manual-bots').classList.toggle('hidden', cfg.adaptive);

  // Adaptive clean summary
  const rank = getEloRankInfo(appState.spSkill.elo);
  $('sp-adaptive-emoji').textContent = rank.emoji;
  $('sp-adaptive-rank-line').textContent = `${rank.elo} · ${rank.title}`;

  // Manual preset buttons & Godmode pill
  const botCount = cfg.playerCount - 1;
  const activeDiffs = cfg.botDifficulties.slice(0, botCount);
  const allSame = activeDiffs.every((d) => d === activeDiffs[0]);
  const allGodmode = allSame && activeDiffs[0] === 'expert';
  const uniformElo = allSame && !allGodmode ? difficultyToElo(activeDiffs[0]) : null;

  document.querySelectorAll('[data-sp-elo]').forEach((btn) => {
    const val = Number(btn.dataset.spElo);
    btn.classList.toggle('active', uniformElo === val);
  });
  $('btn-sp-all-godmode').classList.toggle('active', allGodmode);

  // Fine-tuning disclosures (Elo slider for all + tier per bot)
  const masterElo = uniformElo ?? cfg.masterElo;
  $('sp-master-elo-range').value = String(masterElo);
  const masterInfo = getEloRankInfo(masterElo);
  $('sp-master-elo-badge').textContent = allGodmode
    ? '👑 Godmode (1570)'
    : `${masterInfo.emoji} ${masterInfo.elo} · ${masterInfo.shortLabel}`;

  if (!allSame) $('sp-master-elo-badge').textContent = 'Gemischt';
  $('sp-bots-summary-hint').textContent = allSame ? 'Alle gleich' : 'Gemischt';

  const list = $('sp-bots-list');
  list.innerHTML = '';
  for (let i = 0; i < botCount; i++) {
    const curDiff = normalizeDifficultyTag(cfg.botDifficulties[i] || 'medium');
    const row = document.createElement('div');
    row.className = 'bot-fine-row';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'bot-slot-name';
    nameSpan.textContent = `${BOT_NAMES[i] || `Bot ${i + 1}`}`;

    const { toggle, panel } = createBotTierControl(row, (tag) => {
      cfg.botDifficulties[i] = normalizeDifficultyTag(tag);
      persistSpConfig();
      renderSingleplayerSetup();
      $('sp-bots-list').children[i]?.querySelector('.bot-tier-toggle')?.focus();
    });
    row.append(nameSpan, toggle, panel);
    updateBotTierControl(row, nameSpan.textContent, curDiff);
    list.appendChild(row);
  }
}

function setAllSpBots(diffTag) {
  const cfg = appState.spConfig;
  const norm = normalizeDifficultyTag(diffTag);
  cfg.masterGodmode = norm === 'expert';
  if (norm !== 'expert') {
    cfg.masterElo = difficultyToElo(norm);
  }
  for (let i = 0; i < 7; i++) {
    cfg.botDifficulties[i] = norm;
  }
  persistSpConfig();
  renderSingleplayerSetup();
}

// ============================================================================
// SINGLEPLAYER ENGINE + SAVE / RESUME
// ============================================================================

function startSingleplayerGame() {
  stopSingleplayerTimers();
  clearDeferredBannerTimer();
  clearSavedSingleplayerGame();

  const cfg = appState.spConfig;
  const myName = getEffectiveName();
  const players = [{ id: 'me', name: myName, isBot: false, botDifficulty: 'medium' }];
  const curElo = loadAdaptiveSkillState().elo;

  for (let i = 0; i < cfg.playerCount - 1; i++) {
    const botDiff = cfg.adaptive
      ? `adaptive:${curElo}`
      : normalizeDifficultyTag(cfg.botDifficulties[i] || 'medium');
    players.push({
      id: `bot_${i + 1}`,
      name: BOT_NAMES[i] || `Bot ${i + 1}`,
      isBot: true,
      botDifficulty: botDiff,
    });
  }

  appState.mode = 'single';
  appState.spRecordedRound = 0;
  appState.goodSwapStreak = 0;
  appState.spRecordedGame = false;
  appState.prevRenderedGame = null;
  appState.prevMyBoardSnap = null;
  appState.shownSummaryKey = null;
  appState.lastFinalRoundShownKey = null;
  appState.spLastSkillChange = null;

  appState.spRawState = createGameState(players, {
    endMode: cfg.endMode,
    targetPoints: cfg.targetPoints,
    targetRounds: cfg.targetRounds,
  });

  setView('game');
  syncSingleplayerView();
  scheduleSingleplayerBots();
}

function resumeSavedSingleplayerGame() {
  const saved = loadSavedSingleplayerGame();
  if (!saved || !saved.state) {
    showToast('Keine gespeicherte Partie gefunden.');
    refreshHomeIdentityAndBanners();
    return;
  }
  stopSingleplayerTimers();
  clearDeferredBannerTimer();
  clearSavedSingleplayerGame();

  appState.mode = 'single';
  appState.spRawState = saved.state;
  appState.spRecordedRound = saved.recordedRound || 0;
  appState.spRecordedGame = false;
  appState.prevRenderedGame = null;
  appState.prevMyBoardSnap = null;
  appState.shownSummaryKey = null;
  appState.lastFinalRoundShownKey = null;
  appState.spLastSkillChange = null;

  setView('game');
  syncSingleplayerView();
  scheduleSingleplayerBots();
  showToast('Gespeicherte Partie fortgesetzt.');
}

function stopSingleplayerTimers() {
  if (appState.spBotTimer) {
    clearTimeout(appState.spBotTimer);
    appState.spBotTimer = null;
  }
}

function clearDeferredBannerTimer() {
  if (appState.deferredBannerTimer) {
    clearTimeout(appState.deferredBannerTimer);
    appState.deferredBannerTimer = null;
  }
  appState.deferredBannerState = null;
}

function handleSingleplayerAction(action) {
  if (!appState.spRawState) return;
  clearDeferredBannerTimer();
  const result = applyAction(appState.spRawState, 'me', action);
  if (!result.ok) {
    showToast(result.error);
    return;
  }

  processActionFeedback(result.events, true);
  syncSingleplayerView();
  scheduleSingleplayerBots();
}

function scheduleSingleplayerBots() {
  stopSingleplayerTimers();
  const st = appState.spRawState;
  if (!st || appState.mode !== 'single') return;
  if (st.phase === PHASES.ROUND_OVER || st.phase === PHASES.GAME_OVER) return;

  if (st.phase === PHASES.SETUP_FLIP) {
    const pendingBot = st.players.find((p) => p.isBot && p.setupFlipsDone < 2);
    if (pendingBot) {
      appState.spBotTimer = setTimeout(() => {
        appState.spBotTimer = null;
        if (!appState.spRawState || appState.spRawState.phase !== PHASES.SETUP_FLIP) return;
        const act = chooseBotAction(appState.spRawState, pendingBot.id, pendingBot.botDifficulty);
        if (act) {
          const res = applyAction(appState.spRawState, pendingBot.id, act);
          if (res.ok) processActionFeedback(res.events, false);
          syncSingleplayerView();
          scheduleSingleplayerBots();
        }
      }, 420 * BOT_SPEEDS[appState.settings.botSpeed]);
    }
    return;
  }

  const active = st.players[st.activePlayerIndex];
  if (active && active.isBot) {
    const stepDelay =
      st.phase === PHASES.DECIDE_DRAWN || st.phase === PHASES.PLACE_DISCARD
        ? 1020
        : 640;
    appState.spBotTimer = setTimeout(() => {
      appState.spBotTimer = null;
      if (!appState.spRawState) return;
      const cur = appState.spRawState.players[appState.spRawState.activePlayerIndex];
      if (!cur || !cur.isBot) return;
      const act = chooseBotAction(appState.spRawState, cur.id, cur.botDifficulty);
      if (act) {
        const res = applyAction(appState.spRawState, cur.id, act);
        if (res.ok) processActionFeedback(res.events, false);
        syncSingleplayerView();
        scheduleSingleplayerBots();
      }
    }, stepDelay * BOT_SPEEDS[appState.settings.botSpeed]);
  }
}

function syncSingleplayerView() {
  const sanitized = sanitizeStateForPlayer(appState.spRawState, 'me');
  appState.currentViewState = sanitized;

  if (
    (sanitized.phase === PHASES.ROUND_OVER || sanitized.phase === PHASES.GAME_OVER) &&
    appState.spRecordedRound < sanitized.roundNumber
  ) {
    appState.spRecordedRound = sanitized.roundNumber;
    const me = sanitized.players.find((p) => p.id === 'me');
    if (me && typeof me.lastRoundScore === 'number') {
      recordSingleplayerRound(me.lastRoundScore);
    }
  }
  if (sanitized.phase === PHASES.GAME_OVER && !appState.spRecordedGame) {
    appState.spRecordedGame = true;
    clearSavedSingleplayerGame();
    const me = sanitized.players.find((p) => p.id === 'me');
    if (me) {
      recordSingleplayerGame(me.totalScore, sanitized.winners.includes('me'));

      const oppPlayers = appState.spRawState.players.filter((p) => p.id !== 'me');
      const oppScores = oppPlayers.map((p) => p.totalScore);
      const oppDiffs = oppPlayers.map((p) => p.botDifficulty);

      const curEloState = loadAdaptiveSkillState();
      const change = updatePairwiseElo(curEloState.elo, {
        myScore: me.totalScore,
        opponentScores: oppScores,
        totalPlayers: sanitized.players.length,
        opponentDifficulties: oppDiffs,
        gamesPlayed: curEloState.gamesRated,
      });
      appState.spSkill = saveAdaptiveSkillState({
        elo: change.nextElo,
        gamesRated: curEloState.gamesRated + 1,
      });
      appState.spLastSkillChange = change;
    }
  }

  renderGameTable(sanitized, null);
}

// ============================================================================
// MULTIPLAYER API, 5-BOX ROOM CODE, QR MODAL & WEBSOCKET
// ============================================================================

function getRoomCodeFromBoxes() {
  return Array.from(document.querySelectorAll('.code-char-box'))
    .map((el) => el.value.trim().toUpperCase())
    .join('');
}

function fillRoomCodeBoxes(rawText) {
  let clean = String(rawText || '').trim();
  // Support pasting full invite URLs like https://.../?room=ABCDE
  const urlMatch = clean.match(/[?&]room=([A-Za-z0-9]{4,6})/i);
  if (urlMatch) {
    clean = urlMatch[1];
  }
  const chars = clean.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  const boxes = Array.from(document.querySelectorAll('.code-char-box'));
  boxes.forEach((box, idx) => {
    box.value = chars[idx] || '';
    box.classList.toggle('filled', Boolean(box.value));
  });
  const focusIdx = Math.min(chars.length, boxes.length - 1);
  if (boxes[focusIdx]) boxes[focusIdx].focus();
  return chars;
}

function setupRoomCodeBoxes() {
  const boxes = Array.from(document.querySelectorAll('.code-char-box'));
  boxes.forEach((box, idx) => {
    box.addEventListener('input', () => {
      const val = box.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (val.length > 1) {
        fillRoomCodeBoxes(val);
        return;
      }
      box.value = val;
      box.classList.toggle('filled', Boolean(val));
      if (val && idx < boxes.length - 1) {
        boxes[idx + 1].focus();
      }
    });

    box.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !box.value && idx > 0) {
        boxes[idx - 1].value = '';
        boxes[idx - 1].classList.remove('filled');
        boxes[idx - 1].focus();
      } else if (e.key === 'ArrowLeft' && idx > 0) {
        boxes[idx - 1].focus();
      } else if (e.key === 'ArrowRight' && idx < boxes.length - 1) {
        boxes[idx + 1].focus();
      } else if (e.key === 'Enter') {
        joinOnlineRoom(getRoomCodeFromBoxes());
      }
    });

    box.addEventListener('paste', (e) => {
      e.preventDefault();
      const text = e.clipboardData?.getData('text') || '';
      fillRoomCodeBoxes(text);
    });

    box.addEventListener('focus', () => {
      box.select();
    });
  });
}

async function initSessionFromServer() {
  if (!navigator.onLine) {
    updateOnlineIndicator();
    return;
  }
  try {
    const res = await fetch('/api/session', { credentials: 'same-origin' });
    if (!res.ok) return;
    const data = await res.json();
    if (!appState.playerName && data.name && data.name !== 'Spieler') {
      appState.playerName = data.name;
      localStorage.setItem(NAME_KEY, data.name);
    }

    const params = new URLSearchParams(window.location.search);
    const inviteCode = (params.get('room') || '').trim().toUpperCase();
    if (inviteCode && inviteCode.length >= 4) {
      window.history.replaceState({}, '', '/');
      if (data.activeRoomCode === inviteCode) {
        connectToRoom(inviteCode);
      } else {
        setView('online', { recordPrev: false });
        fillRoomCodeBoxes(inviteCode);
        await joinOnlineRoom(inviteCode);
      }
      return;
    }

    if (data.activeRoomCode) {
      appState.activeRoomFromSession = data.activeRoomCode;
      connectToRoom(data.activeRoomCode);
    }
    refreshHomeIdentityAndBanners();
  } catch {
    updateOnlineIndicator();
  }
}

function updateOnlineIndicator() {
  const pill = $('online-status-pill');
  if (!pill) return;
  if (navigator.onLine) {
    pill.textContent = 'Online';
    pill.classList.remove('offline');
  } else {
    pill.textContent = 'Offline';
    pill.classList.add('offline');
  }
}

async function createOnlineRoom() {
  if (!navigator.onLine) {
    showToast('Multiplayer erfordert eine Internetverbindung.');
    return;
  }
  try {
    const res = await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ name: getEffectiveName() }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      showToast(data.error || 'Raum konnte nicht erstellt werden.');
      return;
    }
    connectToRoom(data.roomCode);
  } catch {
    showToast('Server nicht erreichbar.');
  }
}

async function joinOnlineRoom(rawCode) {
  if (!navigator.onLine) {
    showToast('Multiplayer erfordert eine Internetverbindung.');
    return;
  }
  const code = String(rawCode || '').trim().toUpperCase();
  if (code.length < 4) {
    showToast('Bitte gib den 5-stelligen Raumcode ein.');
    return;
  }
  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ name: getEffectiveName() }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      showToast(data.error || 'Beitritt fehlgeschlagen.');
      return;
    }
    connectToRoom(data.roomCode);
  } catch {
    showToast('Server nicht erreichbar.');
  }
}

const MP_RECONNECT_DELAYS_MS = [800, 1500, 2500, 4000, 5000];
const MP_TERMINAL_CLOSE_CODES = new Set([4001, 4003, 4004]);
const MP_TERMINAL_ERROR_CODES = new Set(['NO_SESSION', 'ROOM_NOT_FOUND', 'NOT_IN_ROOM']);

function isMpConnected() {
  return (
    appState.mpConnState === 'connected' &&
    Boolean(appState.mpWs && appState.mpWs.readyState === WebSocket.OPEN)
  );
}

function setMpConnState(nextState, bannerText = null) {
  appState.mpConnState = nextState;
  const banner = $('lobby-conn-banner');
  const textEl = $('lobby-conn-banner-text');
  if (banner && textEl) {
    if (nextState === 'reconnecting') {
      textEl.textContent = bannerText || 'Verbindung unterbrochen — verbinde neu …';
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }
  if (appState.view === 'lobby' && appState.mpRoom) {
    renderLobby(appState.mpRoom);
  }
}

function abortRoomDueToExpiry(message) {
  appState.mpIntentionalLeave = true;
  appState.activeRoomFromSession = null;
  appState.mpRoomCode = null;
  appState.mpRoom = null;
  appState.mpReconnectAttempt = 0;
  appState.mpVerifyingSession = false;
  clearDeferredBannerTimer();
  disconnectRoomSocket(false);
  setMpConnState('idle');
  closeAllModals();
  const customWrap = $('mp-custom-end-wrap');
  if (customWrap) customWrap.dataset.forceOpen = '0';
  setView('online', { recordPrev: false });
  if (message) {
    showToast(message, 3600);
  }
}

async function checkRoomActiveOnServer(expectedCode) {
  if (!navigator.onLine) return { reachable: false, active: true };
  try {
    const res = await fetch('/api/session', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!res.ok) return { reachable: false, active: true };
    const data = await res.json();
    const activeCode = (data.activeRoomCode || '').trim().toUpperCase();
    return { reachable: true, active: activeCode === expectedCode };
  } catch {
    return { reachable: false, active: true };
  }
}

async function verifyAndRecoverMultiplayerRoom() {
  if (appState.mode !== 'multi' || !appState.mpRoomCode || appState.mpIntentionalLeave) return;
  if (appState.mpVerifyingSession) return;
  const targetCode = appState.mpRoomCode;
  appState.mpVerifyingSession = true;

  try {
    const status = await checkRoomActiveOnServer(targetCode);
    if (appState.mpIntentionalLeave || appState.mpRoomCode !== targetCode) return;

    if (status.reachable && !status.active) {
      abortRoomDueToExpiry('Dieser Raum existiert nicht mehr.');
      return;
    }

    // Room still exists (or network briefly unreachable): verify WebSocket health
    const ws = appState.mpWs;
    if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
      clearTimeout(appState.mpReconnectTimer);
      appState.mpReconnectTimer = null;
      setMpConnState('reconnecting', 'Verbindung wird wiederhergestellt …');
      openRoomWebSocket(targetCode);
    } else if (ws.readyState === WebSocket.OPEN) {
      // Probe half-open mobile sockets left stale after background suspend
      clearTimeout(appState.mpPongTimer);
      try {
        ws.send(JSON.stringify({ type: 'ping' }));
      } catch {
        try { ws.close(4000, 'Stale socket'); } catch {}
        return;
      }
      appState.mpPongTimer = setTimeout(() => {
        appState.mpPongTimer = null;
        if (appState.mpWs === ws && !appState.mpIntentionalLeave) {
          try { ws.close(4000, 'Ping timeout'); } catch {}
        }
      }, 2500);
    }
  } finally {
    appState.mpVerifyingSession = false;
  }
}

function connectToRoom(roomCode) {
  stopSingleplayerTimers();
  clearDeferredBannerTimer();
  disconnectRoomSocket(false);

  appState.mode = 'multi';
  appState.mpRoomCode = roomCode;
  appState.activeRoomFromSession = roomCode;
  appState.mpIntentionalLeave = false;
  appState.mpReconnectAttempt = 0;
  appState.mpVerifyingSession = false;
  appState.prevRenderedGame = null;
  appState.prevMyBoardSnap = null;
  appState.shownSummaryKey = null;
  appState.lastFinalRoundShownKey = null;
  setMpConnState('connecting');

  openRoomWebSocket(roomCode);
}

function openRoomWebSocket(roomCode) {
  if (appState.mpIntentionalLeave) return;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${proto}//${window.location.host}/ws?room=${encodeURIComponent(roomCode)}`;

  const ws = new WebSocket(wsUrl);
  appState.mpWs = ws;

  ws.addEventListener('open', () => {
    if (appState.mpWs !== ws) return;
    // Do NOT reset mpReconnectAttempt here — wait until a real room_state confirms
    // the session & room are valid (prevents 4001/4004 infinite reconnect loops!)
    startMultiplayerTick();
  });

  ws.addEventListener('message', (ev) => {
    if (appState.mpWs !== ws) return;
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }

    if (msg.type === 'pong') {
      clearTimeout(appState.mpPongTimer);
      appState.mpPongTimer = null;
      return;
    }

    if (msg.type === 'error') {
      if (MP_TERMINAL_ERROR_CODES.has(msg.code)) {
        const text =
          msg.code === 'NO_SESSION'
            ? 'Sitzung abgelaufen — dieser Raum existiert nicht mehr.'
            : msg.message || 'Dieser Raum existiert nicht mehr.';
        abortRoomDueToExpiry(text);
        return;
      }
      showToast(msg.message || 'Fehler im Raum.');
      return;
    }

    if (msg.type === 'room_state') {
      handleMultiplayerRoomState(msg);
    }
  });

  ws.addEventListener('close', (ev) => {
    if (appState.mpWs !== ws) return;
    appState.mpWs = null;
    clearTimeout(appState.mpPongTimer);
    appState.mpPongTimer = null;
    if (appState.mpIntentionalLeave) return;

    // Immediate terminal stop on expired session / missing room close codes
    if (MP_TERMINAL_CLOSE_CODES.has(ev.code)) {
      const msg =
        ev.code === 4001
          ? 'Sitzung abgelaufen — dieser Raum existiert nicht mehr.'
          : 'Dieser Raum existiert nicht mehr.';
      abortRoomDueToExpiry(msg);
      return;
    }

    const attempt = appState.mpReconnectAttempt;
    if (attempt >= MP_RECONNECT_DELAYS_MS.length) {
      abortRoomDueToExpiry('Verbindung zum Raum verloren. Bitte neu verbinden.');
      return;
    }

    const delay = MP_RECONNECT_DELAYS_MS[attempt];
    appState.mpReconnectAttempt = attempt + 1;
    setMpConnState(
      'reconnecting',
      `Verbindung unterbrochen — verbinde neu (${appState.mpReconnectAttempt}/${MP_RECONNECT_DELAYS_MS.length}) …`
    );

    clearTimeout(appState.mpReconnectTimer);
    appState.mpReconnectTimer = setTimeout(async () => {
      appState.mpReconnectTimer = null;
      if (appState.mpIntentionalLeave || !appState.mpRoomCode) return;

      // Before retrying (especially after mobile background), confirm the room still exists
      const targetCode = appState.mpRoomCode;
      const check = await checkRoomActiveOnServer(targetCode);
      if (appState.mpIntentionalLeave || appState.mpRoomCode !== targetCode) return;
      if (check.reachable && !check.active) {
        abortRoomDueToExpiry('Dieser Raum existiert nicht mehr.');
        return;
      }
      openRoomWebSocket(targetCode);
    }, delay);
  });
}

function disconnectRoomSocket(sendLeave = true) {
  clearTimeout(appState.mpReconnectTimer);
  appState.mpReconnectTimer = null;
  clearTimeout(appState.mpPongTimer);
  appState.mpPongTimer = null;
  if (appState.mpTickInterval) {
    clearInterval(appState.mpTickInterval);
    appState.mpTickInterval = null;
  }
  if (appState.mpWs) {
    const ws = appState.mpWs;
    appState.mpWs = null;
    if (sendLeave && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: 'leave_room' }));
      } catch {}
    }
    try {
      ws.close(1000, 'Client verlassen');
    } catch {}
  }
}

function sendMpMessage(payload) {
  if (isMpConnected()) {
    appState.mpWs.send(JSON.stringify(payload));
  } else {
    showToast('Keine Verbindung zum Server — bitte warten oder Raum verlassen.');
  }
}

function startMultiplayerTick() {
  if (appState.mpTickInterval) clearInterval(appState.mpTickInterval);
  appState.mpTickInterval = setInterval(() => {
    if (!appState.mpRoom) return;
    if (appState.view === 'lobby') {
      updateLobbyCountdowns(appState.mpRoom);
    } else if (appState.view === 'game' && appState.mpRoom.game) {
      updateMultiplayerCountdowns(appState.mpRoom);
    }
  }, 1000);
}

function updateLobbyCountdowns(room) {
  const slots = room?.lobby?.slots;
  if (!Array.isArray(slots)) return;
  for (const slot of slots) {
    if (slot.type === 'human' && !slot.connected && slot.rejoinDeadline) {
      const pill = document.querySelector(
        `#lobby-slots-list [data-rejoin-player-id="${CSS.escape(slot.playerId)}"]`
      );
      if (pill) {
        const secs = Math.max(0, Math.ceil((slot.rejoinDeadline - nowServer()) / 1000));
        pill.textContent = `Reconnect ${secs}s`;
      }
    }
  }
}

function nowServer() {
  return Date.now() + appState.mpServerOffsetMs;
}

function handleMultiplayerRoomState(roomMsg) {
  // Confirmed live room state -> connection is healthy, reset reconnect counter!
  appState.mpReconnectAttempt = 0;
  clearTimeout(appState.mpReconnectTimer);
  appState.mpReconnectTimer = null;
  const wasReconnecting = appState.mpConnState === 'reconnecting';
  appState.mpConnState = 'connected';
  const connBanner = $('lobby-conn-banner');
  if (connBanner) connBanner.classList.add('hidden');
  if (wasReconnecting) {
    showToast('Verbindung wiederhergestellt.', 1800);
  }

  if (typeof roomMsg.serverTime === 'number') {
    appState.mpServerOffsetMs = roomMsg.serverTime - Date.now();
  }
  const prevGame = appState.mpRoom?.game || null;
  appState.mpRoom = roomMsg;
  appState.mpRoomCode = roomMsg.roomCode;
  appState.activeRoomFromSession = roomMsg.roomCode;

  if (roomMsg.notice) {
    showToast(roomMsg.notice, 3000);
  }

  if (roomMsg.status === 'lobby') {
    closeModal('modal-summary');
    closeModal('modal-scoreboard');
    closeModal('modal-opponent');
    appState.prevRenderedGame = null;
    appState.prevMyBoardSnap = null;
    appState.shownSummaryKey = null;
    appState.lastFinalRoundShownKey = null;
    if (appState.view !== 'lobby' && appState.view !== 'rules' && appState.view !== 'stats') {
      setView('lobby', { recordPrev: false });
    }
    renderLobby(roomMsg);
    return;
  }

  if (roomMsg.status === 'playing' && roomMsg.game) {
    closeModal('modal-qr');
    if (appState.view !== 'game' && appState.view !== 'rules' && appState.view !== 'stats') {
      setView('game', { recordPrev: false });
    }
    if (prevGame && roomMsg.game.lastEvent && roomMsg.game.turnCounter !== prevGame.turnCounter) {
      const ev = roomMsg.game.lastEvent;
      if (ev.type === 'swapped_card') sound.playSwap();
      else if (ev.type === 'flipped_card' || ev.type === 'setup_flipped') sound.playFlip();
      else if (ev.type === 'drew_deck' || ev.type === 'drew_discard') sound.playTap();
    }
    if (prevGame && roomMsg.game.phase !== prevGame.phase) {
      playEndSound(roomMsg.game, roomMsg.myPlayerId);
    }
    if (prevGame?.phase === PHASES.GAME_OVER && roomMsg.game.phase !== PHASES.GAME_OVER) {
      // Rematch: a new game, never animate or compare against the finished one
      appState.prevRenderedGame = null;
      appState.prevMyBoardSnap = null;
      appState.lastFinalRoundShownKey = null;
      closeModal('modal-opponent');
      closeModal('modal-scoreboard');
    }
    appState.currentViewState = roomMsg.game;
    renderGameTable(roomMsg.game, roomMsg);
  }
}

// ============================================================================
// LOBBY RENDERING (Clean room code, explicit + Bot rows, presets & advanced)
// ============================================================================

function getLobbyInviteUrl() {
  const code = appState.mpRoomCode || '';
  return `${window.location.origin}/?room=${encodeURIComponent(code)}`;
}

function setBotTierPanelOpen(row, open) {
  row.querySelector('.bot-tier-panel').classList.toggle('hidden', !open);
  row.querySelector('.bot-tier-toggle').setAttribute('aria-expanded', String(open));
}

function closeBotTierPanels() {
  document
    .querySelectorAll('.bot-tier-panel')
    .forEach((panel) => setBotTierPanelOpen(panel.parentElement, false));
}

// Toggle button + expandable tier chips; the caller appends both to `row`
function createBotTierControl(row, onPick) {
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'chip-btn bot-tier-toggle';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    closeBotTierPanels();
    setBotTierPanelOpen(row, open);
  });

  const panel = document.createElement('div');
  panel.className = 'chip-row bot-tier-panel hidden';
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', 'Bot-Stärke wählen');
  for (const t of UNIFIED_BOT_TIERS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip-btn';
    btn.dataset.botTier = t.tag;
    btn.textContent = `${t.emoji} ${t.label}`;
    btn.addEventListener('click', () => {
      setBotTierPanelOpen(row, false);
      toggle.focus();
      onPick(t.tag);
    });
    panel.appendChild(btn);
  }
  return { toggle, panel };
}

function updateBotTierControl(row, name, difficulty, canEdit = true) {
  const tier = mapDifficultyToUnifiedTier(difficulty);
  // The singleplayer Elo slider allows values between the tiers: show the number, highlight no tier
  const elo = difficultyToElo(normalizeDifficultyTag(difficulty));
  const isExact = tier.tag === 'expert' || elo === tier.elo;
  const label = isExact ? `${tier.emoji} ${tier.label}` : formatBotShortLabel(difficulty);
  const toggle = row.querySelector('.bot-tier-toggle');
  toggle.textContent = label;
  toggle.setAttribute('aria-label', `Stärke für ${name}: ${label}`);
  toggle.disabled = !canEdit;
  row.querySelectorAll('[data-bot-tier]').forEach((btn) => {
    const active = isExact && btn.dataset.botTier === tier.tag;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
    btn.disabled = !canEdit;
  });
}

function createLobbyBotRow(slot, isHost) {
  const row = document.createElement('div');
  row.className = 'lobby-slot-row';
  row.dataset.slotKey = `bot:${slot.botSlotIndex}:${isHost ? 'h' : 'g'}`;
  row.dataset.botSlotIndex = String(slot.botSlotIndex);

  const left = document.createElement('div');
  left.className = 'lobby-slot-left';
  left.innerHTML = `
    <span class="slot-avatar bot-avatar">🤖</span>
    <span class="lobby-slot-name"></span>
  `;
  left.querySelector('.lobby-slot-name').textContent = slot.name;

  const right = document.createElement('div');
  right.className = 'lobby-slot-right';

  const tier = mapDifficultyToUnifiedTier(slot.difficulty);
  if (isHost) {
    const { toggle, panel } = createBotTierControl(row, (tag) => {
      const curRoom = appState.mpRoom;
      if (!curRoom) return;
      const diffs = [...(curRoom.settings.botSlotDifficulties || [])];
      diffs[Number(row.dataset.botSlotIndex)] = tag;
      sendMpMessage({
        type: 'update_settings',
        settings: { botCount: curRoom.lobby.botCount, botSlotDifficulties: diffs },
      });
    });

    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.className = 'bot-remove-btn';
    rmBtn.textContent = '✕';
    rmBtn.addEventListener('click', () => {
      const curRoom = appState.mpRoom;
      if (!curRoom) return;
      closeBotTierPanels(); // slot indices shift, an open panel would jump to another bot
      const idx = Number(row.dataset.botSlotIndex);
      const diffs = [...(curRoom.settings.botSlotDifficulties || [])];
      diffs.splice(idx, 1);
      sendMpMessage({
        type: 'update_settings',
        settings: { botCount: Math.max(0, curRoom.lobby.botCount - 1), botSlotDifficulties: diffs },
      });
    });

    right.append(toggle, rmBtn);
    row.append(left, right, panel);
  } else {
    const pill = document.createElement('span');
    pill.className = 'role-pill';
    pill.textContent = `${tier.emoji} ${tier.label}`;
    right.appendChild(pill);
    row.append(left, right);
  }

  return row;
}

function updateLobbyHumanRow(row, slot, room) {
  const initial = (slot.name || 'S').trim().charAt(0).toUpperCase();
  const isMe = slot.playerId === room.myPlayerId;
  let pillHtml = '<span class="role-pill">Bereit</span>';
  if (slot.isHost) {
    pillHtml = '<span class="role-pill host">Host</span>';
  } else if (!slot.connected && slot.rejoinDeadline) {
    const secs = Math.max(0, Math.ceil((slot.rejoinDeadline - nowServer()) / 1000));
    pillHtml = `<span class="role-pill rejoin" data-rejoin-player-id="${escapeHtml(slot.playerId)}">Reconnect ${secs}s</span>`;
  }
  row.innerHTML = `
    <div class="lobby-slot-left">
      <span class="slot-avatar">${escapeHtml(initial)}</span>
      <span class="lobby-slot-name">${formatPlayerNameWithSelf(slot.name, isMe)}</span>
    </div>
    <div class="lobby-slot-right">${pillHtml}</div>
  `;
}

function renderLobby(room) {
  const isHost = room.isHost;
  const connected = isMpConnected();
  const canEdit = isHost && connected;
  const s = room.settings;
  const lobby = room.lobby;

  $('lobby-room-code').textContent = room.roomCode;
  $('lobby-slot-summary').textContent = `${lobby.totalPlayers} / ${lobby.maxPlayers || 8}`;
  $('lobby-host-badge').textContent = isHost ? 'Host' : 'Nur Host';

  const addBotBtn = $('btn-lobby-add-bot');
  addBotBtn.classList.toggle('hidden', !isHost);
  addBotBtn.disabled = !canEdit || !lobby.canAddBot;

  // In-place keyed DOM reconciliation so an open bot tier panel
  // is NEVER detached or closed by background lobby updates!
  const list = $('lobby-slots-list');
  const existingByKey = new Map();
  for (const child of Array.from(list.children)) {
    if (child.dataset.slotKey) existingByKey.set(child.dataset.slotKey, child);
  }

  const desiredKeys = new Set();
  const orderedRows = [];

  for (const slot of lobby.slots) {
    const key =
      slot.type === 'human'
        ? `human:${slot.playerId}`
        : `bot:${slot.botSlotIndex}:${isHost ? 'h' : 'g'}`;
    desiredKeys.add(key);

    let row = existingByKey.get(key);
    if (slot.type === 'human') {
      if (!row) {
        row = document.createElement('div');
        row.className = 'lobby-slot-row';
        row.dataset.slotKey = key;
      }
      updateLobbyHumanRow(row, slot, room);
    } else {
      if (!row) {
        row = createLobbyBotRow(slot, isHost);
      } else {
        row.dataset.botSlotIndex = String(slot.botSlotIndex);
        const nameEl = row.querySelector('.lobby-slot-name');
        if (nameEl && nameEl.textContent !== slot.name) {
          nameEl.textContent = slot.name;
        }
        if (!isHost) {
          const tier = mapDifficultyToUnifiedTier(slot.difficulty);
          const pill = row.querySelector('.role-pill');
          if (pill) pill.textContent = `${tier.emoji} ${tier.label}`;
        }
      }
      if (isHost) {
        updateBotTierControl(row, slot.name, slot.difficulty, canEdit);
        const rmBtn = row.querySelector('.bot-remove-btn');
        rmBtn.setAttribute('aria-label', `${slot.name} entfernen`);
        rmBtn.disabled = !canEdit;
      }
    }
    orderedRows.push(row);
  }

  // Remove obsolete rows first
  for (const [key, node] of existingByKey.entries()) {
    if (!desiredKeys.has(key)) node.remove();
  }

  // Sync order using minimal insertBefore calls (never moves an already-positioned focused row!)
  for (let i = 0; i < orderedRows.length; i++) {
    const desired = orderedRows[i];
    const currentAtPos = list.children[i];
    if (currentAtPos !== desired) {
      list.insertBefore(desired, currentAtPos || null);
    }
  }

  // Rule Presets (Quick 50 / Classic 100 / Custom)
  const isQuick = s.endMode === 'points' && s.targetPoints === 50;
  const isClassic = s.endMode === 'points' && s.targetPoints === 100;
  const isCustom = !isQuick && !isClassic;

  const mpQuick = $('mp-preset-quick');
  const mpClassic = $('mp-preset-classic');
  const mpCustom = $('mp-preset-custom');
  mpQuick.classList.toggle('active', isQuick);
  mpClassic.classList.toggle('active', isClassic);
  mpCustom.classList.toggle('active', isCustom || $('mp-custom-end-wrap').dataset.forceOpen === '1');
  mpQuick.disabled = !canEdit;
  mpClassic.disabled = !canEdit;
  mpCustom.disabled = !canEdit;

  const showCustom = isCustom || $('mp-custom-end-wrap').dataset.forceOpen === '1';
  $('mp-custom-end-wrap').classList.toggle('hidden', !showCustom);

  $('mp-end-points').classList.toggle('active', s.endMode === 'points');
  $('mp-end-rounds').classList.toggle('active', s.endMode === 'rounds');
  $('mp-end-points').disabled = !canEdit;
  $('mp-end-rounds').disabled = !canEdit;

  $('mp-points-control').classList.toggle('hidden', s.endMode !== 'points');
  $('mp-rounds-control').classList.toggle('hidden', s.endMode !== 'rounds');
  $('mp-points-val').textContent = `${s.targetPoints} Pkt.`;
  $('mp-points-dec').disabled = !canEdit || s.targetPoints <= 50;
  $('mp-points-inc').disabled = !canEdit || s.targetPoints >= 200;

  $('mp-rounds-val').textContent = s.targetRounds === 1 ? '1 Runde' : `${s.targetRounds} Runden`;
  $('mp-rounds-dec').disabled = !canEdit || s.targetRounds <= 1;
  $('mp-rounds-inc').disabled = !canEdit || s.targetRounds >= 15;

  // Advanced Room Rules (Turn Timer + Unified Disconnect Replacement Bot)
  const timerOn = s.turnTimerSeconds > 0;
  const timerLabel = timerOn ? `${s.turnTimerSeconds} s` : 'Aus';
  $('mp-timer-toggle').setAttribute('aria-checked', String(timerOn));
  $('mp-timer-toggle').disabled = !canEdit;
  $('mp-timer-control').classList.toggle('hidden', !timerOn);
  $('mp-timer-val').textContent = timerLabel;
  $('mp-timer-dec').disabled = !canEdit || s.turnTimerSeconds <= 10;
  $('mp-timer-inc').disabled = !canEdit || s.turnTimerSeconds >= 90;

  const repTier = mapDifficultyToUnifiedTier(s.replacementBotDifficulty);
  document.querySelectorAll('#mp-replacement-picker [data-rep]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.rep === repTier.tag);
    btn.disabled = !canEdit;
  });
  $('lobby-adv-summary').textContent = `Timer ${timerLabel} · ${repTier.label}-Bot`;

  // Start button & status hint
  const startBtn = $('btn-mp-start');
  const hint = $('lobby-start-hint');
  if (!connected) {
    startBtn.disabled = true;
    startBtn.textContent = 'Verbindung wird geprüft …';
    hint.textContent = 'Warte auf Serververbindung — oder tippe oben links auf „Verlassen“.';
  } else if (isHost) {
    startBtn.disabled = !lobby.canStart;
    startBtn.textContent = lobby.canStart ? 'Spiel starten' : 'Warte auf Mitspieler ...';
    hint.textContent = lobby.canStart
      ? `${lobby.humanCount} Spieler + ${lobby.botCount} Bots — bereit zum Start.`
      : 'Mindestens 1 weiterer Mitspieler muss beigetreten sein.';
  } else {
    startBtn.disabled = true;
    startBtn.textContent = 'Host startet das Spiel ...';
    hint.textContent = `${lobby.humanCount} Spieler im Raum — warte auf den Host.`;
  }
}

// ============================================================================
// GAME TABLE RENDERING (Overlap-free, crisp animations, synchronized banner!)
// ============================================================================

const tableAnimResolver = {
  getDeckEl: () => document.querySelector('#pile-deck .pile-card'),
  getDiscardEl: () =>
    document.querySelector('#discard-card-mount .skyjo-card') ||
    document.querySelector('#discard-card-mount .pile-empty-slot'),
  getSpotlightCardEl: () => $('drawn-card-mount'),
  getCellEl: (playerId, cellIndex) => {
    const myId = appState.mode === 'multi' ? appState.mpRoom?.myPlayerId : 'me';
    if (playerId === myId) {
      return document.querySelector(`#my-board-grid .card-slot[data-cell="${cellIndex}"]`);
    }
    return document.querySelector(
      `.opp-card[data-opp-id="${CSS.escape(playerId)}"] .mini-cell[data-cell="${cellIndex}"]`
    );
  },
};

function renderGameTable(game, mpRoom) {
  const myId = appState.mode === 'multi' ? mpRoom?.myPlayerId : 'me';
  const me = game.players.find((p) => p.id === myId) || game.players[0];
  const isMyTurn =
    game.phase !== PHASES.SETUP_FLIP &&
    game.phase !== PHASES.ROUND_OVER &&
    game.phase !== PHASES.GAME_OVER &&
    game.activePlayerId === me.id;

  const prevGame = appState.prevRenderedGame;
  const prevRects = prevGame ? captureTableSnapshotRects(tableAnimResolver) : null;

  // Detect opponent -> my turn handoff so the banner waits until the opponent's flying card lands!
  const handedToMe = Boolean(
    prevGame &&
    prevGame.roundNumber === game.roundNumber &&
    prevGame.phase !== PHASES.SETUP_FLIP &&
    prevGame.activePlayerId !== me.id &&
    isMyTurn &&
    game.phase === PHASES.CHOOSE_DRAW
  );

  // Top round pill
  const goalText =
    game.settings.endMode === 'points'
      ? `Ziel ${game.settings.targetPoints}`
      : `von ${game.settings.targetRounds}`;
  $('game-round-pill').textContent = `Runde ${game.roundNumber} · ${goalText}`;

  // Opponents strip
  renderOpponents(game, me.id, mpRoom);

  // Render piles & my board immediately so animation target rects exist in the DOM
  renderPilesStage(game, handedToMe ? false : isMyTurn);
  renderMyBoard(me, game, isMyTurn);

  // Trigger 60fps card animations & measure exact animation flight duration
  let animDurationMs = 0;
  if (prevGame) {
    animDurationMs = animateGameTransition(prevGame, game, prevRects, tableAnimResolver) || 0;
  }

  // Synchronized banner update: if an opponent's card is still mid-flight into the discard pile,
  // hold the previous calm status until it lands before flashing 'Du bist dran'!
  clearDeferredBannerTimer();
  if (handedToMe && animDurationMs > 0) {
    const holdMs = Math.min(370, Math.max(220, animDurationMs - 20));
    renderTurnBanner(prevGame, me, false, mpRoom, { finishingOpponentName: getPlayerNameById(prevGame, prevGame.activePlayerId) });
    appState.deferredBannerTimer = setTimeout(() => {
      appState.deferredBannerTimer = null;
      if (appState.currentViewState === game && appState.view === 'game') {
        renderTurnBanner(game, me, isMyTurn, mpRoom);
        renderPilesStage(game, isMyTurn);
      }
    }, holdMs);
  } else {
    renderTurnBanner(game, me, isMyTurn, mpRoom);
  }

  // Dramatic center flash banner when anyone triggers the final round
  if (game.roundEnderId !== null && game.phase !== PHASES.ROUND_OVER && game.phase !== PHASES.GAME_OVER) {
    const finalKey = `${game.roundNumber}:${game.roundEnderId}`;
    if (appState.lastFinalRoundShownKey !== finalKey) {
      appState.lastFinalRoundShownKey = finalKey;
      const ender = game.players.find((p) => p.id === game.roundEnderId);
      if (ender) {
        showFinalRoundBanner({
          enderName: ender.name,
          enderScore: ender.visibleScore,
          isMe: ender.id === me.id,
        });
      }
    }
  }

  appState.prevRenderedGame = game;

  // My bar stats
  $('my-name-label').innerHTML = formatPlayerNameWithSelf(me.name, true);
  $('my-visible-score').textContent = String(me.visibleScore);
  $('my-total-score').textContent = String(me.totalScore);

  const badge = $('my-status-badge');
  const myMeta = mpRoom?.playerMeta?.[me.id];
  badge.classList.remove('ender-badge');
  if (myMeta && myMeta.botTakeover) {
    badge.textContent = 'Bot aktiv';
    badge.classList.remove('hidden');
  } else if (game.roundEnderId === me.id) {
    badge.textContent = '🏁 BEENDET';
    badge.classList.add('ender-badge');
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }

  // Update zoomed opponent modal if open
  if (!$('modal-opponent').classList.contains('hidden') && appState.zoomedOpponentId) {
    const zoomed = game.players.find((p) => p.id === appState.zoomedOpponentId);
    if (zoomed) renderOpponentZoomModal(zoomed, mpRoom);
  }

  // Round over / Game over summary modal
  const isRoundDone = game.phase === PHASES.ROUND_OVER || game.phase === PHASES.GAME_OVER;
  $('btn-show-summary').classList.toggle('hidden', !isRoundDone);
  if (isRoundDone) {
    const key = `${game.phase}:${game.roundNumber}`;
    if (appState.shownSummaryKey !== key) {
      appState.shownSummaryKey = key;
      renderSummaryModal(game, mpRoom, me.id);
      openModal('modal-summary');
    } else if (appState.mode === 'multi' && !$('modal-summary').classList.contains('hidden')) {
      renderSummaryModal(game, mpRoom, me.id);
    }
  } else {
    closeModal('modal-summary');
    appState.shownSummaryKey = null;
  }
}

function getPlayerNameById(game, id) {
  return game?.players?.find((p) => p.id === id)?.name || 'Mitspieler';
}

function renderOpponents(game, myId, mpRoom) {
  const strip = $('opponents-strip');
  const myIdx = game.players.findIndex((p) => p.id === myId);
  const opponents = [];
  for (let offset = 1; offset < game.players.length; offset++) {
    opponents.push(game.players[(myIdx + offset) % game.players.length]);
  }

  strip.innerHTML = '';

  for (const opp of opponents) {
    const isActive =
      game.phase !== PHASES.SETUP_FLIP &&
      game.phase !== PHASES.ROUND_OVER &&
      game.phase !== PHASES.GAME_OVER &&
      game.activePlayerId === opp.id;
    const isEnder = game.roundEnderId === opp.id;

    const meta = mpRoom?.playerMeta?.[opp.id];
    const isRejoining = meta && !meta.connected && meta.rejoinDeadline;
    const isBotTakeover = meta && meta.botTakeover;

    const card = document.createElement('div');
    card.className = `opp-card${isActive ? ' active-turn' : ''}${isEnder ? ' round-ender' : ''}${isRejoining ? ' disconnected' : ''}`;
    card.dataset.oppId = opp.id;
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');

    // The status row always keeps its height so the table never jumps mid-round
    let statusHtml = '<div class="opp-status-line"></div>';
    if (isRejoining) {
      const secs = Math.max(0, Math.ceil((meta.rejoinDeadline - nowServer()) / 1000));
      statusHtml = `<div class="opp-status-line">Reconnect: ${secs}s</div>`;
    } else if (isBotTakeover) {
      statusHtml = `<div class="opp-status-line">Bot-Übernahme</div>`;
    } else if (game.phase === PHASES.SETUP_FLIP && opp.setupFlipsDone < 2) {
      statusHtml = `<div class="opp-status-line">Deckt auf (${opp.setupFlipsDone}/2)</div>`;
    } else if (isEnder) {
      statusHtml = `<div class="opp-status-line"><span class="opp-ender-badge">🏁 BEENDET</span></div>`;
    }

    const hiddenCount = countHiddenCards(opp.board);
    const roundDone = game.phase === PHASES.ROUND_OVER || game.phase === PHASES.GAME_OVER;
    const leftText = roundDone ? '' : hiddenCount ? `noch ${hiddenCount}` : 'fertig';
    card.setAttribute('aria-label', `${opp.name}: ${opp.visibleScore} Punkte offen, ${hiddenCount} verdeckt`);

    // Remember the last changed card, so the mark survives re-renders within a turn
    const prevOpp = appState.prevRenderedGame?.players.find((p) => p.id === opp.id);
    if (prevOpp && appState.prevRenderedGame !== game) {
      const changed = opp.board.findIndex(
        (c, i) => c.revealed && !c.removed && (!prevOpp.board[i].revealed || prevOpp.board[i].value !== c.value)
      );
      if (changed >= 0) appState.oppLastCell[opp.id] = changed;
    }
    const lastCell = roundDone || game.phase === PHASES.SETUP_FLIP ? -1 : appState.oppLastCell[opp.id];

    // Mini opponent cells: ONLY the big center digit (no corner digits) + consistent 6/9 underline
    const cellsHtml = opp.board
      .map((cell, idx) => {
        if (cell.removed) return `<div class="mini-cell removed-card" data-cell="${idx}"></div>`;
        if (!cell.revealed) return `<div class="mini-cell hidden-card" data-cell="${idx}"></div>`;
        const ul = cell.value === 6 || cell.value === 9 ? ' underlined' : '';
        const last = idx === lastCell ? ' last-move' : '';
        return `<div class="mini-cell ${getCardColorClass(cell.value)}${ul}${last}" data-cell="${idx}">${cell.value}</div>`;
      })
      .join('');

    card.innerHTML = `
      <div class="opp-top">
        <span class="opp-name">${escapeHtml(opp.name)}</span>
        <span class="opp-score-mini">${opp.visibleScore} · Σ${opp.totalScore}</span>
      </div>
      ${statusHtml}
      <div class="mini-board">${cellsHtml}</div>
      <div class="opp-left${hiddenCount <= 2 && !roundDone ? ' few' : ''}" style="--left:${hiddenCount / 12}"><span>${leftText}</span></div>
    `;

    card.addEventListener('click', () => {
      sound.playTap();
      appState.zoomedOpponentId = opp.id;
      renderOpponentZoomModal(opp, mpRoom);
      openModal('modal-opponent');
    });

    strip.appendChild(card);
  }
}

// Single concise, non-redundant status line (zero ellipses truncation!)
function renderTurnBanner(game, me, isMyTurn, mpRoom, { finishingOpponentName = null } = {}) {
  const banner = $('turn-banner');
  const textEl = $('turn-banner-text');
  const timerPill = $('turn-timer-pill');

  banner.classList.remove('your-turn', 'final-turn');

  const isFinalRound =
    game.roundEnderId !== null &&
    game.phase !== PHASES.ROUND_OVER &&
    game.phase !== PHASES.GAME_OVER;
  const prefix = isFinalRound ? '🏁 LETZTER ZUG · ' : '';

  let text = '';
  if (finishingOpponentName) {
    if (isFinalRound) banner.classList.add('final-turn');
    text = `${prefix}${finishingOpponentName} beendet den Zug`;
  } else if (game.phase === PHASES.SETUP_FLIP) {
    if (me.setupFlipsDone < 2) {
      text = `2 Startkarten aufdecken (${me.setupFlipsDone}/2)`;
      banner.classList.add('your-turn');
    } else {
      text = 'Mitspieler decken auf';
    }
  } else if (game.phase === PHASES.ROUND_OVER) {
    text = `Runde ${game.roundNumber} beendet`;
  } else if (game.phase === PHASES.GAME_OVER) {
    text = 'Partie beendet';
  } else if (isMyTurn) {
    banner.classList.add(isFinalRound ? 'final-turn' : 'your-turn');
    if (game.phase === PHASES.CHOOSE_DRAW) {
      text = `${prefix}Du bist dran: Stapel oder Ablage`;
    } else if (game.phase === PHASES.PLACE_DISCARD) {
      text = `${prefix}Karte zum Tauschen antippen`;
    } else if (game.phase === PHASES.DECIDE_DRAWN) {
      text = `${prefix}Tauschen oder abwerfen`;
    } else if (game.phase === PHASES.MUST_FLIP) {
      text = `${prefix}Verdeckte Karte aufdecken`;
    }
  } else {
    if (isFinalRound) banner.classList.add('final-turn');
    const active = game.players[game.activePlayerIndex];
    const activeName = active ? active.name : 'Mitspieler';
    if (game.phase === PHASES.DECIDE_DRAWN && typeof game.drawnCard === 'number') {
      text = `${prefix}${activeName} zieht ${game.drawnCard}`;
    } else if (game.phase === PHASES.PLACE_DISCARD && typeof game.drawnCard === 'number') {
      text = `${prefix}${activeName} nimmt ${game.drawnCard}`;
    } else if (game.phase === PHASES.MUST_FLIP) {
      text = `${prefix}${activeName} deckt auf`;
    } else {
      text = `${prefix}${activeName} ist am Zug`;
    }
  }

  textEl.textContent = text;

  if (mpRoom && mpRoom.turnDeadline && game.phase !== PHASES.ROUND_OVER && game.phase !== PHASES.GAME_OVER) {
    const secs = Math.max(0, Math.ceil((mpRoom.turnDeadline - nowServer()) / 1000));
    timerPill.textContent = `${secs}s`;
    timerPill.classList.remove('hidden');
  } else {
    timerPill.classList.add('hidden');
  }
}

function renderPilesStage(game, isMyTurn) {
  const stage = $('piles-stage');
  const deckBtn = $('pile-deck');
  const discardBtn = $('pile-discard');
  const spotlight = $('drawn-spotlight');
  const discardDrawnBtn = $('btn-discard-drawn');

  $('deck-count').textContent = String(game.deckCount);

  const canChooseDraw = isMyTurn && game.phase === PHASES.CHOOSE_DRAW;
  deckBtn.disabled = !canChooseDraw;
  deckBtn.classList.toggle('selectable', canChooseDraw);

  const canTakeDiscard = canChooseDraw && typeof game.discardTop === 'number';
  discardBtn.disabled = !canTakeDiscard;
  discardBtn.classList.toggle('selectable', canTakeDiscard);

  const discardMount = $('discard-card-mount');
  if (typeof game.discardTop === 'number') {
    discardMount.innerHTML = renderCardMarkup(game.discardTop);
  } else {
    // Full-size calm empty discard silhouette (fixes tiny 'Leer' box in spiel_01!)
    discardMount.innerHTML = `<div class="pile-empty-slot" aria-label="Ablage leer"></div>`;
  }

  const showDrawn =
    (game.phase === PHASES.DECIDE_DRAWN || game.phase === PHASES.PLACE_DISCARD) &&
    typeof game.drawnCard === 'number';

  stage.classList.toggle('has-drawn', showDrawn);

  if (showDrawn) {
    spotlight.classList.remove('hidden');
    spotlight.classList.toggle('opp-thinking', !isMyTurn);
    $('drawn-card-mount').innerHTML = renderCardMarkup(game.drawnCard);

    const canDiscardDrawn = isMyTurn && game.phase === PHASES.DECIDE_DRAWN;
    discardDrawnBtn.classList.toggle('hidden', !canDiscardDrawn);
  } else {
    spotlight.classList.add('hidden');
    spotlight.classList.remove('opp-thinking');
    discardDrawnBtn.classList.add('hidden');
  }
}

function renderMyBoard(me, game, isMyTurn) {
  const grid = $('my-board-grid');
  const nextSnap = me.board.map((c) => `${c.removed ? 'R' : c.revealed ? c.value : 'H'}`);

  const isMustFlipOnly =
    (game.phase === PHASES.SETUP_FLIP && me.setupFlipsDone < 2) ||
    (isMyTurn && game.phase === PHASES.MUST_FLIP);

  grid.innerHTML = '';

  me.board.forEach((cell, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'card-slot';
    btn.dataset.cell = String(idx);

    const canFlipSetup = game.phase === PHASES.SETUP_FLIP && me.setupFlipsDone < 2 && !cell.revealed && !cell.removed;
    const canSwap = isMyTurn && (game.phase === PHASES.PLACE_DISCARD || game.phase === PHASES.DECIDE_DRAWN) && !cell.removed;
    const canMustFlip = isMyTurn && game.phase === PHASES.MUST_FLIP && !cell.revealed && !cell.removed;
    const interactive = canFlipSetup || canSwap || canMustFlip;

    btn.disabled = !interactive;
    if (canFlipSetup || canMustFlip) {
      btn.classList.add('flip-target');
    } else if (canSwap) {
      btn.classList.add('selectable');
    } else if (isMustFlipOnly && cell.revealed && !cell.removed) {
      // Gently recede already-open cards when player must pick a face-down card to flip
      btn.classList.add('dimmed-card');
    }

    if (appState.prevMyBoardSnap && appState.prevMyBoardSnap[idx] !== nextSnap[idx]) {
      btn.classList.add('just-changed');
    }

    if (cell.removed) {
      btn.innerHTML = `<div class="card-removed"></div>`;
    } else if (!cell.revealed) {
      btn.innerHTML = renderBackCardMarkup();
    } else {
      btn.innerHTML = renderCardMarkup(cell.value);
    }

    if (interactive) {
      btn.addEventListener('click', () => {
        if (canFlipSetup) {
          dispatchPlayerAction({ type: 'setup_flip', cellIndex: idx });
        } else if (canMustFlip) {
          dispatchPlayerAction({ type: 'flip_card', cellIndex: idx });
        } else if (canSwap) {
          dispatchPlayerAction({ type: 'swap_card', cellIndex: idx });
        }
      });
    }

    grid.appendChild(btn);
  });

  appState.prevMyBoardSnap = nextSnap;
}

function updateMultiplayerCountdowns(mpRoom) {
  const game = mpRoom.game;
  if (!game) return;
  const timerPill = $('turn-timer-pill');
  if (mpRoom.turnDeadline && game.phase !== PHASES.ROUND_OVER && game.phase !== PHASES.GAME_OVER) {
    const secs = Math.max(0, Math.ceil((mpRoom.turnDeadline - nowServer()) / 1000));
    timerPill.textContent = `${secs}s`;
    timerPill.classList.remove('hidden');
  } else {
    timerPill.classList.add('hidden');
  }
  const hasRejoiningOpp = Object.values(mpRoom.playerMeta || {}).some(
    (m) => m && !m.connected && m.rejoinDeadline
  );
  if (hasRejoiningOpp) {
    renderOpponents(game, mpRoom.myPlayerId, mpRoom);
  }
}

function dispatchPlayerAction(action) {
  if (appState.mode === 'single') {
    handleSingleplayerAction(action);
  } else if (appState.mode === 'multi') {
    sendMpMessage({ type: 'game_action', action });
  }
}

function playEndSound(game, myId) {
  if (game.phase === PHASES.GAME_OVER) {
    if (game.winners.includes(myId)) sound.playWin();
    else sound.playLose(true);
  } else if (game.phase === PHASES.ROUND_OVER) {
    const best = Math.min(...game.players.map((p) => p.lastRoundScore));
    const me = game.players.find((p) => p.id === myId);
    if (me?.lastRoundScore === best) sound.playRoundOver();
    else sound.playLose();
  }
}

function processActionFeedback(events, isHuman) {
  if (!Array.isArray(events)) return;
  for (const ev of events) {
    if (ev.type === 'drew_deck' || ev.type === 'drew_discard' || ev.type === 'discarded_drawn') {
      sound.playTap();
    } else if (ev.type === 'setup_flipped' || ev.type === 'flipped_card') {
      sound.playFlip();
    } else if (ev.type === 'swapped_card') {
      // A hidden card counts as an average one
      const before = ev.wasRevealed ? ev.oldValue : DECK_EXPECTED_VALUE;
      if (isHuman && ev.newValue < before) {
        sound.playGoodSwap(appState.goodSwapStreak++);
      } else {
        if (isHuman) appState.goodSwapStreak = 0;
        sound.playSwap();
      }
    } else if (ev.type === 'column_cleared') {
      sound.playTriple();
      if (isHuman && appState.mode === 'single') recordSingleplayerTriple();
      showToast('Drilling abgeräumt! −Spalte', 1800);
    } else if (ev.type === 'round_over' || ev.type === 'game_over') {
      playEndSound(appState.spRawState, 'me');
    }
  }
}

// ============================================================================
// MODALS & FULL-SCREEN VIEWS (Stats, Rules, Leave, QR, Summary, Scoreboard)
// ============================================================================

function renderOpponentZoomModal(opp, mpRoom) {
  $('modal-opp-title').textContent = opp.name;
  const meta = mpRoom?.playerMeta?.[opp.id];
  const botInfo = opp.isBot ? ` · ${formatBotShortLabel(opp.botDifficulty)}` : '';
  const extra = meta?.botTakeover ? ' · Bot-Übernahme' : '';
  $('modal-opp-subtitle').textContent = `Offen: ${opp.visibleScore} · Gesamt: ${opp.totalScore}${botInfo}${extra}`;

  const hidden = countHiddenCards(opp.board);
  $('modal-opp-estimate').textContent = hidden
    ? `Noch ${hidden} verdeckt, am Ende etwa ${Math.round(opp.visibleScore + hidden * DECK_EXPECTED_VALUE)} Punkte`
    : 'Alle Karten offen';

  const grid = $('modal-opp-grid');
  grid.innerHTML = '';
  opp.board.forEach((cell) => {
    const slot = document.createElement('div');
    slot.className = 'card-slot';
    if (cell.removed) slot.innerHTML = `<div class="card-removed"></div>`;
    else if (!cell.revealed) slot.innerHTML = renderBackCardMarkup();
    else slot.innerHTML = renderCardMarkup(cell.value);
    grid.appendChild(slot);
  });
}

function buildScoreTableHtml(game, myId, showLastRound = true) {
  const sorted = [...game.players].sort((a, b) => a.totalScore - b.totalScore);
  const winners = new Set(game.winners || []);

  const rows = sorted
    .map((p, idx) => {
      const isMe = p.id === myId;
      const isWinner = game.phase === PHASES.GAME_OVER && winners.has(p.id);
      const roundCell = showLastRound
        ? `<td class="num">${p.lastRoundScore ?? '—'}${p.lastRoundDoubled ? '<span class="doubled-badge">×2</span>' : ''}</td>`
        : '';
      return `
        <tr class="${isWinner ? 'winner-row' : ''}">
          <td>${idx + 1}. ${formatPlayerNameWithSelf(p.name, isMe)}</td>
          ${roundCell}
          <td class="num"><strong data-total="${p.totalScore}" data-round="${p.lastRoundScore ?? 0}">${p.totalScore}</strong></td>
        </tr>
      `;
    })
    .join('');

  return `
    <table class="score-table">
      <thead>
        <tr>
          <th>Spieler</th>
          ${showLastRound ? '<th class="num">Runde</th>' : ''}
          <th class="num">Gesamt</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

// Totals run from the old to the new score, once per round
function countUpTotals(root) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cells = [...root.querySelectorAll('[data-total]')];
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, Math.max(0, (now - start) / 700));
    const eased = 1 - (1 - t) ** 3;
    for (const el of cells) {
      el.textContent = String(Math.round(el.dataset.total - el.dataset.round * (1 - eased)));
    }
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function getWinGoalHtml() {
  const { wins } = loadStats();
  const goal = nextWinGoal(wins);
  if (!goal) return '';
  return `<p class="muted-tiny win-goal">Nächstes Ziel: ${goal}. Sieg, bisher ${wins}</p>`;
}

function renderSummaryModal(game, mpRoom, myId) {
  const isOver = game.phase === PHASES.GAME_OVER;
  const titleEl = $('modal-summary-title');
  const subEl = $('modal-summary-subtitle');
  const bodyEl = $('modal-summary-body');
  const skillEl = $('modal-summary-skill');
  const actionsEl = $('modal-summary-actions');

  if (isOver) {
    const winnerNames = game.players
      .filter((p) => game.winners.includes(p.id))
      .map((p) => p.name);
    const iWon = game.winners.includes(myId);
    titleEl.textContent = iWon ? 'Sieg!' : 'Partie beendet';
    subEl.textContent =
      winnerNames.length > 1
        ? `Gleichstand: ${winnerNames.join(' & ')}`
        : `${winnerNames[0] || 'Sieger'} gewinnt nach ${game.roundNumber} Runden.`;
  } else {
    titleEl.textContent = `Runde ${game.roundNumber} beendet`;
    const doubledPlayer = game.players.find((p) => p.lastRoundDoubled);
    subEl.textContent = doubledPlayer
      ? `${doubledPlayer.name} hatte nicht die niedrigste Summe — Punkte verdoppelt (×2)!`
      : 'Alle Karten wurden aufgedeckt und gezählt.';
  }

  bodyEl.innerHTML = buildScoreTableHtml(game, myId, true);
  if ($('modal-summary').classList.contains('hidden')) countUpTotals(bodyEl);

  if (isOver && appState.mode === 'single' && appState.spLastSkillChange) {
    const ch = appState.spLastSkillChange;
    const trendHtml =
      ch.delta > 0
        ? `<span class="skill-delta-pill up">+${ch.delta} Elo</span>`
        : ch.delta < 0
          ? `<span class="skill-delta-pill down">${ch.delta} Elo</span>`
          : `<span class="skill-delta-pill flat">±0 Elo</span>`;
    skillEl.innerHTML = renderEloMeterHtml(ch.nextElo, {
      trendHtml,
      headerLabel: 'Dein neues Elo-Rating',
    }) + getWinGoalHtml();
    skillEl.classList.remove('hidden');
  } else {
    skillEl.classList.add('hidden');
    skillEl.innerHTML = '';
  }

  actionsEl.innerHTML = '';

  if (appState.mode === 'single') {
    if (isOver) {
      const menuBtn = document.createElement('button');
      menuBtn.className = 'btn btn-ghost';
      menuBtn.type = 'button';
      menuBtn.textContent = 'Zum Menü';
      menuBtn.addEventListener('click', () => {
        closeModal('modal-summary');
        stopSingleplayerTimers();
        setView('home', { recordPrev: false });
      });

      const againBtn = document.createElement('button');
      againBtn.className = 'btn btn-amber';
      againBtn.type = 'button';
      againBtn.textContent = 'Nochmal spielen';
      againBtn.addEventListener('click', () => {
        closeModal('modal-summary');
        startSingleplayerGame();
      });

      actionsEl.appendChild(menuBtn);
      actionsEl.appendChild(againBtn);
    } else {
      const nextBtn = document.createElement('button');
      nextBtn.className = 'btn btn-amber btn-block';
      nextBtn.type = 'button';
      nextBtn.textContent = `Runde ${game.roundNumber + 1} starten`;
      nextBtn.addEventListener('click', () => {
        closeModal('modal-summary');
        appState.shownSummaryKey = null;
        appState.prevRenderedGame = null;
        appState.prevMyBoardSnap = null;
        appState.lastFinalRoundShownKey = null;
        startNewRound(appState.spRawState);
        syncSingleplayerView();
        scheduleSingleplayerBots();
      });
      actionsEl.appendChild(nextBtn);
    }
  } else if (appState.mode === 'multi' && mpRoom) {
    if (isOver) {
      if (mpRoom.isHost) {
        const lobbyBtn = document.createElement('button');
        lobbyBtn.className = 'btn btn-surface';
        lobbyBtn.type = 'button';
        lobbyBtn.textContent = 'Zur Lobby';
        lobbyBtn.addEventListener('click', () => sendMpMessage({ type: 'return_to_lobby' }));

        const againBtn = document.createElement('button');
        againBtn.className = 'btn btn-amber';
        againBtn.type = 'button';
        againBtn.textContent = 'Nochmal spielen';
        againBtn.disabled = mpRoom.lobby.humanCount < 2;
        againBtn.addEventListener('click', () => sendMpMessage({ type: 'start_game' }));
        actionsEl.append(lobbyBtn, againBtn);
      } else {
        const waitHint = document.createElement('span');
        waitHint.className = 'muted-text summary-wait-hint';
        waitHint.textContent = 'Warte auf den Host …';
        actionsEl.appendChild(waitHint);
        const leaveBtn = document.createElement('button');
        leaveBtn.className = 'btn btn-ghost btn-sm';
        leaveBtn.type = 'button';
        leaveBtn.textContent = 'Raum verlassen';
        leaveBtn.addEventListener('click', () => leaveMultiplayerRoom());
        actionsEl.appendChild(leaveBtn);
      }
    } else {
      const nextBtn = document.createElement('button');
      nextBtn.className = 'btn btn-amber btn-block';
      nextBtn.type = 'button';
      if (mpRoom.isHost) {
        nextBtn.textContent = `Runde ${game.roundNumber + 1} starten`;
      } else if (mpRoom.iAmRoundReady) {
        nextBtn.textContent = `Bereit (${mpRoom.roundReadyCount}/${mpRoom.roundReadyNeeded})`;
        nextBtn.disabled = true;
      } else {
        nextBtn.textContent = `Bereit für nächste Runde (${mpRoom.roundReadyCount}/${mpRoom.roundReadyNeeded})`;
      }
      nextBtn.addEventListener('click', () => sendMpMessage({ type: 'next_round' }));
      actionsEl.appendChild(nextBtn);
    }
  }
}

function renderScoreboardModal() {
  const game = appState.currentViewState;
  if (!game) return;
  const myId = appState.mode === 'multi' ? appState.mpRoom?.myPlayerId : 'me';
  $('modal-scoreboard-body').innerHTML = buildScoreTableHtml(game, myId, true);
}

function openStatsView() {
  const stats = loadStats();
  const eloState = loadAdaptiveSkillState();
  appState.spSkill = eloState;
  const winRate = stats.gamesPlayed > 0 ? Math.round((stats.wins / stats.gamesPlayed) * 100) : 0;

  $('stats-skill-mount').innerHTML = renderEloMeterHtml(eloState.elo, {
    headerLabel: 'Dein Elo-Rating',
  });

  $('stats-body').innerHTML = `
    <div class="stat-tile"><span>Partien gespielt</span><strong>${stats.gamesPlayed}</strong></div>
    <div class="stat-tile"><span>Siege (${winRate} %)</span><strong>${stats.wins}</strong></div>
    <div class="stat-tile"><span>Beste Einzelrunde</span><strong>${stats.bestRoundScore ?? '—'}</strong></div>
    <div class="stat-tile"><span>Bestes Endergebnis</span><strong>${stats.bestGameScore ?? '—'}</strong></div>
    <div class="stat-tile"><span>Drillinge abgeräumt</span><strong>${stats.triplesCleared}</strong></div>
    <div class="stat-tile"><span>Beste Siegesserie</span><strong>${stats.bestStreak}</strong></div>
  `;
  setView('stats');
}

function openRulesView() {
  setView('rules');
}

function openLeaveGameModal() {
  const titleEl = $('modal-leave-title');
  const descEl = $('modal-leave-desc');
  const actionsEl = $('modal-leave-actions');
  actionsEl.innerHTML = '';

  if (appState.mode === 'single') {
    const canSave = appState.spRawState && appState.spRawState.phase !== PHASES.GAME_OVER;
    titleEl.textContent = 'Partie verlassen?';
    descEl.textContent = canSave
      ? 'Du kannst den aktuellen Stand speichern und später genau hier weiterspielen.'
      : 'Zurück zum Startbildschirm kehren?';

    if (canSave) {
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'btn btn-amber btn-block';
      saveBtn.textContent = 'Speichern & beenden';
      saveBtn.addEventListener('click', () => {
        saveSavedSingleplayerGame({
          state: appState.spRawState,
          recordedRound: appState.spRecordedRound,
        });
        closeModal('modal-leave');
        stopSingleplayerTimers();
        clearDeferredBannerTimer();
        setView('home', { recordPrev: false });
        showToast('Partie gespeichert — du kannst sie jederzeit fortsetzen.');
      });
      actionsEl.appendChild(saveBtn);
    }

    const abortBtn = document.createElement('button');
    abortBtn.type = 'button';
    abortBtn.className = 'btn btn-surface btn-block';
    abortBtn.textContent = canSave ? 'Ohne Speichern beenden' : 'Zum Menü';
    abortBtn.addEventListener('click', () => {
      clearSavedSingleplayerGame();
      closeModal('modal-leave');
      stopSingleplayerTimers();
      clearDeferredBannerTimer();
      setView('home', { recordPrev: false });
    });
    actionsEl.appendChild(abortBtn);

    const stayBtn = document.createElement('button');
    stayBtn.type = 'button';
    stayBtn.className = 'btn btn-ghost btn-block';
    stayBtn.textContent = 'Weiterspielen';
    stayBtn.addEventListener('click', () => closeModal('modal-leave'));
    actionsEl.appendChild(stayBtn);
  } else {
    titleEl.textContent = 'Multiplayer-Raum verlassen?';
    descEl.textContent = 'Wenn du den Raum verlässt, übernimmt ein Bot deinen Platz am Tisch.';

    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.className = 'btn btn-danger btn-block';
    leaveBtn.textContent = 'Raum verlassen';
    leaveBtn.addEventListener('click', () => {
      closeModal('modal-leave');
      leaveMultiplayerRoom();
    });

    const stayBtn = document.createElement('button');
    stayBtn.type = 'button';
    stayBtn.className = 'btn btn-ghost btn-block';
    stayBtn.textContent = 'Weiterspielen';
    stayBtn.addEventListener('click', () => closeModal('modal-leave'));

    actionsEl.appendChild(leaveBtn);
    actionsEl.appendChild(stayBtn);
  }

  openModal('modal-leave');
}

function leaveMultiplayerRoom() {
  appState.mpIntentionalLeave = true;
  appState.activeRoomFromSession = null;
  appState.mpRoomCode = null;
  appState.mpRoom = null;
  appState.mpReconnectAttempt = 0;
  appState.mpVerifyingSession = false;
  clearDeferredBannerTimer();
  disconnectRoomSocket(true);
  setMpConnState('idle');
  const customWrap = $('mp-custom-end-wrap');
  if (customWrap) customWrap.dataset.forceOpen = '0';
  closeAllModals();
  setView('home', { recordPrev: false });
}

function openQrModal() {
  const code = appState.mpRoomCode;
  if (!code) return;
  const url = getLobbyInviteUrl();
  $('modal-qr-code').textContent = code;
  $('modal-qr-svg').innerHTML = renderQrSvg(url);
  openModal('modal-qr');
}

// ============================================================================
// PWA INSTALL PROMPT & SERVICE WORKER
// ============================================================================

function setupPwaInstall() {
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    appState.deferredInstallPrompt = e;
    if (!isStandalone) $('install-banner').classList.remove('hidden');
  });

  if (isIos && !isStandalone) {
    $('install-banner').classList.remove('hidden');
  }

  $('btn-install-app').addEventListener('click', async () => {
    if (appState.deferredInstallPrompt) {
      appState.deferredInstallPrompt.prompt();
      const choice = await appState.deferredInstallPrompt.userChoice;
      appState.deferredInstallPrompt = null;
      if (choice.outcome === 'accepted') {
        $('install-banner').classList.add('hidden');
        showToast('Skyjo wird als App installiert!');
      }
    } else if (isIos) {
      openModal('modal-ios-install');
    }
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }
}

// ============================================================================
// EVENT LISTENERS & BOOTSTRAP
// ============================================================================

function bindEvents() {
  // Settings sheet
  for (const id of ['btn-home-settings', 'btn-game-settings']) {
    $(id).addEventListener('click', () => {
      sound.playTap();
      renderSettings();
      openModal('modal-settings');
    });
  }
  const bindChoice = (attr, apply) =>
    document.querySelectorAll(`[${attr}]`).forEach((btn) => {
      btn.addEventListener('click', () => {
        apply(btn.getAttribute(attr));
        sound.playTap();
        renderSettings();
      });
    });
  bindChoice('data-set-theme', applyTheme);
  bindChoice('data-set-table', (table) => {
    saveSetting('table', table);
    applyTable(table);
  });
  bindChoice('data-set-speed', (speed) => saveSetting('botSpeed', speed));
  bindChoice('data-set-vibration', (on) => {
    sound.setVibration(on === 'true');
    sound.vibrate(25);
  });
  $('set-volume').addEventListener('input', (e) => sound.setVolume(Number(e.target.value) / 100));
  $('set-volume').addEventListener('change', () => sound.playTap());

  // Home navigation & identity
  $('btn-go-single').addEventListener('click', () => {
    sound.playTap();
    setView('sp-setup');
  });
  $('btn-go-multi').addEventListener('click', () => {
    sound.playTap();
    setView('online');
  });
  $('btn-home-stats').addEventListener('click', () => {
    sound.playTap();
    openStatsView();
  });
  $('btn-home-elo-chip').addEventListener('click', () => {
    sound.playTap();
    openStatsView();
  });
  $('btn-home-rules').addEventListener('click', () => {
    sound.playTap();
    openRulesView();
  });
  $('btn-home-rules-link').addEventListener('click', () => {
    sound.playTap();
    openRulesView();
  });

  // Name edit modal
  $('btn-edit-name').addEventListener('click', () => {
    sound.playTap();
    $('input-player-name').value = appState.playerName;
    openModal('modal-name');
    setTimeout(() => $('input-player-name').focus(), 40);
  });
  $('btn-save-name').addEventListener('click', () => {
    savePlayerName($('input-player-name').value);
    closeModal('modal-name');
    showToast(`Name gespeichert: ${getEffectiveName()}`);
  });
  $('input-player-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btn-save-name').click();
  });

  // Home Resume Strips
  $('btn-resume-sp').addEventListener('click', () => {
    sound.playTap();
    resumeSavedSingleplayerGame();
  });
  $('btn-discard-saved-sp').addEventListener('click', () => {
    clearSavedSingleplayerGame();
    refreshHomeIdentityAndBanners();
    showToast('Gespeicherte Partie entfernt.');
  });
  $('btn-rejoin-active').addEventListener('click', () => {
    if (appState.activeRoomFromSession) {
      connectToRoom(appState.activeRoomFromSession);
    }
  });

  // Back buttons
  $('btn-sp-back').addEventListener('click', () => setView('home', { recordPrev: false }));
  $('btn-online-back').addEventListener('click', () => setView('home', { recordPrev: false }));
  $('btn-stats-back').addEventListener('click', () => {
    const target = appState.prevView && appState.prevView !== 'stats' ? appState.prevView : 'home';
    setView(target, { recordPrev: false });
  });
  $('btn-rules-back').addEventListener('click', () => {
    const target = appState.prevView && appState.prevView !== 'rules' ? appState.prevView : 'home';
    setView(target, { recordPrev: false });
  });

  // Singleplayer Setup Controls
  const cfg = appState.spConfig;
  $('sp-players-dec').addEventListener('click', () => {
    if (cfg.playerCount > 2) {
      cfg.playerCount--;
      sound.playTap();
      persistSpConfig();
      renderSingleplayerSetup();
    }
  });
  $('sp-players-inc').addEventListener('click', () => {
    if (cfg.playerCount < 8) {
      cfg.playerCount++;
      sound.playTap();
      persistSpConfig();
      renderSingleplayerSetup();
    }
  });

  $('sp-preset-quick').addEventListener('click', () => {
    cfg.endPreset = 'quick';
    cfg.endMode = 'points';
    cfg.targetPoints = 50;
    sound.playTap();
    persistSpConfig();
    renderSingleplayerSetup();
  });
  $('sp-preset-classic').addEventListener('click', () => {
    cfg.endPreset = 'classic';
    cfg.endMode = 'points';
    cfg.targetPoints = 100;
    sound.playTap();
    persistSpConfig();
    renderSingleplayerSetup();
  });
  $('sp-preset-custom').addEventListener('click', () => {
    cfg.endPreset = 'custom';
    sound.playTap();
    persistSpConfig();
    renderSingleplayerSetup();
  });

  $('sp-end-points').addEventListener('click', () => {
    cfg.endMode = 'points';
    persistSpConfig();
    renderSingleplayerSetup();
  });
  $('sp-end-rounds').addEventListener('click', () => {
    cfg.endMode = 'rounds';
    persistSpConfig();
    renderSingleplayerSetup();
  });
  $('sp-points-dec').addEventListener('click', () => {
    cfg.targetPoints = Math.max(50, cfg.targetPoints - 5);
    sound.playTap();
    persistSpConfig();
    renderSingleplayerSetup();
  });
  $('sp-points-inc').addEventListener('click', () => {
    cfg.targetPoints = Math.min(200, cfg.targetPoints + 5);
    sound.playTap();
    persistSpConfig();
    renderSingleplayerSetup();
  });
  $('sp-rounds-dec').addEventListener('click', () => {
    cfg.targetRounds = Math.max(1, cfg.targetRounds - 1);
    sound.playTap();
    persistSpConfig();
    renderSingleplayerSetup();
  });
  $('sp-rounds-inc').addEventListener('click', () => {
    cfg.targetRounds = Math.min(15, cfg.targetRounds + 1);
    sound.playTap();
    persistSpConfig();
    renderSingleplayerSetup();
  });

  $('sp-mode-adaptive').addEventListener('click', () => {
    cfg.adaptive = true;
    sound.playTap();
    persistSpConfig();
    renderSingleplayerSetup();
  });
  $('sp-mode-manual').addEventListener('click', () => {
    cfg.adaptive = false;
    sound.playTap();
    persistSpConfig();
    renderSingleplayerSetup();
  });
  $('btn-sp-open-stats').addEventListener('click', () => {
    sound.playTap();
    openStatsView();
  });
  $('btn-sp-elo-info').addEventListener('click', () => openModal('modal-info'));
  $('btn-stats-elo-info').addEventListener('click', () => openModal('modal-info'));

  document.querySelectorAll('[data-sp-elo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.playTap();
      setAllSpBots(`elo:${Number(btn.dataset.spElo)}`);
    });
  });
  $('btn-sp-all-godmode').addEventListener('click', () => {
    sound.playTap();
    setAllSpBots('expert');
  });
  $('sp-master-elo-range').addEventListener('input', (e) => {
    setAllSpBots(`elo:${Number(e.target.value)}`);
  });

  $('btn-start-single').addEventListener('click', () => {
    sound.playTap();
    startSingleplayerGame();
  });

  // Multiplayer Screen (5-Box Code, Paste, Create, Join)
  setupRoomCodeBoxes();
  $('btn-paste-code').addEventListener('click', async () => {
    try {
      const txt = await navigator.clipboard.readText();
      const filled = fillRoomCodeBoxes(txt);
      if (filled.length >= 4) showToast(`Code ${filled} eingefügt`);
      else showToast('Kein gültiger Raumcode in der Zwischenablage.');
    } catch {
      showToast('Bitte füge den Code direkt in das erste Feld ein.');
    }
  });
  $('btn-join-room').addEventListener('click', () => joinOnlineRoom(getRoomCodeFromBoxes()));
  $('btn-create-room').addEventListener('click', () => createOnlineRoom());

  // Lobby Actions
  $('btn-lobby-leave').addEventListener('click', () => leaveMultiplayerRoom());
  $('btn-copy-room-code').addEventListener('click', async () => {
    if (!appState.mpRoomCode) return;
    try {
      await navigator.clipboard.writeText(appState.mpRoomCode);
      showToast(`Raumcode ${appState.mpRoomCode} kopiert!`);
    } catch {
      showToast(`Raumcode: ${appState.mpRoomCode}`);
    }
  });
  $('btn-share-room').addEventListener('click', async () => {
    if (!appState.mpRoomCode) return;
    const shareUrl = getLobbyInviteUrl();
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Skyjo Einladung',
          text: `Spiel mit mir eine Runde Skyjo! Raumcode: ${appState.mpRoomCode}`,
          url: shareUrl,
        });
        return;
      } catch {}
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('Einladungslink kopiert!');
    } catch {
      showToast(`Raumcode: ${appState.mpRoomCode}`);
    }
  });
  $('btn-show-qr').addEventListener('click', () => {
    sound.playTap();
    openQrModal();
  });
  $('btn-qr-copy-link').addEventListener('click', async () => {
    const btn = $('btn-qr-copy-link');
    try {
      await navigator.clipboard.writeText(getLobbyInviteUrl());
      btn.textContent = '✓ Link kopiert!';
      setTimeout(() => {
        if (btn) btn.textContent = 'Einladungslink kopieren';
      }, 1800);
    } catch {
      btn.textContent = `Code: ${appState.mpRoomCode || ''}`;
      setTimeout(() => {
        if (btn) btn.textContent = 'Einladungslink kopieren';
      }, 2200);
    }
  });

  // Lobby explicit + Bot button
  $('btn-lobby-add-bot').addEventListener('click', () => {
    const room = appState.mpRoom;
    if (!isMpConnected() || !room || !room.isHost || !room.lobby.canAddBot) return;
    sound.playTap();
    const diffs = [...(room.settings.botSlotDifficulties || []), 'medium'];
    sendMpMessage({
      type: 'update_settings',
      settings: { botCount: room.lobby.botCount + 1, botSlotDifficulties: diffs },
    });
  });

  // Lobby rule presets & custom steppers (strictly gated on active connection!)
  $('mp-preset-quick').addEventListener('click', () => {
    if (!isMpConnected() || !appState.mpRoom?.isHost) return;
    $('mp-custom-end-wrap').dataset.forceOpen = '0';
    sendMpMessage({ type: 'update_settings', settings: { endMode: 'points', targetPoints: 50 } });
  });
  $('mp-preset-classic').addEventListener('click', () => {
    if (!isMpConnected() || !appState.mpRoom?.isHost) return;
    $('mp-custom-end-wrap').dataset.forceOpen = '0';
    sendMpMessage({ type: 'update_settings', settings: { endMode: 'points', targetPoints: 100 } });
  });
  $('mp-preset-custom').addEventListener('click', () => {
    if (!isMpConnected() || !appState.mpRoom?.isHost) return;
    $('mp-custom-end-wrap').dataset.forceOpen = '1';
    if (appState.mpRoom) renderLobby(appState.mpRoom);
  });
  $('mp-end-points').addEventListener('click', () => {
    if (!isMpConnected() || !appState.mpRoom?.isHost) return;
    sendMpMessage({ type: 'update_settings', settings: { endMode: 'points' } });
  });
  $('mp-end-rounds').addEventListener('click', () => {
    if (!isMpConnected() || !appState.mpRoom?.isHost) return;
    sendMpMessage({ type: 'update_settings', settings: { endMode: 'rounds' } });
  });
  $('mp-points-dec').addEventListener('click', () => {
    if (!isMpConnected() || !appState.mpRoom?.isHost) return;
    const cur = appState.mpRoom?.settings?.targetPoints ?? 100;
    sendMpMessage({ type: 'update_settings', settings: { endMode: 'points', targetPoints: Math.max(50, cur - 5) } });
  });
  $('mp-points-inc').addEventListener('click', () => {
    if (!isMpConnected() || !appState.mpRoom?.isHost) return;
    const cur = appState.mpRoom?.settings?.targetPoints ?? 100;
    sendMpMessage({ type: 'update_settings', settings: { endMode: 'points', targetPoints: Math.min(200, cur + 5) } });
  });
  $('mp-rounds-dec').addEventListener('click', () => {
    if (!isMpConnected() || !appState.mpRoom?.isHost) return;
    const cur = appState.mpRoom?.settings?.targetRounds ?? 5;
    sendMpMessage({ type: 'update_settings', settings: { endMode: 'rounds', targetRounds: Math.max(1, cur - 1) } });
  });
  $('mp-rounds-inc').addEventListener('click', () => {
    if (!isMpConnected() || !appState.mpRoom?.isHost) return;
    const cur = appState.mpRoom?.settings?.targetRounds ?? 5;
    sendMpMessage({ type: 'update_settings', settings: { endMode: 'rounds', targetRounds: Math.min(15, cur + 1) } });
  });

  // Turn timer: switch (off = 0, on starts at 30 s) + stepper 10..90 s
  $('mp-timer-toggle').addEventListener('click', () => {
    if (!isMpConnected() || !appState.mpRoom?.isHost) return;
    sound.playTap();
    const isOn = (appState.mpRoom?.settings?.turnTimerSeconds ?? 0) > 0;
    sendMpMessage({ type: 'update_settings', settings: { turnTimerSeconds: isOn ? 0 : 30 } });
  });
  $('mp-timer-dec').addEventListener('click', () => {
    if (!isMpConnected() || !appState.mpRoom?.isHost) return;
    const cur = appState.mpRoom?.settings?.turnTimerSeconds ?? 30;
    sendMpMessage({ type: 'update_settings', settings: { turnTimerSeconds: Math.max(10, cur - 10) } });
  });
  $('mp-timer-inc').addEventListener('click', () => {
    if (!isMpConnected() || !appState.mpRoom?.isHost) return;
    const cur = appState.mpRoom?.settings?.turnTimerSeconds ?? 30;
    sendMpMessage({ type: 'update_settings', settings: { turnTimerSeconds: Math.min(90, cur + 10) } });
  });
  document.querySelectorAll('#mp-replacement-picker [data-rep]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!isMpConnected() || !appState.mpRoom?.isHost) return;
      sendMpMessage({ type: 'update_settings', settings: { replacementBotDifficulty: btn.dataset.rep } });
    });
  });
  $('btn-mp-start').addEventListener('click', () => {
    if (!isMpConnected()) return;
    sendMpMessage({ type: 'start_game' });
  });

  // Game Table Actions
  $('pile-deck').addEventListener('click', () => dispatchPlayerAction({ type: 'draw_deck' }));
  $('pile-discard').addEventListener('click', () => dispatchPlayerAction({ type: 'draw_discard' }));
  $('btn-discard-drawn').addEventListener('click', () => dispatchPlayerAction({ type: 'discard_drawn' }));

  $('btn-show-summary').addEventListener('click', () => {
    sound.playTap();
    // Re-render: ready counts may have changed while the panel was hidden
    renderSummaryModal(
      appState.currentViewState,
      appState.mpRoom,
      appState.mode === 'multi' ? appState.mpRoom?.myPlayerId : 'me'
    );
    openModal('modal-summary');
  });
  $('btn-game-exit').addEventListener('click', () => {
    sound.playTap();
    openLeaveGameModal();
  });
  $('btn-game-scoreboard').addEventListener('click', () => {
    renderScoreboardModal();
    openModal('modal-scoreboard');
  });
  $('btn-game-rules').addEventListener('click', () => {
    sound.playTap();
    openRulesView();
  });

  // Stats Reset (styled in-app confirmation — zero native confirm!)
  $('btn-reset-stats').addEventListener('click', () => {
    openConfirmModal({
      title: 'Statistik & Elo zurücksetzen?',
      description: `Alle Singleplayer-Statistiken werden gelöscht und dein Elo-Rating startet wieder bei ${DEFAULT_PLAYER_ELO}.`,
      confirmLabel: 'Zurücksetzen',
      onConfirm: () => {
        resetStats();
        appState.spSkill = resetAdaptiveSkillState();
        openStatsView();
        showToast('Statistik & Elo wurden zurückgesetzt.');
      },
    });
  });

  $('btn-confirm-ok').addEventListener('click', () => {
    const fn = appState.confirmAction;
    appState.confirmAction = null;
    closeModal('modal-confirm');
    if (typeof fn === 'function') fn();
  });

  // Modal Close Triggers
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop && backdrop.id !== 'modal-summary') {
        backdrop.classList.add('hidden');
      }
    });
  });

  // Mobile lifecycle & network recovery (check room once on resume instead of infinite ping-pong!)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      verifyAndRecoverMultiplayerRoom();
    }
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) {
      verifyAndRecoverMultiplayerRoom();
    }
  });
  window.addEventListener('online', () => {
    updateOnlineIndicator();
    verifyAndRecoverMultiplayerRoom();
  });
  window.addEventListener('offline', () => {
    updateOnlineIndicator();
    if (appState.mode === 'multi' && appState.mpRoomCode && !appState.mpIntentionalLeave) {
      setMpConnState('reconnecting', 'Offline — warte auf Internetverbindung …');
    }
  });
}

function init() {
  applyTheme(localStorage.getItem(THEME_KEY) || 'dark');
  applyTable(appState.settings.table);
  bindEvents();
  refreshHomeIdentityAndBanners();
  renderSingleplayerSetup();
  updateOnlineIndicator();
  setupPwaInstall();
  initSessionFromServer();
}

init();
