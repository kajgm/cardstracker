import type { GameUi } from '@cards/ui';
import ResultEditor from './ResultEditor.vue';
import TensCell from './TensCell.vue';

const ui: GameUi = {
  glyph: '10',
  ink: 'blue',
  accent: '--tens',
  blurb: 'Meld your hand away before anyone else. Whatever you are left holding counts against you.',
  hand: {
    layout: 'fan',
    cards: [
      { rank: '10', suit: 'spades' },
      { rank: '10', suit: 'hearts' },
      { rank: '10', suit: 'clubs' },
      { rank: '10', suit: 'diamonds' },
    ],
  },
  facts: ['to 100', 'Lowest wins'],
  about:
    'A rummy game: lay down sets and runs until someone goes out. Everyone else scores the cards left in their hand: 5 a card, 10 a ten. Whoever went out scores nothing. The game ends when someone reaches the target, and the lowest score wins.',
  legend: '✓ went out.',
  editors: { result: ResultEditor },
  cell: TensCell,
  startEntry: (_phase, seats, saved) => saved ?? { cards: new Array(seats).fill(null), tens: new Array(seats).fill(null) },
  configFields: [{ key: 'target', label: 'Play to', kind: 'number', min: 25, max: 1000, step: 25 }],
  roundLabel: (_info, dealer) => `${dealer} deals`,
};

export default ui;
