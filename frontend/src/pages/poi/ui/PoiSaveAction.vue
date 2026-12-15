<script setup lang="ts">
import { PhBookmarkSimple } from '@phosphor-icons/vue';
import {
  PoiSaveRemovalDialog,
  usePoiSaveRemoval,
} from '@fsd/features/poi-save-removal';
import {
  browserSession,
  readFailureStatus,
} from '@fsd/shared/api';
import { poiPublicCountsApi } from '@fsd/shared/api/poi-public-counts';
import { poiSavesApi } from '@fsd/shared/api/poi-saves';
import {
  workspaceConfirmedKey,
  workspaceMemberKey,
} from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import { UiButton } from '@fsd/shared/ui/kit';

const props = defineProps<{ poiId: string; placeName: string; returnToSaved?: string }>();
const emit = defineEmits<{ unavailable: []; countUnavailable: [poiId: string] }>();
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const confirmed = useState<boolean | null>(workspaceConfirmedKey, () => null);
const viewer = computed(() => {
  const profile = browserSession?.profile.value;
  return profile === undefined ? (confirmed.value ? member.value?.id ?? null : null) : profile?.id ?? null;
});
const saved = ref<boolean>();
const publicSaveCount = ref<number | null>(null);
const publicTripUseCount = ref<number | null>(null);
const counters = [
  { value: publicSaveCount, read: poiPublicCountsApi.saves },
  { value: publicTripUseCount, read: poiPublicCountsApi.tripUses },
];
const pending = ref(false);
const issue = ref<'read' | 'write'>();
const { warning, confirm, cancel, remove } = usePoiSaveRemoval();
const saveButton = useTemplateRef<InstanceType<typeof UiButton>>('saveButton');
const numberFormat = new Intl.NumberFormat('ru-RU');
let request: AbortController | undefined;

const placePath = computed(() => `/pois/${props.poiId}`);
const login = computed(() => ({
  path: '/login',
  query: { returnTo: props.returnToSaved ? `${placePath.value}?${new URLSearchParams({ returnTo: props.returnToSaved })}` : placePath.value },
}));

function restoreRemovalFocus() {
  requestAnimationFrame(() => {
    const button = saveButton.value?.$el;
    const active = document.activeElement;
    if (button instanceof HTMLButtonElement && button.isConnected
      && (active === document.body || active?.closest('dialog:not([open])'))) {
      button.focus({ preventScroll: true });
    }
  });
}

async function update(next?: boolean) {
  const owner = viewer.value;
  if (!owner || pending.value) {
    return;
  }
  const controller = new AbortController();
  request = controller;
  pending.value = true;
  issue.value = undefined;
  try {
    if (next === false) {
      if (await remove(props.poiId, owner, controller.signal, props.placeName)) {
        controller.signal.throwIfAborted();
        saved.value = false;
      }
      return;
    }
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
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
  watch(() => props.poiId, (id, _, cleanup) => {
    const controller = new AbortController();
    cleanup(() => controller.abort());
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
    let revalidating = false;
    async function load({ value, read }: typeof counters[number]) {
      value.value = null;
      try {
        const count = await read(id, signal);
        signal.throwIfAborted();
        value.value = count;
      }
      catch (error) {
        if (!revalidating && !signal.aborted && readFailureStatus(error) === 404) {
          revalidating = true;
          emit('countUnavailable', id);
        }
      }
    }
    for (const counter of counters) {
      void load(counter);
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
        ref="saveButton"
        :aria-label="issue === 'read' ? 'Проверить сохранение' : saved ? 'Сохранено. Убрать из сохранённых' : undefined"
        :disabled="saved === undefined && issue !== 'read'"
        :loading="pending && !warning"
        @click="update(saved === undefined ? undefined : !saved)"
      >
        <template #leading><PhBookmarkSimple aria-hidden="true" size="20" :weight="saved ? 'fill' : 'regular'" /></template>
        {{ issue === 'read' ? 'Проверить сохранение' : saved ? 'Сохранено' : 'Сохранить место' }}
      </UiButton>
      <span v-if="publicSaveCount !== null" class="tk-muted">{{ numberFormat.format(publicSaveCount) }}+ сохранений</span>
    </div>
    <span v-if="publicTripUseCount !== null" class="tk-muted">{{ numberFormat.format(publicTripUseCount) }}+ человек добавили в поездки</span>
    <p v-if="issue" class="tk-field-error" role="alert">
      {{ issue === 'read' ? 'Не удалось проверить сохранение.' : 'Не удалось изменить сохранение. Повтори попытку.' }}
    </p>
    <span v-if="saved" class="tk-sr-only" role="status">Место сохранено</span>
    <PoiSaveRemovalDialog
      :warning="warning"
      @cancel="cancel"
      @closed="restoreRemovalFocus"
      @confirm="confirm"
    />
  </div>
</template>

<style scoped>
.poi-save-action { display: grid; justify-self: start; max-inline-size: 100%; gap: var(--tk-space-1); }
.poi-save-action-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tk-space-2) var(--tk-space-3); }
.poi-save-action-row > .tk-ui-button { inline-size: auto; }
.poi-save-action a { text-decoration: none; }
.poi-save-action p { margin: 0; }
</style>
