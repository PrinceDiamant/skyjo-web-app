// After a multiplayer game everybody stays in the room: direct rematch or back to the lobby
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';

const PORT = 18098;
const BASE = `http://127.0.0.1:${PORT}`;
const server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(PORT) } });

const post = async (path, name) => {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  return { data: await res.json(), cookie: res.headers.get('set-cookie').split(';')[0] };
};

// Client that plays the simplest legal move whenever `autoplay` is on
function connect(code, cookie) {
  const c = { state: null, autoplay: true, waiters: [] };
  c.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?room=${code}`, { headers: { cookie } });
  c.send = (msg) => c.ws.send(JSON.stringify(msg));
  c.until = (check) =>
    new Promise((resolve, reject) => {
      if (c.state && check(c.state)) return resolve(c.state);
      const timer = setTimeout(() => reject(new Error(`timeout: ${check}`)), 8000);
      c.waiters.push({ check, resolve: (s) => (clearTimeout(timer), resolve(s)) });
    });
  c.ws.on('message', (raw) => {
    const msg = JSON.parse(raw);
    if (msg.type !== 'room_state') return;
    c.state = msg;
    c.waiters = c.waiters.filter((w) => !(w.check(msg) && (w.resolve(msg), true)));
    const g = msg.game;
    if (!g || !c.autoplay) return;
    const me = g.players.find((p) => p.id === msg.myPlayerId);
    const cellIndex = me.board.findIndex((cell) => !cell.revealed && !cell.removed);
    const act = (action) => c.send({ type: 'game_action', action });
    if (g.phase === 'setup_flip') {
      if (me.setupFlipsDone < 2) act({ type: 'setup_flip', cellIndex });
    } else if (g.activePlayerId === me.id) {
      if (g.phase === 'choose_draw') act({ type: 'draw_deck' });
      if (g.phase === 'decide_drawn') act({ type: 'discard_drawn' });
      if (g.phase === 'must_flip') act({ type: 'flip_card', cellIndex });
    }
  });
  return c;
}
const isOver = (s) => s.game?.phase === 'game_over';

try {
  await new Promise((resolve, reject) => {
    server.stdout.once('data', resolve);
    server.once('exit', () => reject(new Error('server did not start')));
  });

  const hostSession = await post('/api/rooms', 'Host');
  const code = hostSession.data.roomCode;
  const guestSession = await post(`/api/rooms/${code}/join`, 'Gast');
  const host = connect(code, hostSession.cookie);
  let guest = connect(code, guestSession.cookie);
  await host.until((s) => s.lobby.connectedHumanCount === 2);
  host.send({ type: 'update_settings', settings: { endMode: 'rounds', targetRounds: 1 } });
  host.send({ type: 'start_game' });
  await Promise.all([host.until(isOver), guest.until(isOver)]);

  // Only the host can start the rematch; everyone starts at zero
  host.autoplay = guest.autoplay = false;
  guest.send({ type: 'start_game' });
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(isOver(guest.state));
  host.autoplay = guest.autoplay = true;
  host.send({ type: 'start_game' });
  const fresh = await guest.until((s) => s.game?.phase === 'setup_flip');
  assert.equal(fresh.game.players.length, 2);
  assert.ok(fresh.game.players.every((p) => p.totalScore === 0));
  await host.until(isOver);

  // A disconnected guest keeps the seat when the host goes back to the lobby
  guest.ws.terminate();
  await host.until((s) => s.lobby.connectedHumanCount === 1);
  host.send({ type: 'return_to_lobby' });
  const lobby = await host.until((s) => s.status === 'lobby');
  assert.equal(lobby.lobby.slots.length, 2);
  assert.ok(lobby.lobby.slots[1].rejoinDeadline > Date.now());
  guest = connect(code, guestSession.cookie);
  await host.until((s) => s.lobby.canStart);
  console.log('✓ Multiplayer rematch & return to lobby verified');
} finally {
  server.kill();
}
process.exit();
