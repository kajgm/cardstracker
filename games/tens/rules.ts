import { z } from 'zod';
import { countStat, defineGame, issues, type Seat } from '@cards/engine';

export const tensConfig = z.object({
  /** The game ends when someone reaches this. */
  target: z.number().int().min(25).max(1000).default(100),
});
export type TensConfig = z.infer<typeof tensConfig>;

export interface TensEntry {
  /** Penalty points left in hand per seat; whoever went out holds 0. */
  cards: number[];
  /** Seat that went out. */
  out: Seat;
}

const entry = z.object({
  cards: z.array(z.number().int().min(0).max(500)).optional(),
  out: z.number().int().min(0).optional(),
});

export default defineGame<TensConfig, TensEntry>({
  id: 'tens',
  name: 'Tens',
  players: { min: 2, max: 8 },
  lowWins: true,
  config: { schema: tensConfig, defaults: () => tensConfig.parse({}) },
  entry,
  phases: [
    {
      id: 'result',
      label: 'Round result',
      validate: (e, { seats }) =>
        issues(
          e.out === undefined && 'Choose who went out',
          e.out !== undefined && e.out >= seats && 'That seat is not at the table',
          (e.cards?.length !== seats ||
            e.cards.some((c, seat) => seat !== e.out && typeof c !== 'number')) &&
            'Enter points for every player',
        ),
    },
  ],
  roundInfo: () => ({}),
  score: (e) => e.cards.map((c, seat) => (seat === e.out ? 0 : c)),
  isOver: ({ totals, config }) => Math.max(...totals) >= config.target,
  stats: [countStat('Went out', (e) => e.out)],
});
