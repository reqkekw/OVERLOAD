export const RULES = {
  width: 1350, height: 975, radius: 19, maxPlayers: 8,
  hp: 100, speed: 220, damage: 15, shotDelay: 0.25, shotHeat: 8,
  cooling: 12, passiveDelay: 0.55, coolAmount: 30, coolDelay: 12,
  slowTime: 0.7, slowFactor: 0.8, dashHeat: 15, dashDelay: 4,
  dashTime: 0.14, dashSpeed: 880, boltSpeed: 900, boltLife: 1.15,
  maxHeat: 100, overloadTime: 1, blastRadius: 145, blastDamage: 70,
  respawn: 3, protection: 1.4, pickupDelay: 14, medkit: 35, coolant: 35,
  matchTime: 300, killLimit: 15, tickHz: 30, snapshotHz: 30, wallPeriod: 18, wallWarning: 3
};

export const STAGES = [
  { name: 'COLD', min: 0, damage: 1, speed: 1, color: 0x78edff },
  { name: 'WARM', min: 30, damage: 1.15, speed: 1.05, color: 0xffd165 },
  { name: 'HOT', min: 60, damage: 1.4, speed: 1.15, color: 0xff873f },
  { name: 'CRITICAL', min: 85, damage: 1.75, speed: 1.25, color: 0xff405a },
  { name: 'OVERLOAD', min: RULES.maxHeat, damage: 0, speed: 1.25, color: 0xff2452 }
] as const;

export type Point = { x: number; y: number };
export type Wall = Point & { w: number; h: number; z: number; reactor?: boolean };
export const WALLS: Wall[] = [
  { x: 510, y: 360, w: 180, h: 180, z: 91, reactor: true },
  { x: 268, y: 215, w: 230, h: 64, z: 53 },
  { x: 702, y: 621, w: 230, h: 64, z: 53 },
  { x: 815, y: 205, w: 72, h: 182, z: 59 },
  { x: 313, y: 513, w: 72, h: 182, z: 59 },
  { x: 119, y: 373, w: 112, h: 75, z: 39 },
  { x: 969, y: 452, w: 112, h: 75, z: 39 }
];
export const GATES: Wall[] = [
  { x: 325, y: 92, w: 148, h: 48, z: 51 },
  { x: 634, y: 212, w: 52, h: 105, z: 51 },
  { x: 1020, y: 320, w: 147, h: 50, z: 51 },
  { x: 1110, y: 627, w: 52, h: 140, z: 51 },
  { x: 690, y: 809, w: 150, h: 49, z: 51 },
  { x: 410, y: 740, w: 52, h: 126, z: 51 },
  { x: 130, y: 506, w: 122, h: 45, z: 51 },
  { x: 329, y: 369, w: 55, h: 94, z: 51 }
];
export const SPAWNS: Point[] = [
  { x: 95, y: 100 }, { x: 1240, y: 100 }, { x: 1240, y: 868 }, { x: 95, y: 868 },
  { x: 600, y: 126 }, { x: 600, y: 774 }, { x: 130, y: 606 }, { x: 1070, y: 294 }
];
export const PICKUPS = [
  { x: 240, y: 750, kind: 'MEDKIT' }, { x: 960, y: 150, kind: 'MEDKIT' },
  { x: 960, y: 750, kind: 'COOLANT' }, { x: 240, y: 150, kind: 'COOLANT' }
] as const;
export const PALETTE = [0x73e7ff, 0xff775d, 0xcaa7ff, 0x86fcb0, 0xffce68, 0xff85c4, 0xaaaaff, 0xaaffda];

export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export function stage(heat: number) {
  for (let i = STAGES.length - 1; i > 0; i--) {
    if (heat >= STAGES[i].min) return STAGES[i];
  }
  return STAGES[0];
}
export const project = ({ x, y }: Point): Point => ({ x: (x - y) * 0.78, y: (x + y) * 0.39 });
export const unproject = ({ x, y }: Point): Point => ({ x: x / 1.56 + y / 0.78, y: y / 0.78 - x / 1.56 });

export function blocks(point: Point, radius: number, walls = WALLS) {
  const { x, y } = point;
  return x < radius || y < radius || x > RULES.width - radius || y > RULES.height - radius ||
    walls.some(w => Math.hypot(x - clamp(x, w.x, w.x + w.w), y - clamp(y, w.y, w.y + w.h)) <= radius);
}

export function clearPath(from: Point, to: Point, radius: number, walls = WALLS) {
  const steps = Math.max(1, Math.ceil(distance(from, to) / 8));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (blocks({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }, radius, walls)) return false;
  }
  return true;
}
