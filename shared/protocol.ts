import type { Point } from './world.ts';

export type Input = { mx: number; my: number; aim: number; fire: boolean; cool: boolean; dash: boolean };
export const idle = (aim = 0): Input => ({ mx: 0, my: 0, aim, fire: false, cool: false, dash: false });
export type Member = { id: string; name: string; bot: boolean; ready: boolean; color: number };
export type PlayerView = Member & Point & {
  aim: number; hp: number; heat: number; dead: number; shield: number; overload: number;
  coolLeft: number; dashLeft: number; kills: number; deaths: number; damage: number; overloads: number;
};
export type MatchEvent = Point & {
  kind: 'kill' | 'shot' | 'hit' | 'dash' | 'cool' | 'blast' | 'spawn' | 'pickup' | 'death';
  player: string;
};
export type Snapshot = {
  time: number; players: PlayerView[]; bolts: (Point & { id: number; color: number; vx: number; vy: number })[];
  gates: number[]; warning: number[]; pickups: boolean[]; events: MatchEvent[]; result?: { winner: string | null };
};
export type RoomView = { code: string; owner: string; solo: boolean; phase: 'lobby' | 'match' | 'results'; members: Member[] };
export type Action = 'create' | 'join' | 'solo' | 'ready' | 'bot' | 'removeBot' | 'start' | 'leave' | 'lobby' | 'rematch';
export type Request = { action: Action; name?: string; code?: string };
export type Reply = (response: { ok: boolean; error?: string }) => void;
