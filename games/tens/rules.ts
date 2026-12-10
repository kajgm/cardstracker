import { z } from 'zod';
import { countStat, defineGame, issues, type Seat } from '@cards/engine';

export const tensConfig = z.object({
  /** The game ends when someone reaches this. */
  target: z.number().int().min(25).max(1000).default(100),
});
export type TensConfig = z.infer<typeof tensConfig>;

export interface TensEntry {
  /** Cards left in hand per seat; whoever went out holds 0. */
  cards: number[];
  /** How many of those cards are tens. */
  tens: number[];
  /** Seat that went out. */
  out: Seat;
}

const count = z.array(z.number().int().min(0).max(60).nullable()).optional();
const entry = z.object({ cards: count, tens: count, out: z.number().int().min(0).optional() });

/** Every card is worth 5, a ten 10. */
export const points = (cards: number, tens: number) => 5 * cards + 5 * tens;

export default defineGame<TensConfig, TensEntry>({
  id: 'tens',
  name: 'Tens',
  players: { min: 2, max: 8 },
  lowWins: true,
  config: { schema: tensConfig, defaults: () => tensConfig.parse({}) },
  entry: entry as z.ZodType<Partial<TensEntry>>,
  phases: [
    {
      id: 'result',
      label: 'Round result',
      validate: (e, { seats }) => {
        const others = [...Array(seats).keys()].filter((s) => s !== e.out);
        return issues(
          e.out === undefined && 'Choose who went out',
          e.out !== undefined && e.out >= seats && 'That seat is not at the table',
          others.some((s) => typeof e.cards?.[s] !== 'number') && 'Enter cards left for every player',
          others.some((s) => (e.tens?.[s] ?? 0) > (e.cards?.[s] ?? 0)) && 'More tens than cards left',
        );
      },
    },
  ],
  roundInfo: () => ({}),
  score: (e, { seats }) =>
    [...Array(seats).keys()].map((s) => (s === e.out ? 0 : points(e.cards[s] ?? 0, e.tens?.[s] ?? 0))),
  isOver: ({ totals, config }) => Math.max(...totals) >= config.target,
  stats: [countStat('Went out', (e) => e.out)],
});
