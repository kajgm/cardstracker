<script setup lang="ts">
import type { RoundView } from '@cards/engine';
import type { TablePlayer } from '@cards/ui';

// Points, with ✓ on whoever went out.
defineProps<{ round: RoundView; player: TablePlayer }>();
</script>

<template>
  <span v-if="round.complete">
    {{ round.points?.[player.side] }}<span v-if="(round.entry as { out?: number }).out === player.seat" class="m" title="Went out">✓</span>
  </span>
</template>

<style scoped>
.m { font: 600 12px/0 var(--f-body); color: var(--gold); margin-left: 2px; vertical-align: 5px; }
</style>
