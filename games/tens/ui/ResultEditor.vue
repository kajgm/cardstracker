<script setup lang="ts">
import { computed } from 'vue';
import { PlayerPick, type EditorProps } from '@cards/ui';
import type { TensConfig, TensEntry } from '../rules';

// Who went out, then everyone else's leftover points.
const props = defineProps<EditorProps<TensEntry, TensConfig>>();
const emit = defineEmits<{ 'update:modelValue': [value: Partial<TensEntry>] }>();

const cards = computed(() => (props.modelValue.cards ?? []) as (number | null)[]);
const set = (patch: Partial<TensEntry>) => emit('update:modelValue', { ...props.modelValue, ...patch });
function setCards(seat: number, raw: string) {
  const next = props.players.map((p) => cards.value[p.seat] ?? null);
  const n = Number.parseInt(raw, 10);
  next[seat] = Number.isNaN(n) ? null : n;
  set({ cards: next as number[] });
}
// The server only stores numbers, so whoever went out holds a real 0; the previous pick is cleared.
function setOut(seat: number) {
  const next = props.players.map((p) =>
    p.seat === seat ? 0 : p.seat === props.modelValue.out ? null : (cards.value[p.seat] ?? null),
  );
  set({ out: seat, cards: next as number[] });
}
</script>

<template>
  <div class="grp">
    <p class="lbl">Who went out?</p>
    <PlayerPick :players="players" :model-value="modelValue.out" label="Who went out" @update:model-value="setOut($event)" />
  </div>
  <div class="grp">
    <p class="lbl">Points left in hand</p>
    <label v-for="p in players" :key="p.seat" class="line">
      <span class="who"><span class="dot" :style="{ '--c': `var(--${p.color})` }" />{{ p.name }}</span>
      <span v-if="modelValue.out === p.seat" class="out num">0</span>
      <input
        v-else
        type="text"
        inputmode="numeric"
        pattern="[0-9]*"
        enterkeyhint="next"
        :value="cards[p.seat] ?? ''"
        :aria-label="`Points for ${p.name}`"
        @input="setCards(p.seat, ($event.target as HTMLInputElement).value)"
      />
    </label>
  </div>
</template>

<style scoped>
.grp { display: flex; flex-direction: column; gap: 8px; }
.lbl { margin: 0; }
.line { display: grid; grid-template-columns: minmax(0, 1fr) 88px; gap: 8px; align-items: center; padding: 6px 0; border-bottom: 1px solid var(--line); }
.who { display: flex; align-items: center; gap: 8px; font-weight: 500; white-space: nowrap; }
input { width: 100%; min-height: 44px; border-radius: 12px; border: 1px solid var(--line-2); background: var(--surface); color: var(--ink); padding: 0 10px; text-align: center; font: 700 20px/1 var(--f-num); }
input:focus-visible { outline-offset: 0; border-color: var(--accent); }
.out { text-align: center; font: 700 20px/1 var(--f-num); color: var(--accent); }
</style>
