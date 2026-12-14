<script setup lang="ts">
import { PhBookmarkSimple } from '@phosphor-icons/vue';
import {
  browserSession,
  readFailureStatus,
} from '@fsd/shared/api';
import { poiSavesApi } from '@fsd/shared/api/poi-saves';
import {
  savedPoisPath,
  workspaceConfirmedKey,
  workspaceMemberKey,
} from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import { UiButton } from '@fsd/shared/ui/kit';

const props = defineProps<{ poiId: string; returnToSaved?: boolean }>();
const emit = defineEmits<{ unavailable: []; countUnavailable: [poiId: string] }>();
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const confirmed = useState<boolean | null>(workspaceConfirmedKey, () => null);
const viewer = computed(() => {
  const profile = browserSession?.profile.value;
  return profile === undefined ? (confirmed.value ? member.value?.id ?? null : null) : profile?.id ?? null;
});
const saved = ref<boolean>();
const publicCount = ref<number | null>(null);
const pending = ref(false);
const issue = ref<'read' | 'write'>();
const numberFormat = new Intl.NumberFormat('ru-RU');
let request: AbortController | undefined;

const placePath = computed(() => `/pois/${props.poiId}`);
const login = computed(() => ({
  path: '/login',
  query: { returnTo: props.returnToSaved ? `${placePath.value}?${new URLSearchParams({ returnTo: savedPoisPath })}` : placePath.value },
}));

async function update(next?: boolean) {
  const owner = viewer.value;
  if (!owner || pending.value) {
    return;
  }
  const controller = new AbortController();
  request = controller;
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
  pending.value = true;
  issue.value = undefined;
  try {
    const result = next === undefined
      ? await poiSavesApi.get(props.poiId, signal)
      : await poiSavesApi.set(props.poiId, next, owner, signal);
    signal.throwIfAborted();
    saved.value = result.saved;
  }
  catch (error) {
    if (!controller.signal.aborted) {
      if (readFailureStatus(error) === 404) {
        emit('unavailable');
      }
      else {
        issue.value = next === undefined ? 'read' : 'write';
      }
    }
  }
  finally {
    if (request === controller) {
      request = undefined;
      pending.value = false;
    }
  }
}

onMounted(() => {
  watch(() => props.poiId, async (id, _, cleanup) => {
    publicCount.value = null;
    const controller = new AbortController();
    cleanup(() => controller.abort());
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
    try {
      const { saved_count_floor } = await poiSavesApi.publicCount(id, signal);
      signal.throwIfAborted();
      publicCount.value = saved_count_floor;
    }
    catch (error) {
      if (!signal.aborted && readFailureStatus(error) === 404) {
        emit('countUnavailable', id);
      }
    }
  }, { immediate: true, flush: 'sync' });
  watch([() => props.poiId, viewer], () => {
    request?.abort();
    pending.value = false;
    saved.value = undefined;
    issue.value = undefined;
    void update();
  }, { immediate: true, flush: 'sync' });
});
onBeforeUnmount(() => request?.abort());
</script>

<template>
  <div class="poi-save-action">
    <div class="poi-save-action-row">
      <NuxtLink
        v-if="!viewer"
        class="tk-button tk-ui-button"
        :prefetch="false"
        :to="login"
      >
        <PhBookmarkSimple aria-hidden="true" size="20" />
        Сохранить место
      </NuxtLink>
      <UiButton
        v-else
        :aria-label="issue === 'read' ? 'Проверить сохранение' : saved ? 'Сохранено. Убрать из сохранённых' : undefined"
        :disabled="saved === undefined && issue !== 'read'"
        :loading="pending"
        @click="update(saved === undefined ? undefined : !saved)"
      >
        <template #leading><PhBookmarkSimple aria-hidden="true" size="20" :weight="saved ? 'fill' : 'regular'" /></template>
        {{ issue === 'read' ? 'Проверить сохранение' : saved ? 'Сохранено' : 'Сохранить место' }}
      </UiButton>
      <span v-if="publicCount !== null" class="tk-muted">{{ numberFormat.format(publicCount) }}+ сохранений</span>
    </div>
    <p v-if="issue" class="tk-field-error" role="alert">
      {{ issue === 'read' ? 'Не удалось проверить сохранение.' : 'Не удалось изменить сохранение. Повтори попытку.' }}
    </p>
    <span v-if="saved" class="tk-sr-only" role="status">Место сохранено</span>
  </div>
</template>

<style scoped>
.poi-save-action { display: grid; justify-self: start; max-inline-size: 100%; gap: var(--tk-space-1); }
.poi-save-action-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tk-space-2) var(--tk-space-3); }
.poi-save-action-row > .tk-ui-button { inline-size: auto; }
.poi-save-action a { text-decoration: none; }
.poi-save-action p { margin: 0; }
</style>
