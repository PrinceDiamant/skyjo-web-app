// Unnamed players must be unique "Spieler N" for others, never "Du"
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';

const PORT = 18099;
const BASE = `http://127.0.0.1:${PORT}`;
const server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(PORT) } });

const post = async (path, name, cookie = '') => {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ name }),
  });
  return { data: await res.json(), cookie: res.headers.get('set-cookie').split(';')[0] };
};

try {
  await new Promise((resolve, reject) => {
    server.stdout.once('data', resolve);
    server.once('exit', () => reject(new Error('server did not start')));
  });

  const host = await post('/api/rooms', 'Du');
  const code = host.data.roomCode;
  const anna = await post(`/api/rooms/${code}/join`, 'Anna');
  await post(`/api/rooms/${code}/join`, '');
  const readNames = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?room=${code}`, { headers: { cookie: host.cookie } });
    const msg = await new Promise((resolve, reject) => {
      ws.once('message', (raw) => resolve(JSON.parse(raw)));
      ws.once('error', reject);
    });
    ws.terminate();
    return msg.lobby.slots.map((s) => s.name);
  };
  assert.deepEqual(await readNames(), ['Spieler 1', 'Anna', 'Spieler 2']);

  // Clearing a name gives a placeholder again, and the session never stores the placeholder
  const cleared = await post('/api/session/name', 'du', anna.cookie);
  assert.equal(cleared.data.name, 'Spieler');
  assert.deepEqual(await readNames(), ['Spieler 1', 'Spieler 3', 'Spieler 2']);
  console.log('✓ Multiplayer placeholder names verified');
} finally {
  server.kill();
}
