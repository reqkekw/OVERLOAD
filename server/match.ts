import { WALLS, GATES, blocks, clamp, clearPath, distance, PICKUPS, RULES as R, SPAWNS, stage } from '../shared/world.ts';
import type { Point } from '../shared/world.ts';
import { idle } from '../shared/protocol.ts';
import type { Input, MatchEvent, Member, PlayerView, Snapshot } from '../shared/protocol.ts';

type Fighter = PlayerView & {
  input: Input; shotLeft: number; sinceShot: number; slowed: number; dashing: number;
  dx: number; dy: number; botTimer: number;
};
type Bolt = Point & { id: number; color: number; owner: string; vx: number; vy: number; damage: number; life: number };
const towardZero = (time: number, dt: number) => Math.max(0, time - dt);

// A sparse navigation grid is shared by all bots. Each edge has walking clearance.
const nodes: Point[] = [];
for (let x = 70; x < R.width; x += 95) {
  for (let y = 70; y < R.height; y += 95) {
    if (!blocks({ x, y }, R.radius + 6)) nodes.push({ x, y });
  }
}
const links = nodes.map(a => nodes.flatMap((b, index) =>
  a !== b && distance(a, b) < 140 && clearPath(a, b, R.radius + 4) ? [index] : []));

function waypoint(from: Point, target: Point, walls: typeof WALLS): Point {
  if (clearPath(from, target, R.radius + 2, walls)) return target;
  const starts = nodes.map((node, id) => ({ node, id, d: distance(from, node) }))
    .filter(n => n.d > 16 && n.d < 205 && clearPath(from, n.node, R.radius + 2, walls)).sort((a, b) => a.d - b.d);
  const queue = starts.map(n => ({ id: n.id, first: n.id }));
  const seen = new Set(queue.map(n => n.id));
  let best = queue[0];
  for (const step of queue) {
    const node = nodes[step.id];
    if (distance(node, target) < distance(nodes[best.id], target)) best = step;
    if (distance(node, target) < 180 && clearPath(node, target, R.radius + 2, walls)) return nodes[step.first];
    for (const next of links[step.id]) {
      if (seen.has(next) || !clearPath(node, nodes[next], R.radius + 2, walls)) continue;
      seen.add(next);
      queue.push({ id: next, first: step.first });
    }
  }
  return best ? nodes[best.first] : target;
}

export class Match {
  players = new Map<string, Fighter>();
  bolts: Bolt[] = [];
  events: MatchEvent[] = [];
  pickups = PICKUPS.map(() => 0);
  time = R.matchTime;
  private walls = WALLS;
  private gates: number[] = [];
  private warning: number[] = [];
  private changeIn = R.wallPeriod;

  private updateWalls(dt: number) {
    this.changeIn -= dt;
    if (this.changeIn <= R.wallWarning && !this.warning.length) {
      const available = GATES.map((_, i) => i).filter(i => !this.gates.includes(i));
      while (this.warning.length < 3 && available.length) {
        const index = Math.floor(Math.random() * available.length);
        this.warning.push(available.splice(index, 1)[0]);
      }
    }
    if (this.changeIn > 0) return;
    this.gates = this.warning.filter(i =>
      ![...this.players.values()].some(p => p.hp > 0 && blocks(p, R.radius + 5, [GATES[i]])));
    this.walls = WALLS.concat(this.gates.map(i => GATES[i]));
    this.bolts = this.bolts.filter(b => !blocks(b, 4, this.walls));
    this.warning = [];
    this.changeIn = R.wallPeriod;
  }
  result: Snapshot['result'];
  private nextBolt = 0;

  constructor(members: Iterable<Member>) {
    for (const member of members) {
      const fighter: Fighter = {
        ...member, x: 0, y: 0, aim: 0, hp: R.hp, heat: 0, dead: 0, shield: 0, overload: 0,
        coolLeft: 0, dashLeft: 0, kills: 0, deaths: 0, damage: 0, overloads: 0,
        input: idle(), shotLeft: 0, sinceShot: 0, slowed: 0, dashing: 0, dx: 0, dy: 0, botTimer: 0
      };
      this.spawn(fighter);
      this.players.set(member.id, fighter);
    }
  }

  remove(id: string) {
    this.players.delete(id);
    this.bolts = this.bolts.filter(bolt => bolt.owner !== id);
    if (this.players.size <= 1 && !this.result) this.finish();
  }

  setInput(id: string, input: Input) {
    const p = this.players.get(id);
    if (p) p.input = input;
  }

  private emit(kind: MatchEvent['kind'], player: Fighter, point: Point = player) {
    this.events.push({ kind, player: player.id, x: point.x, y: point.y });
  }

  private spawn(player: Fighter) {
    const others = [...this.players.values()].filter(p => p !== player && p.hp > 0);
    const safe = (point: Point) => Math.min(Infinity, ...others.map(p => distance(p, point)));
    const position = [...SPAWNS].sort((a, b) => safe(b) - safe(a))[0];
    Object.assign(player, position, {
      hp: R.hp, heat: 0, dead: 0, shield: R.protection, overload: 0, shotLeft: 0,
      sinceShot: 0, slowed: 0, dashing: 0, coolLeft: 0, dashLeft: 0, botTimer: 0, input: idle(player.aim)
    });
    this.emit('spawn', player);
  }

  private heat(p: Fighter, amount: number) {
    p.heat = clamp(p.heat + amount, 0, R.maxHeat);
    if (p.heat === R.maxHeat && !p.overload) {
      p.overload = R.overloadTime;
      p.overloads++;
    }
  }

  private move(p: Fighter, dx: number, dy: number) {
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 8));
    for (let i = 0; i < steps; i++) {
      const x = p.x + dx / steps;
      if (!blocks({ x, y: p.y }, R.radius, this.walls)) p.x = x;
      const y = p.y + dy / steps;
      if (!blocks({ x: p.x, y }, R.radius, this.walls)) p.y = y;
    }
  }

  private fire(p: Fighter) {
    const vx = Math.cos(p.aim);
    const vy = Math.sin(p.aim);
    this.bolts.push({
      id: this.nextBolt++, owner: p.id, color: stage(p.heat).color, x: p.x, y: p.y,
      vx: vx * R.boltSpeed, vy: vy * R.boltSpeed, damage: R.damage * stage(p.heat).damage, life: R.boltLife
    });
    p.shotLeft = R.shotDelay;
    p.sinceShot = 0;
    p.shield = 0;
    this.heat(p, R.shotHeat);
    this.emit('shot', p);
  }

  private die(p: Fighter, attacker?: Fighter) {
    if (attacker && attacker !== p) {
      attacker.kills++;
      this.emit('kill', attacker);
    }
    p.deaths++;
    p.hp = 0;
    p.dead = R.respawn;
    p.dashing = 0;
    p.input = idle(p.aim);
    this.emit('death', p);
  }

  private hit(p: Fighter, damage: number, attacker?: Fighter) {
    if (p.shield || p.hp <= 0) return;
    if (attacker) attacker.damage += Math.min(p.hp, damage);
    p.hp = Math.max(0, p.hp - damage);
    this.emit('hit', p);
    if (p.hp === 0) this.die(p, attacker);
  }

  private blast(p: Fighter) {
    this.emit('blast', p);
    for (const other of this.players.values()) {
      if (other !== p && distance(p, other) <= R.blastRadius) this.hit(other, R.blastDamage, p);
    }
    if (p.hp > 0) this.die(p);
  }

  private botInput(p: Fighter, dt: number): Input {
    p.botTimer -= dt;
    if (p.botTimer > 0) return { ...p.input, cool: false, dash: false };
    p.botTimer = 0.18 + Math.random() * 0.13;
    const enemies = [...this.players.values()].filter(e => e.id !== p.id && e.hp > 0);
    const target = enemies.sort((a, b) => distance(p, a) - distance(p, b))[0];
    if (!target) return idle(p.aim);
    const range = distance(p, target);
    const visible = clearPath(p, target, 4, this.walls);
    const goal = waypoint(p, target, this.walls);
    const aim = Math.atan2(target.y - p.y, target.x - p.x) + (Math.random() - 0.5) * 0.22;
    const direction = visible && range < 195 ? aim + Math.PI * 0.69 : Math.atan2(goal.y - p.y, goal.x - p.x);
    return {
      mx: Math.cos(direction), my: Math.sin(direction), aim,
      fire: visible && range < 565 && (p.heat < 90 || range < 220),
      cool: p.heat >= 69, dash: range > 350 && p.heat < 56 && Math.random() < 0.14
    };
  }

  private advancePlayer(p: Fighter, dt: number) {
    if (p.overload > 0) {
      p.overload = towardZero(p.overload, dt);
      if (!p.overload) {
        this.blast(p);
        return;
      }
    }
    if (p.hp <= 0) {
      p.dead = towardZero(p.dead, dt);
      if (p.dead === 0) this.spawn(p);
      return;
    }
    p.shield = towardZero(p.shield, dt);
    p.shotLeft = towardZero(p.shotLeft, dt);
    p.coolLeft = towardZero(p.coolLeft, dt);
    p.dashLeft = towardZero(p.dashLeft, dt);
    p.slowed = towardZero(p.slowed, dt);
    p.sinceShot += dt;
    if (!p.overload && p.sinceShot >= R.passiveDelay) {
      this.heat(p, -R.cooling * dt);
    }
    if (p.bot) p.input = this.botInput(p, dt);
    const { mx, my, aim, fire, cool, dash } = p.input;
    p.aim = aim;
    const length = Math.hypot(mx, my);
    const nx = length ? mx / Math.max(1, length) : 0;
    const ny = length ? my / Math.max(1, length) : 0;
    if (cool && !p.overload && !p.coolLeft && p.heat > 0) {
      this.heat(p, -R.coolAmount);
      p.coolLeft = R.coolDelay;
      p.slowed = R.slowTime;
      this.emit('cool', p);
    }
    if (dash && !p.overload && !p.dashLeft) {
      p.dx = length ? mx / length : Math.cos(aim);
      p.dy = length ? my / length : Math.sin(aim);
      p.dashLeft = R.dashDelay;
      p.dashing = R.dashTime;
      this.heat(p, R.dashHeat);
      this.emit('dash', p);
    }
    if (p.dashing > 0) {
      const active = Math.min(dt, p.dashing);
      this.move(p, p.dx * R.dashSpeed * active, p.dy * R.dashSpeed * active);
      p.dashing = towardZero(p.dashing, dt);
    } else {
      const speed = R.speed * stage(p.heat).speed * (p.slowed ? R.slowFactor : 1);
      this.move(p, nx * speed * dt, ny * speed * dt);
    }
    if (fire && !p.overload && !p.shotLeft) this.fire(p);
    for (const [i, pickup] of PICKUPS.entries()) {
      if (this.pickups[i] || distance(p, pickup) > 31) continue;
      if (pickup.kind === 'MEDKIT' && p.hp < R.hp) p.hp = Math.min(R.hp, p.hp + R.medkit);
      else if (pickup.kind === 'COOLANT' && p.heat > 0 && !p.overload) this.heat(p, -R.coolant);
      else continue;
      this.pickups[i] = R.pickupDelay;
      this.emit('pickup', p);
    }
  }

  private advanceBolt(bolt: Bolt, dt: number) {
    const steps = Math.ceil(R.boltSpeed * dt / 7);
    for (let i = 0; i < steps; i++) {
      bolt.x += bolt.vx * dt / steps;
      bolt.y += bolt.vy * dt / steps;
      if (blocks(bolt, 4, this.walls)) return false;
      const target = [...this.players.values()].find(p => p.id !== bolt.owner && p.hp > 0 && distance(p, bolt) <= R.radius + 4);
      if (target) {
        this.hit(target, bolt.damage, this.players.get(bolt.owner));
        return false;
      }
    }
    bolt.life -= dt;
    return bolt.life > 0;
  }

  tick(dt: number) {
    if (this.result) return;
    this.updateWalls(dt);
    this.time = towardZero(this.time, dt);
    this.pickups = this.pickups.map(time => towardZero(time, dt));
    for (const p of this.players.values()) this.advancePlayer(p, dt);
    this.bolts = this.bolts.filter(bolt => this.advanceBolt(bolt, dt));
    if (!this.time || [...this.players.values()].some(p => p.kills >= R.killLimit)) this.finish();
  }

  private finish() {
    const scores = [...this.players.values()].sort((a, b) => b.kills - a.kills);
    const leader = scores[0];
    this.result = { winner: leader && leader.kills !== scores[1]?.kills ? leader.id : null };
  }

  snapshot(): Snapshot {
    const players = [...this.players.values()].map(({ input, shotLeft, sinceShot, slowed, dashing, dx, dy, botTimer, ...view }) => view);
    const bolts = this.bolts.map(({ id, color, x, y, vx, vy }) => ({ id, color, x, y, vx, vy }));
    return { time: this.time, gates: [...this.gates], warning: [...this.warning], players, bolts, pickups: this.pickups.map(t => t === 0), events: this.events.splice(0), result: this.result };
  }
}
