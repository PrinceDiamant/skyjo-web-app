/**
 * Authoritative Skyjo Multiplayer Server + Static Mobile PWA Host.
 *
 * Features:
 * - Cookie-based session management (HttpOnly, SameSite=Lax) so browser reloads
 *   seamlessly reconnect players without losing their seat or breaking the game.
 * - Authoritative server-side game logic (anti-cheat: clients never receive hidden
 *   card values or deck contents; a drawn card is intentionally visible to everyone).
 * - Room creation & joining by 5-char room code (2-8 players).
 * - Host controls: player count (2-8), game end (50-100 pts or rounds), optional
 *   turn timer, individual bot difficulties for empty slots + replacement bot default.
 * - Online games can only start when at least 1 other human player has joined.
 * - 30-second rejoin countdown on disconnect before a bot takes over (human can still
 *   reclaim their seat if they reconnect later).
 * - Automatic host migration & empty room cleanup.
 */

import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';

import {
  PHASES,
  applyAction,
  createGameState,
  sanitizeStateForPlayer,
  startNewRound,
} from './public/js/engine.js';
import { chooseBotAction, normalizeDifficultyTag } from './public/js/bot.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
const IS_CLOUD = Boolean(process.env.K_SERVICE);

const SESSION_COOKIE = 'skyjo_sid';
const REJOIN_GRACE_MS = 30_000;
const BOT_STEP_DELAY_MS = 780;
const BOT_SETUP_DELAY_MS = 450;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const BOT_NAMES = [
  'Klara',
  'Milo',
  'Nora',
  'Timo',
  'Lina',
  'Felix',
  'Hannah',
  'Emil',
];

function secureRandom() {
  return crypto.randomInt(0, 1_000_000) / 1_000_000;
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

// "Du" is only the client's label for its own unnamed player, never a real name
const UNNAMED = 'Spieler';

function sanitizeName(raw, fallback = UNNAMED) {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, 18);
  return /^(du|spieler)?$/i.test(cleaned) ? UNNAMED : cleaned;
}

// Unnamed players get the lowest free "Spieler N" in their room
function getSeatName(room, session) {
  if (session.name !== UNNAMED) return session.name;
  const taken = new Set();
  for (const h of room.humans.values()) {
    if (h.sessionId !== session.id) taken.add(h.name.toLowerCase());
  }
  let n = 1;
  while (taken.has(`spieler ${n}`)) n++;
  return `${UNNAMED} ${n}`;
}

function normalizeDifficulty(diff) {
  return normalizeDifficultyTag(diff);
}

function generateRoomCode() {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += ROOM_CODE_ALPHABET[crypto.randomInt(0, ROOM_CODE_ALPHABET.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

// In-memory session & room stores (ephemeral real-time game rooms)
// sessions: sessionId -> { id, name, roomCode, createdAt, lastSeen }
const sessions = new Map();
// rooms: roomCode -> Room
const rooms = new Map();

function getOrCreateSession(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  let sid = cookies[SESSION_COOKIE];
  let session = sid ? sessions.get(sid) : null;

  if (!session) {
    sid = crypto.randomBytes(18).toString('base64url');
    session = {
      id: sid,
      name: UNNAMED,
      roomCode: null,
      createdAt: Date.now(),
      lastSeen: Date.now(),
    };
    sessions.set(sid, session);
  } else {
    session.lastSeen = Date.now();
  }

  // Refresh cookie so mobile browsers keep the session across reloads
  const cookieAttrs = [
    `${SESSION_COOKIE}=${encodeURIComponent(sid)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=604800', // 7 days
  ];
  if (IS_CLOUD || req.headers['x-forwarded-proto'] === 'https') {
    cookieAttrs.push('Secure');
  }
  if (res) {
    res.setHeader('Set-Cookie', cookieAttrs.join('; '));
  }

  return session;
}

function createRoom(hostSession, hostName) {
  const code = generateRoomCode();
  const room = {
    code,
    createdAt: Date.now(),
    status: 'lobby', // 'lobby' | 'playing'
    hostSessionId: hostSession.id,
    settings: {
      totalPlayers: 2, // derived from humans + explicit bots (2..8)
      botCount: 0, // explicit bots added via '+ Bot' (0..7, humans + bots <= 8)
      endMode: 'points', // 'points' | 'rounds'
      targetPoints: 100, // 50..100
      targetRounds: 5, // 1..15
      turnTimerSeconds: 0, // 0 = off, or 10..90 (per whole turn)
      replacementBotDifficulty: 'medium',
      // Individual difficulties for explicitly added bots
      botSlotDifficulties: [],
    },
    // humans: Map<sessionId, { sessionId, playerId, name, ws, connected, rejoinDeadline, rejoinTimer, botTakeover, explicitlyLeft }>
    humans: new Map(),
    game: null,
    botTimer: null,
    turnTimer: null,
    turnDeadline: null,
    turnTimerKey: null, // identifies the turn (or setup phase) turnDeadline belongs to
    roundReadySessions: new Set(),
  };

  addHumanToRoom(room, hostSession, hostName);
  rooms.set(code, room);
  return room;
}

function addHumanToRoom(room, session, name) {
  session.name = sanitizeName(name, session.name);
  const existing = room.humans.get(session.id);
  if (existing) {
    existing.name = getSeatName(room, session);
    existing.explicitlyLeft = false;
    return existing;
  }

  const human = {
    sessionId: session.id,
    playerId: `h_${session.id.slice(0, 10)}`,
    name: getSeatName(room, session),
    ws: null,
    connected: false,
    rejoinDeadline: null,
    rejoinTimer: null,
    botTakeover: false,
    explicitlyLeft: false,
  };
  room.humans.set(session.id, human);
  session.roomCode = room.code;
  return human;
}

function getActiveHumanCount(room) {
  let count = 0;
  for (const h of room.humans.values()) {
    if (!h.explicitlyLeft && (h.connected || h.rejoinDeadline !== null)) {
      count++;
    }
  }
  return count;
}

function getConnectedHumans(room) {
  const list = [];
  for (const h of room.humans.values()) {
    if (!h.explicitlyLeft && h.connected) list.push(h);
  }
  return list;
}

function getLobbyHumans(room) {
  const list = [];
  for (const h of room.humans.values()) {
    if (!h.explicitlyLeft) list.push(h);
  }
  return list;
}

function clearRoomTimers(room) {
  if (room.botTimer) {
    clearTimeout(room.botTimer);
    room.botTimer = null;
  }
  if (room.turnTimer) {
    clearTimeout(room.turnTimer);
    room.turnTimer = null;
  }
  room.turnDeadline = null;
  room.turnTimerKey = null;
  for (const h of room.humans.values()) {
    if (h.rejoinTimer) {
      clearTimeout(h.rejoinTimer);
      h.rejoinTimer = null;
    }
  }
}

function closeRoomIfEmpty(room) {
  const activeCount = getActiveHumanCount(room);
  if (activeCount > 0) return false;

  clearRoomTimers(room);
  for (const h of room.humans.values()) {
    const sess = sessions.get(h.sessionId);
    if (sess && sess.roomCode === room.code) {
      sess.roomCode = null;
    }
    if (h.ws && h.ws.readyState === WebSocket.OPEN) {
      try {
        h.ws.close(1000, 'Raum geschlossen');
      } catch {}
    }
  }
  rooms.delete(room.code);
  return true;
}

function reassignHostIfNeeded(room) {
  const currentHost = room.humans.get(room.hostSessionId);
  if (currentHost && !currentHost.explicitlyLeft && currentHost.connected) {
    return;
  }
  const connected = getConnectedHumans(room);
  if (connected.length > 0) {
    room.hostSessionId = connected[0].sessionId;
    return;
  }
  // If nobody connected right now (all temporarily rejoining), pick any rejoining human
  for (const h of room.humans.values()) {
    if (!h.explicitlyLeft && h.rejoinDeadline !== null) {
      room.hostSessionId = h.sessionId;
      return;
    }
  }
}

// Keep the seat of a disconnected player for 30s. What happens then depends on the
// room status at that moment: the game may have started or ended in the meantime.
function startRejoinGrace(room, human) {
  human.rejoinDeadline = Date.now() + REJOIN_GRACE_MS;
  if (human.rejoinTimer) clearTimeout(human.rejoinTimer);
  human.rejoinTimer = setTimeout(() => {
    human.rejoinTimer = null;
    human.rejoinDeadline = null;
    if (human.connected || !rooms.has(room.code)) return;

    const inLobby = room.status === 'lobby';
    if (inLobby) {
      human.explicitlyLeft = true;
      room.humans.delete(human.sessionId);
      const sess = sessions.get(human.sessionId);
      if (sess && sess.roomCode === room.code) sess.roomCode = null;
    } else {
      convertHumanSeatToBot(room, human);
    }
    reassignHostIfNeeded(room);
    if (closeRoomIfEmpty(room)) return;
    if (inLobby) {
      broadcastRoomState(room);
    } else {
      broadcastRoomState(room, {
        notice: `${human.name} hat nicht rechtzeitig wiederverbunden – ein Bot übernimmt.`,
      });
      scheduleGameAutomation(room);
    }
  }, REJOIN_GRACE_MS);
}

function handleHumanDisconnect(room, human, immediate = false) {
  human.connected = false;
  human.ws = null;

  if (room.status === 'lobby') {
    if (immediate) {
      human.explicitlyLeft = true;
      room.humans.delete(human.sessionId);
      const sess = sessions.get(human.sessionId);
      if (sess && sess.roomCode === room.code) sess.roomCode = null;
      reassignHostIfNeeded(room);
      if (!closeRoomIfEmpty(room)) {
        broadcastRoomState(room);
      }
      return;
    }

    // Lobby reload grace period (30s) so refreshing the page keeps your lobby seat
    startRejoinGrace(room, human);
    broadcastRoomState(room);
    return;
  }

  // Playing state
  if (immediate) {
    human.explicitlyLeft = true;
    human.rejoinDeadline = null;
    if (human.rejoinTimer) {
      clearTimeout(human.rejoinTimer);
      human.rejoinTimer = null;
    }
    const sess = sessions.get(human.sessionId);
    if (sess && sess.roomCode === room.code) sess.roomCode = null;

    convertHumanSeatToBot(room, human);
    reassignHostIfNeeded(room);
    if (!closeRoomIfEmpty(room)) {
      broadcastRoomState(room);
      scheduleGameAutomation(room);
    }
    return;
  }

  // Unexpected disconnect / browser reload during game: start 30s rejoin timer
  if (human.botTakeover) {
    // Already bot-controlled
    reassignHostIfNeeded(room);
    if (!closeRoomIfEmpty(room)) {
      broadcastRoomState(room);
    }
    return;
  }

  startRejoinGrace(room, human);
  broadcastRoomState(room);
}

function convertHumanSeatToBot(room, human) {
  human.botTakeover = true;
  if (!room.game) return;
  const gp = room.game.players.find((p) => p.id === human.playerId);
  if (gp) {
    gp.isBot = true;
    gp.botDifficulty = normalizeDifficulty(room.settings.replacementBotDifficulty);
  }
}

function handleHumanReconnect(room, human, ws) {
  // Close stale socket if any
  if (human.ws && human.ws !== ws && human.ws.readyState === WebSocket.OPEN) {
    try {
      human.ws.close(4000, 'Neue Verbindung geöffnet');
    } catch {}
  }

  human.ws = ws;
  human.connected = true;
  human.explicitlyLeft = false;

  if (human.rejoinTimer) {
    clearTimeout(human.rejoinTimer);
    human.rejoinTimer = null;
  }
  human.rejoinDeadline = null;

  let reclaimedFromBot = false;
  if (human.botTakeover && room.game) {
    human.botTakeover = false;
    reclaimedFromBot = true;
    const gp = room.game.players.find((p) => p.id === human.playerId);
    if (gp) {
      gp.isBot = false;
    }
  }

  // Ensure a valid host exists
  reassignHostIfNeeded(room);

  broadcastRoomState(
    room,
    reclaimedFromBot
      ? { notice: `${human.name} ist zurück und übernimmt wieder vom Bot.` }
      : undefined
  );
  if (room.status === 'playing') {
    scheduleGameAutomation(room);
  }
}

function buildLobbyPayload(room) {
  const lobbyHumans = getLobbyHumans(room);
  const maxBots = Math.max(0, 8 - lobbyHumans.length);
  const botCount = Math.min(maxBots, Math.max(0, Number(room.settings.botCount) || 0));
  room.settings.botCount = botCount;
  const totalPlayers = lobbyHumans.length + botCount;
  room.settings.totalPlayers = Math.max(2, totalPlayers);
  const usedNames = new Set(lobbyHumans.map((h) => h.name.toLowerCase()));

  const slots = [];
  for (const h of lobbyHumans) {
    slots.push({
      type: 'human',
      playerId: h.playerId,
      name: h.name,
      isHost: h.sessionId === room.hostSessionId,
      connected: h.connected,
      rejoinDeadline: h.rejoinDeadline,
    });
  }

  let botNameCursor = 0;
  for (let i = 0; i < botCount; i++) {
    let bName = `Bot ${i + 1}`;
    while (botNameCursor < BOT_NAMES.length) {
      const candidate = BOT_NAMES[botNameCursor++];
      if (!usedNames.has(candidate.toLowerCase())) {
        bName = candidate;
        break;
      }
    }
    slots.push({
      type: 'bot',
      botSlotIndex: i,
      name: bName,
      difficulty: normalizeDifficulty(room.settings.botSlotDifficulties[i] || 'medium'),
    });
  }

  const connectedHumanCount = lobbyHumans.filter((h) => h.connected).length;

  return {
    totalPlayers,
    botCount,
    maxPlayers: 8,
    canAddBot: totalPlayers < 8,
    slots,
    humanCount: lobbyHumans.length,
    connectedHumanCount,
    canStart: lobbyHumans.length >= 2 && connectedHumanCount >= 2,
  };
}

function serializeRoomForHuman(room, viewerHuman, extra = {}) {
  const lobbyInfo = buildLobbyPayload(room);
  const playerMeta = {};

  for (const h of room.humans.values()) {
    playerMeta[h.playerId] = {
      isHumanSeat: true,
      connected: h.connected,
      rejoinDeadline: h.rejoinDeadline,
      botTakeover: h.botTakeover,
      isHost: h.sessionId === room.hostSessionId,
    };
  }

  return {
    type: 'room_state',
    serverTime: Date.now(),
    roomCode: room.code,
    status: room.status,
    isHost: viewerHuman.sessionId === room.hostSessionId,
    myPlayerId: viewerHuman.playerId,
    myName: viewerHuman.name,
    settings: { ...room.settings },
    lobby: lobbyInfo,
    playerMeta,
    turnDeadline: room.turnDeadline,
    roundReadyCount: room.roundReadySessions.size,
    roundReadyNeeded: getConnectedHumans(room).length,
    iAmRoundReady: room.roundReadySessions.has(viewerHuman.sessionId),
    game: room.game ? sanitizeStateForPlayer(room.game, viewerHuman.playerId) : null,
    ...extra,
  };
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastRoomState(room, extra = {}) {
  for (const h of room.humans.values()) {
    if (h.connected && h.ws && h.ws.readyState === WebSocket.OPEN) {
      sendJson(h.ws, serializeRoomForHuman(room, h, extra));
    }
  }
}

function startMultiplayerGame(room) {
  const lobbyHumans = getLobbyHumans(room);
  if (lobbyHumans.length < 2) {
    return { ok: false, error: 'Mindestens 1 weiterer Mitspieler muss beigetreten sein.' };
  }

  const lobby = buildLobbyPayload(room);
  const players = [];
  let botCounter = 0;

  for (const slot of lobby.slots) {
    if (slot.type === 'human') {
      players.push({
        id: slot.playerId,
        name: slot.name,
        isBot: false,
        botDifficulty: normalizeDifficulty(room.settings.replacementBotDifficulty),
      });
    } else {
      botCounter++;
      players.push({
        id: `bot_${botCounter}`,
        name: `${slot.name} (Bot)`,
        isBot: true,
        botDifficulty: slot.difficulty,
      });
    }
  }

  room.status = 'playing';
  room.roundReadySessions.clear();
  for (const h of room.humans.values()) {
    h.botTakeover = false;
  }

  room.game = createGameState(
    players,
    {
      endMode: room.settings.endMode,
      targetPoints: room.settings.targetPoints,
      targetRounds: room.settings.targetRounds,
    },
    secureRandom
  );

  // Rematch: players whose grace period is over keep their seat, a bot plays until they return
  for (const h of lobbyHumans) {
    if (!h.connected && h.rejoinDeadline === null) convertHumanSeatToBot(room, h);
  }

  broadcastRoomState(room);
  scheduleGameAutomation(room);
  return { ok: true };
}

/**
 * Key of the timed unit currently running: one whole human turn or one setup phase.
 * null = nothing to time (bot turn, round/game over).
 */
function getTurnTimerKey(game) {
  if (!game || game.phase === PHASES.ROUND_OVER || game.phase === PHASES.GAME_OVER) return null;
  if (game.phase === PHASES.SETUP_FLIP) return `setup:${game.roundNumber}`;
  const active = game.players[game.activePlayerIndex];
  return active && !active.isBot ? `turn:${game.turnCounter}` : null;
}

/**
 * Remaining ms of the current turn. Starts the deadline only once per turn, so
 * mid-turn actions (draw, discard) and reconnects never extend it.
 */
function armTurnDeadline(room) {
  if (room.turnDeadline === null) {
    room.turnDeadline = Date.now() + room.settings.turnTimerSeconds * 1000;
    broadcastRoomState(room);
  }
  return Math.max(0, room.turnDeadline - Date.now());
}

function scheduleGameAutomation(room) {
  if (room.botTimer) {
    clearTimeout(room.botTimer);
    room.botTimer = null;
  }
  if (room.turnTimer) {
    clearTimeout(room.turnTimer);
    room.turnTimer = null;
  }
  const timerKey = getTurnTimerKey(room.game);
  if (timerKey === null || timerKey !== room.turnTimerKey) {
    room.turnDeadline = null;
  }
  room.turnTimerKey = timerKey;

  if (!room.game || room.status !== 'playing') return;
  const g = room.game;

  if (g.phase === PHASES.ROUND_OVER || g.phase === PHASES.GAME_OVER) {
    return;
  }

  // Setup phase: let all bots flip their 2 cards smoothly
  if (g.phase === PHASES.SETUP_FLIP) {
    const pendingBot = g.players.find((p) => p.isBot && p.setupFlipsDone < 2);
    if (pendingBot) {
      room.botTimer = setTimeout(() => {
        room.botTimer = null;
        if (!rooms.has(room.code) || !room.game || room.game.phase !== PHASES.SETUP_FLIP) return;
        const action = chooseBotAction(
          room.game,
          pendingBot.id,
          pendingBot.botDifficulty,
          secureRandom
        );
        if (action) {
          applyAction(room.game, pendingBot.id, action, secureRandom);
          broadcastRoomState(room);
          scheduleGameAutomation(room);
        }
      }, BOT_SETUP_DELAY_MS);
      return;
    }

    // Optional turn timer also gently guards setup phase if enabled
    if (room.settings.turnTimerSeconds > 0) {
      const remainingMs = armTurnDeadline(room);
      room.turnTimer = setTimeout(() => {
        room.turnTimer = null;
        room.turnDeadline = null;
        if (!rooms.has(room.code) || !room.game || room.game.phase !== PHASES.SETUP_FLIP) return;
        for (const p of room.game.players) {
          while (p.setupFlipsDone < 2 && room.game.phase === PHASES.SETUP_FLIP) {
            const act = chooseBotAction(room.game, p.id, 'medium', secureRandom);
            if (!act) break;
            applyAction(room.game, p.id, act, secureRandom);
          }
        }
        broadcastRoomState(room, { notice: 'Startkarten-Timer abgelaufen – automatisch aufgedeckt.' });
        scheduleGameAutomation(room);
      }, remainingMs);
    }
    return;
  }

  // Normal playing turn
  const activePlayer = g.players[g.activePlayerIndex];
  if (!activePlayer) return;

  if (activePlayer.isBot) {
    const stepDelay =
      g.phase === PHASES.DECIDE_DRAWN || g.phase === PHASES.PLACE_DISCARD
        ? 1080
        : BOT_STEP_DELAY_MS;
    room.botTimer = setTimeout(() => {
      room.botTimer = null;
      if (!rooms.has(room.code) || !room.game) return;
      const current = room.game.players[room.game.activePlayerIndex];
      if (!current || !current.isBot) return;

      const action = chooseBotAction(
        room.game,
        current.id,
        current.botDifficulty,
        secureRandom
      );
      if (action) {
        applyAction(room.game, current.id, action, secureRandom);
        broadcastRoomState(room);
        scheduleGameAutomation(room);
      }
    }, stepDelay);
    return;
  }

  // Human turn: if optional turn timer is configured, arm it
  if (room.settings.turnTimerSeconds > 0) {
    const remainingMs = armTurnDeadline(room);

    const expectedTurnCounter = g.turnCounter;
    room.turnTimer = setTimeout(() => {
      room.turnTimer = null;
      room.turnDeadline = null;
      if (!rooms.has(room.code) || !room.game) return;
      if (room.game.turnCounter !== expectedTurnCounter) return;
      const current = room.game.players[room.game.activePlayerIndex];
      if (!current) return;

      // Auto-complete the active player's turn cleanly using medium AI
      let safety = 0;
      while (
        room.game.turnCounter === expectedTurnCounter &&
        room.game.phase !== PHASES.ROUND_OVER &&
        room.game.phase !== PHASES.GAME_OVER &&
        safety < 5
      ) {
        safety++;
        const autoAction = chooseBotAction(room.game, current.id, 'medium', secureRandom);
        if (!autoAction) break;
        const res = applyAction(room.game, current.id, autoAction, secureRandom);
        if (!res.ok) break;
      }
      broadcastRoomState(room, {
        notice: `Zugzeit von ${current.name} abgelaufen – Zug wurde automatisch ausgeführt.`,
      });
      scheduleGameAutomation(room);
    }, remainingMs);
  }
}

// Express HTTP App
const app = express();
app.set('trust proxy', true);
app.use(express.json());

// Ensure session cookie exists on API calls
app.get('/api/session', (req, res) => {
  const session = getOrCreateSession(req, res);
  let activeRoomCode = null;
  if (session.roomCode && rooms.has(session.roomCode)) {
    const room = rooms.get(session.roomCode);
    const human = room.humans.get(session.id);
    if (human && !human.explicitlyLeft) {
      activeRoomCode = room.code;
    } else {
      session.roomCode = null;
    }
  } else {
    session.roomCode = null;
  }

  res.json({
    sessionId: session.id,
    name: session.name,
    activeRoomCode,
  });
});

app.post('/api/session/name', (req, res) => {
  const session = getOrCreateSession(req, res);
  session.name = sanitizeName(req.body?.name, session.name);
  if (session.roomCode && rooms.has(session.roomCode)) {
    const room = rooms.get(session.roomCode);
    const h = room.humans.get(session.id);
    if (h && !h.explicitlyLeft && room.status === 'lobby') {
      h.name = getSeatName(room, session);
      broadcastRoomState(room);
    }
  }
  res.json({ ok: true, name: session.name });
});

app.post('/api/rooms', (req, res) => {
  const session = getOrCreateSession(req, res);
  const playerName = sanitizeName(req.body?.name, session.name);

  // Leave any previous room first
  if (session.roomCode && rooms.has(session.roomCode)) {
    const oldRoom = rooms.get(session.roomCode);
    const oldHuman = oldRoom.humans.get(session.id);
    if (oldHuman) {
      handleHumanDisconnect(oldRoom, oldHuman, true);
    }
  }

  const room = createRoom(session, playerName);
  res.json({ ok: true, roomCode: room.code });
});

app.post('/api/rooms/:code/join', (req, res) => {
  const session = getOrCreateSession(req, res);
  const code = String(req.params.code || '').trim().toUpperCase();
  const playerName = sanitizeName(req.body?.name, session.name);
  const room = rooms.get(code);

  if (!room) {
    return res.status(404).json({ ok: false, error: 'Raumcode nicht gefunden.' });
  }

  // Rejoining an existing seat (reload or after 30s bot takeover!)
  const existingHuman = room.humans.get(session.id);
  if (existingHuman && !existingHuman.explicitlyLeft) {
    session.roomCode = room.code;
    return res.json({ ok: true, roomCode: room.code, rejoined: true });
  }

  if (room.status !== 'lobby') {
    return res.status(409).json({
      ok: false,
      error: 'Dieses Spiel läuft bereits. Neue Spieler können nicht mehr beitreten.',
    });
  }

  const currentHumans = getLobbyHumans(room);
  if (currentHumans.length >= 8) {
    return res.status(409).json({ ok: false, error: 'Dieser Raum ist bereits voll (max. 8 Spieler).' });
  }

  // Leave previous room if any
  if (session.roomCode && session.roomCode !== room.code && rooms.has(session.roomCode)) {
    const oldRoom = rooms.get(session.roomCode);
    const oldHuman = oldRoom.humans.get(session.id);
    if (oldHuman) handleHumanDisconnect(oldRoom, oldHuman, true);
  }

  addHumanToRoom(room, session, playerName);
  // Trim bots if humans + bots would exceed 8 seats
  const humanCountNow = getLobbyHumans(room).length;
  const maxBotsNow = Math.max(0, 8 - humanCountNow);
  if (room.settings.botCount > maxBotsNow) {
    room.settings.botCount = maxBotsNow;
    room.settings.botSlotDifficulties = room.settings.botSlotDifficulties.slice(0, maxBotsNow);
  }

  broadcastRoomState(room);
  res.json({ ok: true, roomCode: room.code, rejoined: false });
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, rooms: rooms.size });
});

// Service worker must not be aggressively cached by HTTP headers
app.get('/sw.js', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(PUBLIC_DIR, 'sw.js'));
});

// Ensure session cookie is minted on root HTML visit too
app.get('/', (req, res) => {
  getOrCreateSession(req, res);
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.use(
  express.static(PUBLIC_DIR, {
    etag: true,
    maxAge: '1h',
    setHeaders: (res, filePath) => {
      if (/\.(js|css|html|json)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  })
);

// Fallback for direct room deep-links (e.g. /?room=ABCDE)
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ ok: false, error: 'Nicht gefunden' });
  }
  getOrCreateSession(req, res);
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// HTTP + WebSocket Server
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const roomCode = (url.searchParams.get('room') || '').trim().toUpperCase();
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies[SESSION_COOKIE];

  if (!sid || !sessions.has(sid)) {
    sendJson(ws, { type: 'error', code: 'NO_SESSION', message: 'Sitzung abgelaufen. Bitte Seite neu laden.' });
    ws.close(4001, 'No session');
    return;
  }

  const session = sessions.get(sid);
  session.lastSeen = Date.now();

  const room = rooms.get(roomCode);
  if (!room) {
    if (session.roomCode === roomCode) session.roomCode = null;
    sendJson(ws, { type: 'error', code: 'ROOM_NOT_FOUND', message: 'Dieser Raum existiert nicht mehr.' });
    ws.close(4004, 'Room not found');
    return;
  }

  const human = room.humans.get(session.id);
  if (!human || human.explicitlyLeft) {
    sendJson(ws, { type: 'error', code: 'NOT_IN_ROOM', message: 'Du bist kein Mitglied dieses Raums.' });
    ws.close(4003, 'Not in room');
    return;
  }

  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  handleHumanReconnect(room, human, ws);

  ws.on('message', (rawBuf) => {
    session.lastSeen = Date.now();
    let msg;
    try {
      msg = JSON.parse(rawBuf.toString('utf8'));
    } catch {
      return;
    }

    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'ping') {
      sendJson(ws, { type: 'pong', serverTime: Date.now() });
      return;
    }

    if (msg.type === 'leave_room') {
      handleHumanDisconnect(room, human, true);
      try {
        ws.close(1000, 'Verlassen');
      } catch {}
      return;
    }

    if (msg.type === 'update_settings') {
      if (room.status !== 'lobby') return;
      if (human.sessionId !== room.hostSessionId) {
        sendJson(ws, { type: 'error', message: 'Nur der Host kann Einstellungen ändern.' });
        return;
      }

      const s = msg.settings || {};
      const humanCount = getLobbyHumans(room).length;
      const maxBots = Math.max(0, 8 - humanCount);

      if (s.botCount !== undefined) {
        room.settings.botCount = Math.max(0, Math.min(maxBots, Math.round(Number(s.botCount) || 0)));
      } else if (s.totalPlayers !== undefined) {
        const desiredTotal = Math.max(humanCount, Math.min(8, Math.round(Number(s.totalPlayers) || humanCount)));
        room.settings.botCount = Math.max(0, Math.min(maxBots, desiredTotal - humanCount));
      }
      if (Array.isArray(s.botSlotDifficulties)) {
        room.settings.botSlotDifficulties = s.botSlotDifficulties
          .slice(0, maxBots)
          .map(normalizeDifficulty);
      }
      while (room.settings.botSlotDifficulties.length < room.settings.botCount) {
        room.settings.botSlotDifficulties.push('medium');
      }
      room.settings.botSlotDifficulties = room.settings.botSlotDifficulties.slice(0, room.settings.botCount);
      room.settings.totalPlayers = Math.max(2, humanCount + room.settings.botCount);

      if (s.endMode === 'points' || s.endMode === 'rounds') {
        room.settings.endMode = s.endMode;
      }
      if (s.targetPoints !== undefined) {
        room.settings.targetPoints = Math.max(
          50,
          Math.min(200, Math.round(Number(s.targetPoints) || 100))
        );
      }
      if (s.targetRounds !== undefined) {
        room.settings.targetRounds = Math.max(
          1,
          Math.min(15, Math.round(Number(s.targetRounds) || 5))
        );
      }
      if (s.turnTimerSeconds !== undefined) {
        const secs = Math.round(Number(s.turnTimerSeconds) || 0);
        room.settings.turnTimerSeconds = secs <= 0 ? 0 : Math.max(10, Math.min(90, secs));
      }
      if (s.replacementBotDifficulty !== undefined) {
        room.settings.replacementBotDifficulty = normalizeDifficulty(s.replacementBotDifficulty);
      }

      broadcastRoomState(room);
      return;
    }

    if (msg.type === 'start_game') {
      // From the lobby, or as a direct rematch once the game is over
      if (room.status !== 'lobby' && room.game?.phase !== PHASES.GAME_OVER) return;
      if (human.sessionId !== room.hostSessionId) {
        sendJson(ws, { type: 'error', message: 'Nur der Host kann das Spiel starten.' });
        return;
      }
      const res = startMultiplayerGame(room);
      if (!res.ok) {
        sendJson(ws, { type: 'error', message: res.error });
      }
      return;
    }

    if (msg.type === 'game_action') {
      if (room.status !== 'playing' || !room.game) return;
      if (human.botTakeover) {
        sendJson(ws, { type: 'error', message: 'Ein Bot steuert aktuell deinen Platz.' });
        return;
      }

      const action = msg.action || {};
      const result = applyAction(room.game, human.playerId, action, secureRandom);
      if (!result.ok) {
        sendJson(ws, { type: 'error', message: result.error });
        return;
      }

      broadcastRoomState(room);
      scheduleGameAutomation(room);
      return;
    }

    if (msg.type === 'next_round') {
      if (room.status !== 'playing' || !room.game) return;
      if (room.game.phase !== PHASES.ROUND_OVER) return;

      // Host can immediately start next round, or all connected humans ready up
      if (human.sessionId === room.hostSessionId) {
        room.roundReadySessions.clear();
        startNewRound(room.game, secureRandom);
        broadcastRoomState(room);
        scheduleGameAutomation(room);
      } else {
        room.roundReadySessions.add(human.sessionId);
        const connected = getConnectedHumans(room);
        if (connected.every((h) => room.roundReadySessions.has(h.sessionId))) {
          room.roundReadySessions.clear();
          startNewRound(room.game, secureRandom);
          broadcastRoomState(room);
          scheduleGameAutomation(room);
        } else {
          broadcastRoomState(room);
        }
      }
      return;
    }

    if (msg.type === 'return_to_lobby') {
      if (room.status !== 'playing') return;
      if (human.sessionId !== room.hostSessionId) {
        sendJson(ws, { type: 'error', message: 'Nur der Host kann zurück in die Lobby wechseln.' });
        return;
      }
      clearRoomTimers(room);
      room.status = 'lobby';
      room.game = null;
      room.roundReadySessions.clear();

      // Players who left are gone, disconnected ones get a fresh 30s to come back
      for (const [sidKey, h] of room.humans.entries()) {
        h.botTakeover = false;
        if (h.explicitlyLeft) {
          room.humans.delete(sidKey);
        } else if (!h.connected) {
          startRejoinGrace(room, h);
        }
      }
      reassignHostIfNeeded(room);
      if (!closeRoomIfEmpty(room)) {
        broadcastRoomState(room);
      }
    }
  });

  ws.on('close', () => {
    // Only trigger disconnect if this socket is still the active socket for this human
    if (human.ws === ws && !human.explicitlyLeft) {
      handleHumanDisconnect(room, human, false);
    }
  });

  ws.on('error', () => {
    if (human.ws === ws && !human.explicitlyLeft) {
      handleHumanDisconnect(room, human, false);
    }
  });
});

// WebSocket keepalive heartbeat (important for Cloud Run & mobile networks)
const heartbeatInterval = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch {}
  }

  // Sweep stale sessions older than 7 days with no active room
  const now = Date.now();
  for (const [sid, sess] of sessions.entries()) {
    if (!sess.roomCode && now - sess.lastSeen > 7 * 24 * 60 * 60 * 1000) {
      sessions.delete(sid);
    }
  }
}, 25_000);

wss.on('close', () => {
  clearInterval(heartbeatInterval);
});

server.listen(PORT, HOST, () => {
  console.log(`Skyjo server running at http://localhost:${PORT}`);
});
