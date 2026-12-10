<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { getGame } from '@cards/games';
import { AppBar } from '@cards/ui';
import { api, ApiError, setAdminToken, setSitePassword, type GameSummary, type Player } from '../api';

const state = ref<'loading' | 'locked' | 'open'>('loading');
const token = ref('');
const games = ref<GameSummary[]>([]);
const players = ref<(Player & { games: number })[]>([]);
const passwordSet = ref(false);
const requirePassword = ref(false);
const newPassword = ref('');
const error = ref('');
const busy = ref(false);

async function load() {
  error.value = '';
  try {
    const data = await api.admin();
    games.value = data.games;
    players.value = data.players;
    passwordSet.value = requirePassword.value = data.passwordSet;
    state.value = 'open';
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) {
      setAdminToken(null);
      state.value = 'locked';
      // The first visit just asks; say why only after a token was tried, or when the server has none.
      if (token.value || !err.message.startsWith('Enter')) error.value = err.message;
    } else error.value = (err as Error).message;
  }
}
onMounted(load);

async function act(fn: () => Promise<unknown>) {
  busy.value = true;
  error.value = '';
  try {
    await fn();
    await load();
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    busy.value = false;
  }
}

const unlock = () => {
  setAdminToken(token.value.trim());
  return act(async () => {});
};

const savePassword = () =>
  act(async () => {
    await api.setSitePassword(newPassword.value);
    setSitePassword(newPassword.value);
    newPassword.value = '';
  });

function toggle() {
  if (requirePassword.value || !passwordSet.value) return;
  if (!confirm('Turn the password off? Anyone with the link will be able to see the site.')) {
    requirePassword.value = true;
    return;
  }
  void act(async () => {
    await api.setSitePassword(null);
    setSitePassword(null);
  });
}

const day = (iso: string) =>
  new Date(`${iso.replace(' ', 'T')}Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function removeGame(g: GameSummary) {
  const name = getGame(g.type)?.name ?? g.type;
  if (confirm(`Delete this ${name} game (${g.players.map((p) => p.name).join(', ')}) for good? It can't be undone.`)) {
    void act(() => api.deleteGame(g.id));
  }
}
function removePlayer(p: Player) {
  if (confirm(`Delete ${p.name} for good?`)) void act(() => api.deletePlayer(p.id));
}
</script>

<template>
  <AppBar title="Admin" back="/" />
  <main class="page">
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div v-if="state === 'loading'" class="skel" style="height: 120px" />

    <form v-else-if="state === 'locked'" class="field col" @submit.prevent="unlock">
      <label for="admin-token" class="lbl">Admin token</label>
      <input id="admin-token" v-model="token" type="password" autocomplete="current-password" />
      <button type="submit" class="btn pri" :disabled="!token.trim() || busy">Enter</button>
    </form>

    <template v-else>
      <h2 class="lbl">Password</h2>
      <div class="panel">
        <label class="row">
          <span class="grow">Require a password for the whole site</span>
          <input v-model="requirePassword" type="checkbox" :disabled="busy" @change="toggle" />
        </label>
        <form v-if="requirePassword" class="row field" @submit.prevent="savePassword">
          <label for="new-pw" class="sr">{{ passwordSet ? 'New password' : 'Password' }}</label>
          <input
            id="new-pw"
            v-model="newPassword"
            type="password"
            autocomplete="new-password"
            minlength="6"
            maxlength="128"
            :placeholder="passwordSet ? 'New password' : 'Password, 6+ characters'"
          />
          <button type="submit" class="btn" :disabled="newPassword.length < 6 || busy">
            {{ passwordSet ? 'Change' : 'Set' }}
          </button>
        </form>
      </div>
      <p v-if="!passwordSet" class="mut">No password is set, so anyone with the link can see the site. This page always needs the admin token.</p>

      <h2 class="lbl">Games ({{ games.length }})</h2>
      <div class="panel">
        <div v-for="g in games" :key="g.id" class="row">
          <span class="grow">
            <b>{{ getGame(g.type)?.name ?? g.type }}</b> · {{ g.players.map((p) => p.name).join(', ') }}
            <span class="mut"><br />{{ day(g.createdAt) }} · {{ g.status }} · {{ g.id }}</span>
          </span>
          <button type="button" class="btn" :disabled="busy" @click="removeGame(g)">Delete</button>
        </div>
        <p v-if="!games.length" class="row mut">No games.</p>
      </div>

      <h2 class="lbl">Players ({{ players.length }})</h2>
      <div class="panel">
        <div v-for="p in players" :key="p.id" class="row">
          <span class="dot" :style="{ '--c': `var(--${p.color})` }" />
          <span class="grow">{{ p.name }} <span class="mut">· {{ p.games }} game{{ p.games === 1 ? '' : 's' }}</span></span>
          <button
            type="button"
            class="btn"
            :disabled="busy || p.games > 0"
            :title="p.games ? 'Delete their games first' : undefined"
            @click="removePlayer(p)"
          >
            Delete
          </button>
        </div>
      </div>
      <p class="mut">A player in any game can't be deleted. Delete their games first.</p>
    </template>
  </main>
</template>

<style scoped>
.field { display: flex; gap: 8px; }
.col { flex-direction: column; }
.field input { flex: 1; min-width: 0; min-height: 46px; border-radius: 12px; border: 1px solid var(--line-2); background: var(--surface); color: var(--ink); padding: 0 12px; font: inherit; }
input[type='checkbox'] { width: 22px; height: 22px; accent-color: var(--accent); }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
</style>
