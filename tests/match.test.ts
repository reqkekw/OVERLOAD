import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Match } from '../server/match.ts';
import { idle } from '../shared/protocol.ts';
import { GATES, blocks, PICKUPS, project, RULES as R, stage, unproject } from '../shared/world.ts';

const dt = 1 / R.tickHz;
function setup() {
  const match = new Match(['a', 'b'].map(id => ({ id, name: id, color: 0xffffff, bot: false, ready: true })));
  const a = match.players.get('a')!;
  const b = match.players.get('b')!;
  Object.assign(a, { x: 90, y: 120, shield: 0 });
  Object.assign(b, { x: 235, y: 120, shield: 0 });
  return { match, a, b };
}
function advance(m: Match, seconds: number) {
  for (let i = 0; i < Math.ceil(seconds / dt); i++) m.tick(dt);
}

test('границы стадий и обратимость изометрии', () => {
  assert.deepEqual([0, 29.99, 30, 59.99, 60, 84.99, 85, 99.99, 100].map(heat => stage(heat).name),
    ['COLD', 'COLD', 'WARM', 'WARM', 'HOT', 'HOT', 'CRITICAL', 'CRITICAL', 'OVERLOAD']);
  const from = { x: 537.25, y: 316.8 };
  const to = unproject(project(from));
  assert.ok(Math.hypot(to.x - from.x, to.y - from.y) < 1e-8);
});

test('урон фиксируется на момент выстрела; интервал ограничен', () => {
  const { match, a, b } = setup();
  a.heat = 59;
  a.shield = 1;
  match.setInput('a', { ...idle(), fire: true });
  match.tick(dt);
  assert.equal(a.shield, 0);
  assert.equal(a.heat, 67);
  advance(match, 0.17);
  assert.equal(b.hp, R.hp - R.damage * 1.15);
  assert.equal(a.heat, 67);
  advance(match, 0.15);
  assert.equal(a.heat, 75);
});

test('Q снижает нагрев один раз за перезарядку, затем включается пассивное охлаждение', () => {
  const { match, a } = setup();
  a.heat = 70;
  match.setInput('a', { ...idle(), cool: true });
  match.tick(dt);
  assert.equal(a.heat, 40);
  assert.equal(a.coolLeft, R.coolDelay);
  advance(match, 0.25);
  assert.equal(a.heat, 40);
  advance(match, 0.9);
  assert.ok(a.heat < 40 && a.heat > 0);
});

test('рывок и снаряд останавливаются у укрытия', () => {
  const { match, a, b } = setup();
  Object.assign(a, { x: 242, y: 246 });
  Object.assign(b, { x: 545, y: 246 });
  match.setInput('a', { ...idle(), mx: 1, dash: true, fire: true });
  advance(match, 0.32);
  assert.ok(a.x < 268 - R.radius && !blocks(a, R.radius));
  assert.ok(a.dashLeft > 3);
  assert.equal(b.hp, R.hp);
  assert.equal(match.bolts.length, 0);
});

test('необратимая перегрузка, урон рядом и возрождение', () => {
  const { match, a, b } = setup();
  b.x = 150;
  b.hp = 60;
  a.heat = 92;
  match.setInput('a', { ...idle(), fire: true });
  match.tick(dt);
  assert.equal(a.heat, 100);
  match.setInput('a', { ...idle(), cool: true });
  advance(match, 0.4);
  assert.equal(a.heat, 100);
  assert.equal(a.coolLeft, 0);
  advance(match, 0.7);
  assert.equal(a.deaths, 1);
  assert.equal(b.deaths, 1);
  assert.equal(a.kills, 1);
  assert.equal(a.overloads, 1);
  advance(match, 3.2);
  assert.equal(a.hp, 100);
  assert.equal(a.heat, 0);
  assert.ok(a.shield > 0);
});

test('аптечка и хладагент исчезают и появляются снова', () => {
  const { match, a } = setup();
  Object.assign(a, PICKUPS[0], { hp: 80 });
  match.tick(dt);
  assert.equal(a.hp, 100);
  assert.equal(match.snapshot().pickups[0], false);
  Object.assign(a, PICKUPS[2], { heat: 65 });
  match.tick(dt);
  assert.equal(a.heat, 30);
  advance(match, R.pickupDelay + dt);
  assert.ok(match.snapshot().pickups.every(Boolean));
});

test('лимит убийств, победа по времени и ничья', () => {
  const first = setup();
  first.a.kills = R.killLimit;
  first.match.tick(dt);
  assert.equal(first.match.result?.winner, 'a');
  const second = setup();
  second.match.time = dt;
  second.b.kills = 2;
  second.match.tick(dt);
  assert.equal(second.match.result?.winner, 'b');
  const third = setup();
  third.match.time = dt;
  third.match.tick(dt);
  assert.equal(third.match.result?.winner, null);
});

test('стены меняются после предупреждения и пропускают занятое место', () => {
  const { match, a } = setup();
  advance(match, R.wallPeriod - R.wallWarning + dt);
  const warning = match.snapshot().warning;
  assert.equal(new Set(warning).size, 3);
  const gate = GATES[warning[0]];
  a.x = gate.x + gate.w / 2;
  a.y = gate.y + gate.h / 2;
  advance(match, R.wallWarning);
  const active = match.snapshot();
  assert.equal(active.warning.length, 0);
  assert.deepEqual(active.gates, warning.slice(1));
  advance(match, R.wallPeriod);
  assert.ok(match.snapshot().gates.every(i => !active.gates.includes(i)));
});
