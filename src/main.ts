import { Music } from './music.ts';
import Phaser from 'phaser';
import { io } from 'socket.io-client';
import { Arena } from './arena.ts';
import { idle } from '../shared/protocol.ts';
import type { Action, MatchEvent, PlayerView, RoomView, Snapshot } from '../shared/protocol.ts';
import { RULES, stage, unproject } from '../shared/world.ts';
import './style.css';

function element<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}
const screen = element('screen');
const hud = element('hud');
const score = element('score');
const notice = element('notice');
const settings = element<HTMLDialogElement>('settings');
const volume = element<HTMLInputElement>('volume');
const quality = element<HTMLSelectElement>('quality');
const fps = element<HTMLSelectElement>('fps');
const arena = new Arena();
volume.value = localStorage.getItem('overload-volume') ?? '0.25';
quality.value = localStorage.getItem('overload-quality') === 'low' ? 'low' : 'high';
fps.value = localStorage.getItem('overload-fps') === '30' ? '30' : '60';
arena.quality = quality.value;
arena.frames = Number(fps.value);
new Phaser.Game({
  type: Phaser.AUTO, parent: 'canvas', transparent: true, antialias: true,
  width: 1900, height: 1160, scene: arena,
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  disableContextMenu: true
});

const socket = io({ reconnectionDelayMax: 2500 });
let room: RoomView | undefined;
let snapshot: Snapshot | undefined;
let network = false;
let nickname = localStorage.getItem('overload-nick') ?? '';
let audio: AudioContext | undefined;
const musicLevel = element<HTMLInputElement>('music');
const musicButton = element<HTMLButtonElement>('toggle-music');
musicLevel.value = localStorage.getItem('overload-music') ?? '0.3';
let music: Music | undefined;
let lastSound = 0;
function updateMusic() {
  const requested = Number(musicLevel.value);
  const combatLimit = Number(volume.value) * 1.15;
  const level = isMatch() && combatLimit > 0 ? Math.min(requested, combatLimit) : requested;
  music?.update(isMatch(), document.hidden ? 0 : level);
  musicButton.textContent = music && Number(musicLevel.value) ? '♫ Выключить музыку' : '♫ Включить музыку';
}
let notificationTimer = 0;
let fire = false;
let aim = 0;
const held = new Set<string>();

const safe = (value: string) => value.replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const hex = (color: number) => '#' + color.toString(16).padStart(6, '0');
const isMatch = () => room?.phase === 'match';
const own = () => snapshot?.players.find(p => p.id === socket.id);

function say(message: string) {
  notice.textContent = message;
  clearTimeout(notificationTimer);
  notificationTimer = window.setTimeout(() => { notice.textContent = ''; }, 4500);
}

function enableAudio() {
  audio ??= new AudioContext();
  music ??= new Music(audio);
  updateMusic();
  if (audio.state === 'suspended') void audio.resume().catch(() => undefined);
}
musicButton.addEventListener('click', () => {
  if (music && Number(musicLevel.value)) {
    localStorage.setItem('last-music', musicLevel.value);
    musicLevel.value = '0';
  } else if (!Number(musicLevel.value)) {
    musicLevel.value = localStorage.getItem('last-music') || '0.3';
  }
  localStorage.setItem('overload-music', musicLevel.value);
  enableAudio();
});
musicLevel.addEventListener('input', () => {
  localStorage.setItem('overload-music', musicLevel.value);
  enableAudio();
});
document.addEventListener('visibilitychange', updateMusic);
document.addEventListener('pointerdown', event => {
  if (event.target !== musicButton) enableAudio();
}, { once: true });

const sounds: Record<MatchEvent['kind'], [number, number, number, OscillatorType]> = {
  kill: [520, 1040, 0.26, 'sine'], shot: [320, 95, 0.085, 'sawtooth'], hit: [140, 78, 0.12, 'triangle'], dash: [160, 400, 0.13, 'triangle'],
  cool: [620, 250, 0.19, 'sine'], blast: [95, 38, 0.46, 'sawtooth'], spawn: [180, 680, 0.22, 'sine'],
  pickup: [480, 850, 0.17, 'triangle'], death: [220, 48, 0.24, 'triangle']
};
function play(event: MatchEvent) {
  if (!audio || audio.state !== 'running' || Number(volume.value) <= 0 ||
      (event.player !== socket.id && event.kind !== 'blast')) return;
  const now = audio.currentTime;
  if (event.kind === 'shot' && now - lastSound < 0.06) return;
  if (event.kind === 'shot') lastSound = now;
  if (event.kind === 'shot' || event.kind === 'blast') music?.soften(0.2);
  if (event.kind === 'kill' || event.kind === 'death') music?.soften(0.65);
  const [from, to, duration, type] = sounds[event.kind];
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(from, now);
  oscillator.frequency.exponentialRampToValueAtTime(to, now + duration);
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.exponentialRampToValueAtTime(0.19 * Number(volume.value) + 0.002, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
  oscillator.connect(gain).connect(audio.destination);
  oscillator.start(now);
  oscillator.stop(now + duration);
}

function menu() {
  if (network) return `
    <article class="card menu network-card">
      <button class="back quiet" data-ui="home">‹ Главное меню</button>
      <p class="eyebrow"><i></i> Локальная сеть</p><h1>Сетевая игра</h1>
      <label for="nick">Имя пилота</label><input id="nick" maxlength="20" placeholder="Пилот" value="${safe(nickname)}">
      <button class="primary" data-action="create">Создать комнату</button>
      <form id="join-form"><label for="room-code">Код комнаты</label><div class="join">
      <input id="room-code" maxlength="5" autocomplete="off" placeholder="A1B2C" required><button data-action="join">Войти</button></div></form>
    </article>`;
  return `
    <article class="card menu">
      <p class="eyebrow"><i></i> Каждый за себя</p>
      <h1>OVER<span>LOAD</span></h1>
      <p class="lead">С нагревом робот движется быстрее и стреляет сильнее. Успей охладить реактор клавишей Q. На 100% до взрыва останется секунда.</p>
      <div class="menu-actions"><button class="primary" data-action="solo">Одиночная игра<small>С тремя ботами</small></button><button data-ui="network">Игра по сети<small>С друзьями по локальной сети</small></button></div>
      <div class="match-facts"><span><strong>05:00</strong>Время матча</span><span><strong>15</strong>Убийств до победы</span><span><strong>2–8</strong>Участников</span></div>
    </article>
    <div class="arena-title"><span>REACTOR CORE</span><strong>Подвижные стены</strong>
      <div>Жёлтая разметка предупреждает о новой стене за 3 секунды.</div></div>`;
}

function lobby(r: RoomView) {
  const owner = socket.id === r.owner;
  const player = r.members.find(m => m.id === socket.id);
  const memberRows = r.members.map(m =>
    `<li><span><i style="--marker:${hex(m.color)}"></i>${safe(m.name)}</span><small>${m.bot ? 'Бот' : m.id === r.owner ? 'Владелец' : m.ready ? 'Готов' : 'Ожидание'}</small></li>`).join('');
  const canStart = r.members.length >= 2 && r.members.every(m => m.id === r.owner || m.ready);
  return `
    <article class="card menu lobby-card">
      <p class="eyebrow"><i></i> REACTOR CORE</p><h1>Лобби</h1>
      <div class="room-code"><span>Код комнаты</span><strong>${r.code}</strong></div>
      <div class="roster-head"><span>Участники</span><span>${r.members.length} / ${RULES.maxPlayers}</span></div>
      <ul class="roster">${memberRows}</ul>
      ${owner ? `<div class="side-actions">
        <button data-action="bot" ${r.members.length >= RULES.maxPlayers ? 'disabled' : ''}>Добавить бота</button>
        <button data-action="removeBot" ${r.members.some(m => m.bot) ? '' : 'disabled'}>Убрать бота</button></div>
        <button class="primary" data-action="start" ${canStart ? '' : 'disabled'}>Начать матч</button>
        <p class="muted">${canStart ? 'Все участники готовы.' : 'Для старта нужны двое. Другие игроки должны подтвердить готовность.'}</p>`
        : `<button class="primary" data-action="ready">${player?.ready ? 'Отменить готовность' : 'Я готов'}</button>`}
      <button class="quiet" data-action="leave">Выйти из комнаты</button>
    </article>`;
}

function table(players: PlayerView[]) {
  const rows = [...players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  return `<table><thead><tr><th>Пилот</th><th>Убийства</th><th>Смерти</th><th>Урон</th><th>Перегрузки</th></tr></thead>
    <tbody>${rows.map(p => `<tr ${p.id === socket.id ? 'class="you"' : ''}>
    <td><i style="--marker:${hex(p.color)}"></i>${safe(p.name)}</td><td>${p.kills}</td><td>${p.deaths}</td>
    <td>${Math.round(p.damage)}</td><td>${p.overloads}</td></tr>`).join('')}</tbody></table>`;
}

function results(r: RoomView, s: Snapshot) {
  const winner = s.players.find(p => p.id === s.result?.winner);
  const owner = socket.id === r.owner;
  return `<article class="card result-card">
    <p class="eyebrow"><i></i> Матч завершён</p><h1>${winner ? 'Победитель — ' + safe(winner.name) : 'Ничья'}</h1>
    ${table(s.players)}
    <div class="side-actions">${owner ? `<button class="primary" data-action="rematch" ${r.members.length < 2 ? 'disabled' : ''}>Реванш</button>
    <button data-action="lobby">В лобби</button>` : '<span class="muted">Ожидание решения владельца</span>'}
    <button class="quiet" data-action="leave">Выйти</button></div></article>`;
}

function render() {
  const playing = isMatch();
  updateMusic();
  document.body.classList.toggle('playing', playing);
  screen.hidden = playing;
  hud.hidden = !playing;
  if (!playing) {
    score.hidden = true;
    screen.innerHTML = room?.phase === 'results' && snapshot ? results(room, snapshot) : room ? lobby(room) : menu();
  }
}

function renderHud(s: Snapshot) {
  const p = own();
  if (!p || !isMatch()) return;
  const heatLabel = { COLD: 'Низкий', WARM: 'Средний', HOT: 'Высокий', CRITICAL: 'Критический', OVERLOAD: 'Перегрузка' }[stage(p.heat).name];
  const clock = Math.ceil(s.time);
  const highest = Math.max(0, ...s.players.map(row => row.kills));
  const cooldown = (n: number) => n > 0 ? Math.ceil(n) + ' с' : 'Готово';
  if (!hud.firstElementChild) {
    hud.innerHTML = '<div class="hud-content"></div><button class="quiet exit" data-action="leave">Выйти</button>';
  }
  hud.firstElementChild!.innerHTML = `
    <div class="hud-top"><div class="time">${Math.floor(clock / 60)}:${String(clock % 60).padStart(2, '0')}</div>
    <div class="tally"><span>Убийства <strong>${p.kills}</strong></span><span>Лидер <strong>${highest}</strong></span><span>Цель <strong>${RULES.killLimit}</strong></span></div></div>
    ${p.overload ? `<div class="danger">ПЕРЕГРУЗКА <strong>${p.overload.toFixed(1)} с</strong></div>` :
      p.hp <= 0 ? `<div class="danger respawn">Возрождение через <strong>${Math.ceil(p.dead)} с</strong></div>` : ''}
    ${s.warning.length ? '<div class="wall-alert">На жёлтых участках поднимутся стены</div>' : ''}
    <div class="hud-bottom"><div class="status-group">
      <div class="meter"><div><span>Здоровье</span><strong>${Math.ceil(p.hp)} / ${RULES.hp}</strong></div>
      <div class="bar"><span style="--fill:${p.hp / RULES.hp * 100}%;--color:#63ecaa"></span></div></div>
      <div class="meter"><div><span>Нагрев · ${heatLabel}</span><strong>${Math.floor(p.heat)}%</strong></div>
      <div class="bar"><span style="--fill:${p.heat}%;--color:${p.heat >= 85 ? "#ff5058" : "#ffac54"}"></span></div></div></div>
    <div class="status-group cooldowns"><div><kbd>Q</kbd><span>Охлаждение<strong>${cooldown(p.coolLeft)}</strong></span></div>
    <div><kbd>SPACE</kbd><span>Рывок<strong>${cooldown(p.dashLeft)}</strong></span></div>
    </div></div>`;
  score.hidden = !held.has('Tab') || settings.open;
  if (!score.hidden) score.innerHTML = '<div class="card score-card"><h2>Счёт матча</h2>' + table(s.players) + '</div>';
}

function action(command: Action) {
  enableAudio();
  if (!socket.connected) return say('Подключение к серверу ещё не установлено.');
  const nameInput = element<HTMLInputElement>('nick');
  if (nameInput) {
    nickname = nameInput.value.trim();
    localStorage.setItem('overload-nick', nickname);
  }
  const code = element<HTMLInputElement>('room-code')?.value;
  if (command === 'join' && !code?.trim()) return say('Введите код комнаты.');
  socket.timeout(4000).emit('action', { action: command, name: nickname, code },
    (error: Error | null, reply?: { ok: boolean; error?: string }) => {
      if (error || !reply?.ok) return say(reply?.error ?? 'Сервер не ответил.');
      if (command === 'leave') {
        room = undefined;
        snapshot = undefined;
        arena.receive();
        render();
      }
    });
}

socket.on('connect', () => {
  arena.own = socket.id;
  element('connection').textContent = 'Сервер подключён';
  document.body.classList.add('online');
});
socket.on('disconnect', () => {
  room = undefined;
  snapshot = undefined;
  arena.receive();
  document.body.classList.remove('online');
  element('connection').textContent = 'Связь с сервером потеряна';
  render();
});
socket.on('room', (state: RoomView) => {
  const start = room?.phase !== 'match' && state.phase === 'match';
  room = state;
  if (start || state.phase === 'lobby') {
    snapshot = undefined;
    arena.receive();
  }
  render();
});
socket.on('snapshot', (state: Snapshot) => {
  snapshot = state;
  arena.receive(state);
  state.events.forEach(play);
  renderHud(state);
});

document.addEventListener('submit', event => {
  if ((event.target as HTMLElement).id !== 'join-form') return;
  event.preventDefault();
  action('join');
});
document.addEventListener('click', event => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
  if (!button) return;
  if (button.dataset.action) {
    event.preventDefault();
    action(button.dataset.action as Action);
  }
  if (button.dataset.ui) {
    network = button.dataset.ui === 'network';
    render();
    if (network) element('nick').focus();
  }
});

function reset() {
  fire = false;
  held.clear();
  score.hidden = true;
  if (isMatch() && socket.connected) socket.volatile.emit('input', idle(aim));
}
function openSettings() {
  reset();
  element('fps-reading').textContent = arena.measuredFps
    ? 'Отрисовка сцены: ' + arena.measuredFps + ' FPS' : 'Измерение отрисовки…';
  settings.showModal();
}
element('open-settings').addEventListener('click', openSettings);
volume.addEventListener('input', () => {
  enableAudio();
  localStorage.setItem('overload-volume', volume.value);
});
quality.addEventListener('change', () => {
  arena.quality = quality.value;
  localStorage.setItem('overload-quality', quality.value);
});
fps.addEventListener('change', () => {
  arena.frames = Number(fps.value);
  localStorage.setItem('overload-fps', fps.value);
});
document.addEventListener('keydown', event => {
  if (!isMatch() || settings.open || ['INPUT', 'SELECT', 'TEXTAREA'].includes((event.target as HTMLElement).tagName)) return;
  if (event.code === 'Escape') {
    event.preventDefault();
    openSettings();
    return;
  }
  if (['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.code)) event.preventDefault();
  held.add(event.code);
});
document.addEventListener('keyup', event => {
  held.delete(event.code);
  if (event.code === 'Tab') score.hidden = true;
});
window.addEventListener('blur', reset);
document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); });
element('canvas').addEventListener('pointerdown', event => {
  if (event.button !== 0 || !isMatch() || settings.open) return;
  enableAudio();
  fire = true;
});
window.addEventListener('pointerup', () => { fire = false; });
window.addEventListener('pointercancel', reset);

setInterval(() => {
  if (!isMatch() || !socket.connected) return;
  if (settings.open || document.hidden) { socket.volatile.emit('input', idle(aim)); return; }
  const cursor = arena.cursor();
  const p = own();
  if (cursor && p) aim = Math.atan2(cursor.y - p.y, cursor.x - p.x);
  const key = (...codes: string[]) => Number(codes.some(code => held.has(code)));
  const x = key('KeyD', 'ArrowRight') - key('KeyA', 'ArrowLeft');
  const y = key('KeyS', 'ArrowDown') - key('KeyW', 'ArrowUp');
  const world = unproject({ x, y });
  const length = Math.hypot(world.x, world.y) || 1;
  socket.volatile.emit('input', { mx: world.x / length, my: world.y / length, aim, fire,
    cool: held.has('KeyQ'), dash: held.has('Space') });
}, 32);

render();
