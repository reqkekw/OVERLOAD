import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomInt } from 'node:crypto';
import { Server } from 'socket.io';
import { clamp, PALETTE, RULES } from '../shared/world.ts';
import { idle } from '../shared/protocol.ts';
import type { Input, Member, Reply, Request, RoomView } from '../shared/protocol.ts';
import { Match } from './match.ts';

type Room = { code: string; owner: string; solo: boolean; members: Map<string, Member>; match?: Match };
const rooms = new Map<string, Room>();
const active = new Map<string, Room>();
const lastInput = new Map<string, number>();
const configuredPort = process.env.PORT || undefined;
const port = Number(configuredPort ?? 8080);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error('PORT должен быть целым числом от 0 до 65535.');
  process.exit(1);
}
const root = fileURLToPath(new URL('../dist', import.meta.url)).replace(/[\\/]$/, '');
const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8'
};
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
      return;
    }
    const path = resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!path.startsWith(root + sep) || !(await stat(path)).isFile()) throw new Error('not found');
    res.writeHead(200, { 'Content-Type': contentTypes[extname(path)] ?? 'application/octet-stream' });
    const stream = createReadStream(path);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Файл недоступен. Для запуска клиента выполните npm run build.');
  }
});
const io = new Server(server, { maxHttpBufferSize: 2048 });

function state(room: Room): RoomView {
  return {
    code: room.code, owner: room.owner, solo: room.solo, members: [...room.members.values()],
    phase: room.match ? (room.match.result ? 'results' : 'match') : 'lobby'
  };
}
const publish = (room: Room) => io.to(room.code).emit('room', state(room));

function leave(id: string) {
  const room = active.get(id);
  lastInput.delete(id);
  if (!room) return;
  active.delete(id);
  io.sockets.sockets.get(id)?.leave(room.code);
  room.members.delete(id);
  if (room.match && !room.match.result) room.match.remove(id);
  const humans = [...room.members.values()].filter(m => !m.bot);
  if (!humans.length) rooms.delete(room.code);
  else {
    if (room.owner === id) room.owner = humans[0].id;
    if (room.match?.result) io.to(room.code).emit('snapshot', room.match.snapshot());
    publish(room);
  }
}

function add(room: Room, id: string, name: string, bot: boolean) {
  const color = PALETTE.find(color => ![...room.members.values()].some(m => m.color === color)) ?? PALETTE[0];
  room.members.set(id, { id, name, bot, color, ready: bot });
  if (bot) return;
  active.set(id, room);
  io.sockets.sockets.get(id)?.join(room.code);
}

function addBot(room: Room) {
  let number = 1;
  while (room.members.has('bot-' + number)) number++;
  add(room, 'bot-' + number, 'Дрон ' + number, true);
}

function start(room: Room) {
  room.match = new Match(room.members.values());
  for (const id of room.members.keys()) lastInput.delete(id);
  publish(room);
  io.to(room.code).emit('snapshot', room.match.snapshot());
}

function command(id: string, data: Request) {
  const room = active.get(id);
  const name = typeof data.name === 'string' ? data.name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 20) : '';
  if (data.action === 'create' || data.action === 'solo') {
    if (rooms.size >= 100) throw new Error('На сервере достигнут лимит комнат.');
    leave(id);
    let code: string;
    do { code = randomInt(36 ** 5).toString(36).toUpperCase().padStart(5, '0'); } while (rooms.has(code));
    const created: Room = { code, owner: id, solo: data.action === 'solo', members: new Map() };
    rooms.set(code, created);
    add(created, id, name || 'Пилот', false);
    if (created.solo) {
      for (let i = 0; i < 3; i++) addBot(created);
      start(created);
    } else publish(created);
    return;
  }
  if (data.action === 'join') {
    const target = typeof data.code === 'string' ? rooms.get(data.code.trim().toUpperCase()) : undefined;
    if (!target || target.solo) throw new Error('Комната с таким кодом недоступна.');
    if (target === room) return publish(target);
    if (target.match || target.members.size >= RULES.maxPlayers) throw new Error('Матч уже идёт или комната заполнена.');
    leave(id);
    add(target, id, name || 'Пилот', false);
    publish(target);
    return;
  }
  if (!room) throw new Error('Сначала войдите в комнату.');
  if (data.action === 'leave') return leave(id);
  if (data.action === 'ready' && !room.match) {
    const member = room.members.get(id)!;
    member.ready = !member.ready;
    return publish(room);
  }
  if (room.owner !== id) throw new Error('Это действие доступно владельцу.');
  if (data.action === 'bot' && !room.match && room.members.size < RULES.maxPlayers) {
    addBot(room);
    return publish(room);
  }
  if (data.action === 'removeBot' && !room.match) {
    const bot = [...room.members.values()].reverse().find(m => m.bot);
    if (bot) room.members.delete(bot.id);
    return publish(room);
  }
  if (data.action === 'start' && !room.match) {
    if (room.members.size < 2) throw new Error('Для старта нужны хотя бы два участника.');
    if ([...room.members.values()].some(m => m.id !== id && !m.ready)) throw new Error('Дождитесь готовности участников.');
    return start(room);
  }
  if (data.action === 'rematch' && room.match?.result && room.members.size >= 2) return start(room);
  if (data.action === 'lobby' && room.match?.result) {
    room.match = undefined;
    for (const m of room.members.values()) m.ready = m.bot;
    return publish(room);
  }
  throw new Error('Действие сейчас недоступно.');
}

io.on('connection', socket => {
  let actionAt = Date.now();
  let actionBudget = 6;
  socket.on('action', (data: Request, reply: Reply) => {
    if (typeof reply !== 'function') return;
    const now = Date.now();
    actionBudget = Math.min(6, actionBudget + (now - actionAt) / 160);
    actionAt = now;
    if (actionBudget < 1) return reply({ ok: false, error: 'Подождите немного.' });
    actionBudget--;
    try {
      if (!data || typeof data !== 'object') throw new Error('Некорректная команда.');
      command(socket.id, data);
      reply({ ok: true });
    } catch (error) {
      reply({ ok: false, error: error instanceof Error ? error.message : 'Ошибка команды.' });
    }
  });
  socket.on('input', (input: Input) => {
    const room = active.get(socket.id);
    if (!room?.match || room.match.result || !input || typeof input !== 'object') return;
    const now = Date.now();
    if (now - (lastInput.get(socket.id) ?? 0) < 14) return;
    if (![input.mx, input.my, input.aim].every(Number.isFinite) ||
      ![input.fire, input.cool, input.dash].every(value => typeof value === 'boolean')) return;
    lastInput.set(socket.id, now);
    room.match.setInput(socket.id, {
      mx: clamp(input.mx, -1, 1), my: clamp(input.my, -1, 1), aim: input.aim % (Math.PI * 2),
      fire: input.fire, cool: input.cool, dash: input.dash
    });
  });
  socket.on('disconnect', () => leave(socket.id));
});

const dt = 1 / RULES.tickHz;
const interval = dt * 1000;
let next = performance.now() + interval;
let fraction = 0;
setInterval(() => {
  const now = performance.now();
  for (let n = 0; next <= now && n < 4; n++, next += interval) {
    fraction += RULES.snapshotHz;
    const send = fraction >= RULES.tickHz;
    if (send) fraction -= RULES.tickHz;
    for (const room of rooms.values()) {
      const match = room.match;
      if (!match || match.result) continue;
      for (const member of room.members.values()) {
        if (!member.bot && Date.now() - (lastInput.get(member.id) ?? 0) > 350) {
          match.setInput(member.id, idle(match.players.get(member.id)?.aim));
        }
      }
      match.tick(dt);
      if (send || match.result) io.to(room.code).emit('snapshot', match.snapshot());
      if (match.result) publish(room);
    }
  }
  if (next < now - interval) next = now + interval;
}, Math.floor(interval / 2));
let attemptedPort = port;
server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    if (configuredPort === undefined && attemptedPort < 8090) {
      console.log(`Порт ${attemptedPort} занят. Пробуем ${attemptedPort + 1}.`);
      server.listen(++attemptedPort, '0.0.0.0');
      return;
    }
    console.error(`Порт ${attemptedPort} занят. Укажите свободный порт в переменной PORT.`);
  } else {
    console.error(`Не удалось запустить сервер на порту ${attemptedPort}: ${error.message}`);
  }
  process.exit(1);
});
server.on('listening', () => {
  const address = server.address();
  const listeningPort = address && typeof address !== 'string' ? address.port : attemptedPort;
  console.log('OVERLOAD http://localhost:' + listeningPort);
  for (const info of Object.values(networkInterfaces()).flat()) {
    if (info?.family === 'IPv4' && !info.internal) console.log('LAN http://' + info.address + ':' + listeningPort);
  }
});
server.listen(attemptedPort, '0.0.0.0');
