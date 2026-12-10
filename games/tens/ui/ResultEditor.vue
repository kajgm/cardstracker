<script setup lang="ts">
import { computed } from 'vue';
import { PlayerPick, type EditorProps } from '@cards/ui';
import { points, type TensConfig, type TensEntry } from '../rules';

// Who went out, then everyone else's cards left and how many are tens.
const props = defineProps<EditorProps<TensEntry, TensConfig>>();
const emit = defineEmits<{ 'update:modelValue': [value: Partial<TensEntry>] }>();

const cards = computed(() => (props.modelValue.cards ?? []) as (number | null)[]);
const tens = computed(() => (props.modelValue.tens ?? []) as (number | null)[]);
const set = (patch: Partial<TensEntry>) => emit('update:modelValue', { ...props.modelValue, ...patch });
function setCount(key: 'cards' | 'tens', seat: number, raw: string) {
  const list = key === 'cards' ? cards.value : tens.value;
  const next = props.players.map((p) => list[p.seat] ?? null);
  const n = Number.parseInt(raw, 10);
  next[seat] = Number.isNaN(n) ? null : n;
  set({ [key]: next as number[] });
}
const preview = (seat: number) => (cards.value[seat] == null ? '' : points(cards.value[seat], tens.value[seat] ?? 0));
</script>

<template>
  <div class="grp">
    <p class="lbl">Who went out?</p>
    <PlayerPick :players="players" :model-value="modelValue.out" label="Who went out" @update:model-value="set({ out: $event })" />
  </div>
  <div class="grp">
    <p class="line head mut"><span /><span>Cards left</span><span>Tens</span><span>Points</span></p>
    <label v-for="p in players" :key="p.seat" class="line">
      <span class="who"><span class="dot" :style="{ '--c': `var(--${p.color})` }" />{{ p.name }}</span>
      <template v-if="modelValue.out === p.seat">
        <span class="out">went out</span><span /><span class="pv num">0</span>
      </template>
      <template v-else>
        <input
          type="text"
          inputmode="numeric"
          pattern="[0-9]*"
          enterkeyhint="next"
          :value="cards[p.seat] ?? ''"
          :aria-label="`Cards left for ${p.name}`"
          @input="setCount('cards', p.seat, ($event.target as HTMLInputElement).value)"
        />
        <input
          type="text"
          inputmode="numeric"
          pattern="[0-9]*"
          enterkeyhint="next"
          placeholder="0"
          :value="tens[p.seat] ?? ''"
          :aria-label="`Tens left for ${p.name}`"
          @input="setCount('tens', p.seat, ($event.target as HTMLInputElement).value)"
        />
        <span class="pv num">{{ preview(p.seat) }}</span>
      </template>
    </label>
  </div>
  <p class="mut">Every card left is worth 5, a ten 10.</p>
</template>

<style scoped>
.grp { display: flex; flex-direction: column; gap: 8px; }
.lbl { margin: 0; }
.line { display: grid; grid-template-columns: minmax(0, 1fr) 64px 64px 44px; gap: 8px; align-items: center; padding: 6px 0; border-bottom: 1px solid var(--line); margin: 0; }
.head { padding: 0; border: 0; font-size: 12px; text-align: center; }
.who { display: flex; align-items: center; gap: 8px; font-weight: 500; white-space: nowrap; }
input { width: 100%; min-height: 44px; border-radius: 12px; border: 1px solid var(--line-2); background: var(--surface); color: var(--ink); padding: 0 10px; text-align: center; font: 700 20px/1 var(--f-num); }
input:focus-visible { outline-offset: 0; border-color: var(--accent); }
.out { text-align: center; color: var(--accent); font-weight: 600; }
.pv { text-align: right; font: 700 20px/1 var(--f-num); }
</style>
