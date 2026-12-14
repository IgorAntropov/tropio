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
const emit = defineEmits<{ unavailable: [] }>();
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const confirmed = useState<boolean | null>(workspaceConfirmedKey, () => null);
const viewer = computed(() => {
  const profile = browserSession?.profile.value;
  return profile === undefined ? (confirmed.value ? member.value?.id ?? null : null) : profile?.id ?? null;
});
const saved = ref<boolean>();
const pending = ref(false);
const issue = ref<'read' | 'write'>();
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
    <p v-if="issue" class="tk-field-error" role="alert">
      {{ issue === 'read' ? 'Не удалось проверить сохранение.' : 'Не удалось изменить сохранение. Повтори попытку.' }}
    </p>
    <span v-if="saved" class="tk-sr-only" role="status">Место сохранено</span>
  </div>
</template>

<style scoped>
.poi-save-action { display: grid; justify-self: start; max-inline-size: 100%; gap: var(--tk-space-1); }
.poi-save-action a { text-decoration: none; }
.poi-save-action p { margin: 0; }
</style>
