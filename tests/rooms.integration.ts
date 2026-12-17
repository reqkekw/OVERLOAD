import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { test } from 'node:test';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import type { Reply, Request, RoomView, Snapshot } from '../shared/protocol.ts';

function onceMatching<T>(socket: Socket, event: string, match: (value: T) => boolean): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, listener);
      reject(new Error('Нет события ' + event));
    }, 3500);
    function listener(value: T) {
      if (!match(value)) return;
      clearTimeout(timer);
      socket.off(event, listener);
      resolve(value);
    }
    socket.on(event, listener);
  });
}

test('две сессии, готовность, ничья, реванш, смена владельца и лобби', { timeout: 15000 }, async t => {
  const backend = spawn(process.execPath, ['--input-type=module', '-e',
    "const { RULES } = await import('./shared/world.ts'); RULES.matchTime = 1.2; await import('./server/index.ts');"],
  { env: { ...process.env, PORT: '0' } });
  t.after(() => backend.kill());
  const port = await new Promise<string>((resolve, reject) => {
    let stdout = '';
    backend.stdout.setEncoding('utf8').on('data', chunk => {
      stdout += chunk;
      const match = /OVERLOAD http:\/\/localhost:(\d+)/.exec(stdout);
      if (match) resolve(match[1]);
    });
    backend.stderr.on('data', chunk => reject(new Error(String(chunk))));
    backend.on('error', reject);
  });
  const pair = ['a', 'b'].map(() => io('http://127.0.0.1:' + port, { transports: ['websocket'], reconnection: false }));
  const [a, b] = pair;
  t.after(() => pair.forEach(client => client.disconnect()));
  await Promise.all(pair.map(socket => onceMatching(socket, 'connect', () => true)));
  const action = async (socket: Socket, request: Request) =>
    await socket.timeout(2500).emitWithAck('action', request) as Parameters<Reply>[0];

  const created = onceMatching<RoomView>(a, 'room', r => r.members.length === 1);
  assert.equal((await action(a, { action: 'create', name: 'Лис' })).ok, true);
  const { code } = await created;
  assert.equal((await action(b, { action: 'join', name: 'Вега', code })).ok, true);
  await wait(175);
  assert.equal((await action(a, { action: 'start' })).ok, false);
  assert.equal((await action(b, { action: 'ready' })).ok, true);
  await wait(175);
  const finish = onceMatching<Snapshot>(b, 'snapshot', s => Boolean(s.result));
  assert.equal((await action(a, { action: 'start' })).ok, true);
  assert.deepEqual((await finish).result, { winner: null });
  const restarted = onceMatching<RoomView>(b, 'room', r => r.phase === 'match');
  assert.equal((await action(a, { action: 'rematch' })).ok, true);
  await restarted;
  const newOwner = onceMatching<RoomView>(b, 'room', r => r.owner === b.id && r.phase === 'results');
  a.disconnect();
  assert.equal((await newOwner).members.length, 1);
  assert.equal((await action(b, { action: 'lobby' })).ok, true);
});
