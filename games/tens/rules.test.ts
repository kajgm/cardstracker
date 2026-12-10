import { describe, expect, it } from 'vitest';
import { replay, type StoredGame } from '@cards/engine';
import tens, { type TensConfig, type TensEntry } from './rules';

const cfg = (over: Partial<TensConfig> = {}): TensConfig => ({ ...tens.config.defaults(3), ...over });
const ctx = (config = cfg()) => ({ config, seats: 3, round: 0, dealer: 0, history: [] });
const result = (e: Partial<TensEntry>) => tens.phases[0].validate(e, ctx()).map((i) => i.message);

describe('tens', () => {
  it('scores leftover points, zero for whoever went out', () => {
    expect(tens.score({ cards: [9, 15, 40], out: 0 }, ctx())).toEqual([0, 15, 40]);
  });

  it('needs who went out and everyone else’s points', () => {
    expect(result({ cards: [null, null, 3] as unknown as number[] })).toEqual([
      'Choose who went out',
      'Enter points for every player',
    ]);
    expect(result({ cards: [null, 2, 3] as unknown as number[], out: 0 })).toEqual([]);
  });

  it('ends at the target and the lowest total wins', () => {
    const game: StoredGame<TensConfig, TensEntry> = {
      config: cfg({ target: 50 }),
      seats: 3,
      firstDealer: 0,
      rounds: [{ n: 0, phase: 'result', entry: { cards: [0, 30, 20], out: 0 } }],
    };
    expect(replay(tens, game).over).toBe(false);
    game.rounds.push({ n: 1, phase: 'result', entry: { cards: [10, 25, 0], out: 2 } });
    const end = replay(tens, game);
    expect(end.totals).toEqual([10, 55, 20]);
    expect(end.over).toBe(true);
    expect(end.winners).toEqual([0]);
  });
});
