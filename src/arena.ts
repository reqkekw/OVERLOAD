import Phaser from 'phaser';
import { distance, GATES, PALETTE, PICKUPS, project, RULES, stage, unproject, WALLS } from '../shared/world.ts';
import type { Point, Wall } from '../shared/world.ts';
import type { MatchEvent, PlayerView, Snapshot } from '../shared/protocol.ts';

type Graphic = Phaser.GameObjects.Graphics;
type Renderable = { depth: number; draw: () => void };
type Effect = MatchEvent & { time: number; life: number };
const center = { x: 950, y: 125 };
const axes = { x: (RULES.width - RULES.height) / 2, y: 0 };

function screen(p: Point, z = 0): Point {
  const iso = project(p);
  return { x: center.x + iso.x - axes.x * 0.78, y: center.y + iso.y - z };
}
const rectangle = (x: number, y: number, w: number, h: number) => [
  { x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }
];
function poly(g: Graphic, points: Point[], color: number, alpha = 1, line?: number) {
  g.fillStyle(color, alpha).fillPoints(points, true);
  if (line !== undefined) g.lineStyle(1.3, line, alpha).strokePoints(points, true);
}
function isoPoly(g: Graphic, pts: Point[], z: number, color: number, alpha = 1, line?: number) {
  poly(g, pts.map(p => screen(p, z)), color, alpha, line);
}
function beam(g: Graphic, from: Point, to: Point, color: number, width: number, alpha = 1) {
  g.lineStyle(width, color, alpha).lineBetween(from.x, from.y, to.x, to.y);
}

function prism(g: Graphic, bounds: Wall, colors: readonly [number, number, number], z = 0) {
  const [a, b, c, d] = rectangle(bounds.x, bounds.y, bounds.w, bounds.h);
  const upper = z + bounds.z;
  poly(g, [screen(d, upper), screen(c, upper), screen(c, z), screen(d, z)], colors[1], 1, 0x304353);
  poly(g, [screen(b, upper), screen(c, upper), screen(c, z), screen(b, z)], colors[2], 1, 0x304353);
  isoPoly(g, [a, b, c, d], upper, colors[0], 1, 0x526576);
}

function floor(g: Graphic) {
  const { width: w, height: h } = RULES;
  prism(g, { x: 0, y: 0, w, h, z: 24 }, [0x232e39, 0x151b26, 0x1e2b37], -24);
  const size = 75;
  for (let x = 0; x < w; x += size) {
    for (let y = 0; y < h; y += size) {
      const tone = [0x202c37, 0x23313d, 0x283642, 0x24303a][(x * 7 / size + y * 11 / size + (x * y / size ** 2) % 3) % 4];
      isoPoly(g, rectangle(x + 1, y + 1, size - 2, size - 2), 0, tone);
      if ((x + y) % 225 === 0) isoPoly(g, rectangle(x + 10, y + 10, 6, 6), 0, 0x4c6172, 0.6);
    }
  }
  for (const [x, y, rw, rh] of [[12, 12, w - 24, h - 24], [440, 290, 320, 320]]) {
    g.lineStyle(2.2, 0x688294, 0.65).strokePoints(rectangle(x, y, rw, rh).map(p => screen(p)), true);
  }
  for (let x = 449; x <= 730; x += 22) {
    for (const y of [303, 591]) isoPoly(g, [{x, y}, {x: x + 12, y}, {x: x + 22, y: y + 10}, {x: x + 10, y: y + 10}], 0, 0xefab61, 0.7);
  }
  for (const pickup of PICKUPS) {
    isoPoly(g, rectangle(pickup.x - 26, pickup.y - 26, 52, 52), 0, 0x111924, 0.85, 0x566776);
  }
}

function wall(g: Graphic, b: Wall, time: number) {
  isoPoly(g, rectangle(b.x + 12, b.y + 13, b.w + 4, b.h + 4), 0, 0x090d14, 0.45);
  prism(g, b, [0x3e4c59, 0x212c3b, 0x2d3b49]);
  isoPoly(g, rectangle(b.x + 6, b.y + 6, b.w - 12, b.h - 12), b.z + 1, 0x293643, 1, 0x576a75);
  for (let x = b.x + 16; x < b.x + b.w - 13; x += 24) {
    beam(g, screen({ x, y: b.y + b.h }, b.z - 10), screen({ x: x + 10, y: b.y + b.h }, b.z - 10), 0xffb05e, 2, 0.75);
  }
  if (!b.reactor) return;
  const p = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  prism(g, { x: p.x - 51, y: p.y - 51, w: 102, h: 102, z: 29 }, [0x516374, 0x24313f, 0x3a4855], b.z);
  const glob = screen(p, b.z + 57);
  const glow = 0.8 + Math.sin(time / 450) * 0.2;
  g.fillStyle(0xff754f, 0.10 * glow).fillCircle(glob.x, glob.y, 53);
  g.fillStyle(0xff8353, 0.16 * glow).fillCircle(glob.x, glob.y, 39);
  const crystal = [{ x: glob.x, y: glob.y - 44 }, { x: glob.x + 26, y: glob.y + 3 },
    { x: glob.x, y: glob.y + 37 }, { x: glob.x - 26, y: glob.y + 3 }];
  poly(g, crystal, 0xff784d, 1, 0xffce8d);
  poly(g, [crystal[0], crystal[1], crystal[2], { x: glob.x + 7, y: glob.y + 1 }], 0xffb970);
  poly(g, [crystal[0], { x: glob.x + 7, y: glob.y + 1 }, crystal[2], { x: glob.x - 8, y: glob.y + 2 }], 0xffead1, glow);
}

function mech(g: Graphic, p: PlayerView, own: boolean, stride = 0, recoil = 0) {
  const foot = screen(p);
  const dx = Math.cos(p.aim);
  const dy = Math.sin(p.aim);
  const at = (side: number, forward: number, z: number) => screen({
    x: p.x + dx * forward - dy * side, y: p.y + dy * forward + dx * side
  }, z);
  const bob = Math.abs(stride) * 3;
  const body = at(0, 0, 31 + bob);
  const light = stage(p.heat).color;
  g.fillStyle(0x070b13, 0.65).fillEllipse(foot.x, foot.y + 4, 55, 22);
  if (own || p.shield) g.lineStyle(3, own ? 0x99faff : p.color, 0.9).strokeEllipse(foot.x, foot.y, 64, 32);
  if (p.shield) g.lineStyle(2, 0x92efff, 0.6).strokeCircle(body.x, body.y, 37);
  for (const side of [-1, 1]) {
    const shoe = at(side * 13, stride * side * 13, 4 + Math.max(0, side * stride) * 8);
    const knee = at(side * 15, 6, 15 + bob);
    beam(g, body, knee, 0x0b1725, 14);
    beam(g, knee, shoe, 0x91a8bd, 9);
    g.fillStyle(0x101c29).fillRoundedRect(shoe.x - 10, shoe.y - 5, 20, 11, 4);
    g.fillStyle(0x556d82).fillRoundedRect(shoe.x - 8, shoe.y - 5, 16, 6, 3);
  }
  const gun = at(0, 46 - recoil * 9, 29 + bob);
  const barrel = () => {
    beam(g, body, gun, 0x0a131f, 15);
    beam(g, body, gun, 0x8398aa, 8);
    g.fillStyle(0x192333).fillCircle(gun.x, gun.y, 8);
    g.fillStyle(light).fillCircle(gun.x, gun.y, 4 + recoil * 4);
  };
  if (dx + dy < 0) barrel();
  for (const side of [-1, 1]) {
    const arm = at(22 * side, 0, 31 + bob);
    g.fillStyle(0x101d2c).fillRoundedRect(arm.x - 10, arm.y - 10, 20, 25, 6);
    g.fillStyle(p.color).fillRoundedRect(arm.x - 8, arm.y - 9, 16, 14, 5);
    g.fillStyle(0xffffff, 0.6).fillRect(arm.x - 5, arm.y - 6, 10, 2);
  }
  g.fillStyle(0x0c1725).fillRoundedRect(body.x - 19, body.y - 16, 38, 33, 10);
  g.fillStyle(0x546780).fillRoundedRect(body.x - 16, body.y - 14, 32, 27, 8);
  if (dx + dy >= 0) barrel();
  const head = at(0, 2, 44 + bob);
  g.fillStyle(0x121d29).fillRoundedRect(head.x - 17, head.y - 14, 34, 29, 10);
  g.fillStyle(p.color).fillRoundedRect(head.x - 15, head.y - 13, 30, 21, 9);
  g.fillStyle(0xffffff, 0.5).fillRoundedRect(head.x - 9, head.y - 11, 15, 3, 1);
  const visor = at(0, 9, 41 + bob);
  g.fillStyle(0x101c2b).fillRoundedRect(visor.x - 12, visor.y - 6, 24, 13, 5);
  g.fillStyle(light).fillRoundedRect(visor.x - 8, visor.y - 2, 16, 5, 2);
}

export class Arena extends Phaser.Scene {
  current?: Snapshot;
  own?: string;
  quality = 'high';
  frames = 60;
  measuredFps = 0;
  private lastFrame = 0;
  private nextFrame = 0;
  private sampleStart = 0;
  private sampleFrames = 0;
  private effects: Effect[] = [];
  private previous?: Snapshot;
  private overlay!: Graphic;
  private poses = new Map<string, { phase: number; angle: number; recoil: number; last: Point }>();
  private received = 0;
  private layer!: Graphic;
  private labels = new Map<string, Phaser.GameObjects.Text>();

  create() {
    floor(this.add.graphics());
    this.layer = this.add.graphics();
    this.overlay = this.add.graphics();
  }

  receive(snapshot?: Snapshot) {
    this.previous = this.current;
    this.current = snapshot;
    const now = this.time?.now ?? 0;
    const expected = this.received + 1000 / RULES.snapshotHz;
    // Smooth small variations in packet arrival time without accumulating delay.
    this.received = this.previous && Math.abs(now - expected) < 24
      ? Phaser.Math.Linear(expected, now, 0.16) : now;
    if (!snapshot) {
      this.effects = [];
      this.poses.clear();
    }
    for (const event of snapshot?.events ?? []) {
      const pose = this.poses.get(event.player);
      if (event.kind === 'shot' && pose) pose.recoil = 1;
      if (event.kind === 'kill') continue;
      if (this.effects.length > 39) this.effects.shift();
      const life = event.kind === 'blast' ? 0.62 : event.kind === 'shot' ? 0.13 : 0.42;
      this.effects.push({ ...event, time: life, life });
    }
  }

  cursor(): Point | undefined {
    if (!this.cameras?.main) return;
    const pointer = this.input.activePointer.positionToCamera(this.cameras.main) as Point;
    return unproject({ x: pointer.x - center.x + axes.x * 0.78, y: pointer.y - center.y + 23 });
  }

  update(time: number) {
    if (time < this.nextFrame) return;
    const interval = 1000 / this.frames;
    this.nextFrame = Math.max(this.nextFrame + interval, time + interval / 2);
    const dt = Math.min(0.1, (time - this.lastFrame) / 1000);
    this.lastFrame = time;
    this.sampleFrames++;
    if (time - this.sampleStart >= 1000) {
      this.measuredFps = Math.round(this.sampleFrames * 1000 / (time - this.sampleStart));
      this.sampleStart = time;
      this.sampleFrames = 0;
    }
    const g = this.layer;
    g.clear();
    const overlay = this.overlay.clear();
    for (const index of this.current?.warning ?? []) {
      const w = GATES[index];
      isoPoly(g, rectangle(w.x, w.y, w.w, w.h), 1, 0xffba55, 0.5 + 0.25 * Math.sin(time / 100), 0xffedaa);
    }
    const walls = WALLS.concat((this.current?.gates ?? []).map(i => GATES[i]));
    const items: Renderable[] = walls.map(w => ({ depth: w.x + w.y + (w.w + w.h) * 0.62, draw: () => wall(g, w, time) }));
    PICKUPS.forEach((point, index) => {
      if (this.current && !this.current.pickups[index]) return;
      items.push({ depth: point.x + point.y, draw: () => {
        const color = point.kind === 'MEDKIT' ? 0x8ef3ac : 0x80e7ff;
        const pos = screen(point, 11 + Math.sin(time / 550 + index) * 4);
        g.fillStyle(color, 0.14).fillCircle(pos.x, pos.y, 19);
        poly(g, [{ x: pos.x, y: pos.y - 10 }, { x: pos.x + 10, y: pos.y },
          { x: pos.x, y: pos.y + 10 }, { x: pos.x - 10, y: pos.y }], 0x172b32, 1, color);
        beam(g, { x: pos.x - 4, y: pos.y }, { x: pos.x + 4, y: pos.y }, color, 2);
        if (point.kind === 'MEDKIT') beam(g, { x: pos.x, y: pos.y - 4 }, { x: pos.x, y: pos.y + 4 }, color, 2);
      } });
    });
    const players = this.current?.players ?? [];
    const alpha = Phaser.Math.Clamp((time - this.received) * RULES.snapshotHz / 1000, 0, 1);
    const names = new Set<string>();
    const bars: Point[] = [];
    const feet = players.filter(p => p.hp > 0).map(p => screen(p));
    for (const player of players) {
      if (player.hp <= 0) continue;
      const old = this.previous?.players.find(p => p.id === player.id);
      const p = { ...player };
      if (old?.hp && distance(old, player) < 90) {
        p.x = Phaser.Math.Linear(old.x, player.x, alpha);
        p.y = Phaser.Math.Linear(old.y, player.y, alpha);
      }
      const pose = this.poses.get(p.id) ?? { phase: 0, angle: p.aim, last: p, recoil: 0 };
      const movement = distance(pose.last, p);
      pose.phase += Math.min(30, movement) / 12;
      const turn = Phaser.Math.Angle.Wrap(p.aim - pose.angle);
      pose.angle += turn * (1 - Math.exp(-dt * 24));
      pose.recoil = Math.max(0, pose.recoil - dt * 7);
      pose.last = p;
      this.poses.set(p.id, pose);
      p.aim = pose.angle;
      const stride = movement > 0.1 ? Math.sin(pose.phase) : 0;
      items.push({ depth: p.x + p.y, draw: () => mech(g, p, p.id === this.own, stride, pose.recoil) });
      const base = screen(p);
      // Keep nearby players visible when they cross paths.
      const top = base.y + 20;
      const free = (x: number) =>
        !feet.some(other => Math.abs(other.x - x) < 80 && other.y > top && other.y < top + 108) &&
        !bars.some(other => Math.abs(other.x - x) < 101 && Math.abs(other.y - top) < 24);
      const offset = [0, -96, 96, -192, 192].find(dx =>
        base.x + dx > 50 && base.x + dx < 1850 && free(base.x + dx)) ?? 0;
      const left = base.x + offset - 49;
      bars.push({ x: left + 49, y: top });
      if (offset) beam(overlay, { x: base.x, y: base.y + 8 },
        { x: left + 49, y: top + 4 }, p.color, 1.5, 0.8);
      overlay.fillStyle(0x08121d, 0.94).fillRoundedRect(left, top, 98, 23, 6);
      overlay.fillStyle(0x304352).fillRect(left + 20, top + 4, 73, 6).fillRect(left + 20, top + 14, 73, 5);
      overlay.fillStyle(0x63ecaa).fillRect(left + 20, top + 4, 73 * p.hp / RULES.hp, 6);
      overlay.fillRect(left + 6, top + 6, 10, 3).fillRect(left + 9, top + 3, 4, 9);
      overlay.fillStyle(p.heat >= 85 ? 0xff5058 : 0xffac54);
      if (p.heat > 0) overlay.fillRect(left + 20, top + 14, 73 * p.heat / RULES.maxHeat, 5);
      overlay.fillTriangle(left + 6, top + 20, left + 11, top + 12, left + 16, top + 20);
      names.add(p.id);
      let label = this.labels.get(p.id);
      const pos = screen(p, 76);
      if (!label) {
        label = this.add.text(pos.x, pos.y, p.id === this.own ? p.name + " (вы)" : p.name, { fontFamily: 'Segoe UI', fontSize: '20px', fontStyle: 'bold', color: '#edf2f6',
          stroke: '#111820', strokeThickness: 4 }).setOrigin(0.5);
        this.labels.set(p.id, label);
      }
      label.setPosition(pos.x, pos.y).setVisible(true);
    }
    if (!this.current) {
      for (const [i, p] of [{ x: 1130, y: 350 }, { x: 768, y: 496 }, { x: 1060, y: 766 }].entries()) {
        items.push({ depth: p.x + p.y, draw: () => mech(g, { ...p, aim: i * 2.2 + 0.5 * Math.sin(time / 1100 + i), heat: i * 32, color: PALETTE[i] } as PlayerView, false) });
      }
    }
    for (const [id, label] of this.labels) {
      if (!names.has(id)) { this.poses.delete(id); label.destroy(); this.labels.delete(id); }
    }
    for (const b of this.current?.bolts ?? []) items.push({ depth: b.x + b.y, draw: () => {
      const old = this.previous?.bolts.find(previous => previous.id === b.id) ?? b;
      const point = { x: Phaser.Math.Linear(old.x, b.x, alpha), y: Phaser.Math.Linear(old.y, b.y, alpha) };
      const p = screen(point, 23);
      const tail = screen({ x: point.x - b.vx * 0.031, y: point.y - b.vy * 0.031 }, 23);
      beam(g, tail, p, b.color, 9, 0.22);
      beam(g, tail, p, b.color, 3, 0.85);
      g.fillStyle(b.color, 0.24).fillEllipse(p.x, p.y, 21, 14);
      g.fillStyle(0xfff0d7).fillCircle(p.x, p.y, 3.8);
    } });
    items.sort((a, b) => a.depth - b.depth).forEach(item => item.draw());
    this.effects = this.effects.filter(effect => (effect.time -= dt) > 0);
    for (const effect of this.effects) {
      if (this.quality === 'low' && !['blast', 'spawn', 'cool', 'hit'].includes(effect.kind)) continue;
      const pos = screen(effect, effect.kind === 'shot' ? 25 : 4);
      const alpha = effect.time / effect.life;
      const radius = effect.kind === 'blast' ? 25 + (1 - alpha) * 105 : 8 + (1 - alpha) * 26;
      const color = ['blast', 'death', 'shot', 'hit'].includes(effect.kind) ? 0xff895d : 0x85ecff;
      g.fillStyle(color, alpha * 0.15).fillEllipse(pos.x, pos.y, radius * 2, radius);
      g.lineStyle(effect.kind === 'blast' ? 4 : 2, color, alpha).strokeEllipse(pos.x, pos.y, radius * 2, radius);
    }
  }
}
