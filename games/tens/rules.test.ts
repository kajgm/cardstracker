import { describe, expect, it } from 'vitest';
import { replay, type StoredGame } from '@cards/engine';
import tens, { type TensConfig, type TensEntry } from './rules';

const cfg = (over: Partial<TensConfig> = {}): TensConfig => ({ ...tens.config.defaults(3), ...over });
const ctx = (config = cfg()) => ({ config, seats: 3, round: 0, dealer: 0, history: [] });
const result = (e: Partial<TensEntry>) => tens.phases[0].validate(e, ctx()).map((i) => i.message);
const none = null as unknown as number;

describe('tens', () => {
  it('scores 5 a card and 10 a ten, zero for whoever went out', () => {
    expect(tens.score({ cards: [none, 4, 3], tens: [none, 1, 0], out: 0 }, ctx())).toEqual([0, 25, 15]);
  });

  it('treats blank tens as none', () => {
    expect(tens.score({ cards: [2, none, 3], tens: [], out: 1 }, ctx())).toEqual([10, 0, 15]);
  });

  it('needs who went out and everyone else’s cards, and no more tens than cards', () => {
    expect(result({ cards: [none, none, 3] })).toEqual(['Choose who went out', 'Enter cards left for every player']);
    expect(result({ cards: [none, 2, 3], out: 0 })).toEqual([]);
    expect(result({ cards: [none, 2, 3], tens: [none, 3, 0], out: 0 })).toEqual(['More tens than cards left']);
  });

  it('ends at 100 and the lowest total wins', () => {
    const game: StoredGame<TensConfig, TensEntry> = {
      config: cfg(),
      seats: 3,
      firstDealer: 0,
      rounds: [{ n: 0, phase: 'result', entry: { cards: [0, 10, 6], tens: [0, 2, 0], out: 0 } }],
    };
    expect(replay(tens, game).totals).toEqual([0, 60, 30]);
    expect(replay(tens, game).over).toBe(false);
    game.rounds.push({ n: 1, phase: 'result', entry: { cards: [3, 8, 0], tens: [1, 0, 0], out: 2 } });
    const end = replay(tens, game);
    expect(end.totals).toEqual([20, 100, 30]);
    expect(end.over).toBe(true);
    expect(end.winners).toEqual([0]);
  });
});
