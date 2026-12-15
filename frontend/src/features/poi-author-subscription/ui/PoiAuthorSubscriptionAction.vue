<script setup lang="ts">
import { PhBellSimple } from '@phosphor-icons/vue';
import {
  browserSession,
  readFailureStatus,
} from '@fsd/shared/api';
import { poiAuthorSubscriptionsApi } from '@fsd/shared/api/poi-author-subscriptions';
import {
  poiAuthorSubscriptionAnchor,
  workspaceConfirmedKey,
  workspaceMemberKey,
} from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import { UiButton } from '@fsd/shared/ui/kit';

const props = defineProps<{ authorId: string; returnPath: string }>();
const route = useRoute();
const button = useTemplateRef<InstanceType<typeof UiButton>>('button');
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const confirmed = useState<boolean | null>(workspaceConfirmedKey, () => null);
const viewer = computed(() => {
  const profile = browserSession?.profile.value;
  return profile === undefined ? (confirmed.value ? member.value?.id ?? null : null) : profile?.id ?? null;
});
const guest = computed(() => browserSession?.profile.value === null || (confirmed.value === false && !viewer.value));
const subscribed = ref<boolean>();
const pending = ref(true);
const failed = ref(false);
const unavailable = ref(false);
const announcement = ref('');
const label = computed(() => subscribed.value ? 'Отписаться от мест' : 'Подписаться на места');
const hash = '#' + poiAuthorSubscriptionAnchor;
const returnTo = computed(() => props.returnPath + hash);
const login = computed(() => ({ path: '/login', query: { returnTo: returnTo.value } }));
let active: AbortController | undefined;
let returnFocus = false;

async function update(desired?: boolean) {
  const owner = viewer.value;
  if (!owner || owner === props.authorId || active) {
    return;
  }
  const author = props.authorId;
  const revision = browserSession?.revision();
  const request = new AbortController();
  const element = button.value?.$el as HTMLElement | undefined;
  const restoreFocus = document.activeElement === element;
  const current = () => !request.signal.aborted && browserSession?.revision() === revision;
  const deadline = () => AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]);
  active = request;
  pending.value = true;
  failed.value = false;
  announcement.value = '';
  try {
    let result;
    if (desired === undefined) {
      result = await poiAuthorSubscriptionsApi.get(author, deadline());
    }
    else {
      try {
        result = await poiAuthorSubscriptionsApi.set(author, desired, owner, deadline());
      }
      catch (error) {
        if (!current() || readFailureStatus(error) === 404) {
          throw error;
        }
        result = await poiAuthorSubscriptionsApi.get(author, deadline());
      }
    }
    if (current()) {
      subscribed.value = result.subscribed;
      failed.value = desired !== undefined && result.subscribed !== desired;
      if (desired !== undefined && !failed.value) {
        announcement.value = result.subscribed ? 'Подписка на новые места автора оформлена' : 'Подписка отключена';
      }
    }
  }
  catch (error) {
    if (current()) {
      unavailable.value = readFailureStatus(error) === 404;
      subscribed.value = undefined;
      failed.value = !unavailable.value;
    }
  }
  finally {
    if (active === request) {
      active = undefined;
      pending.value = false;
      await nextTick();
      const target = button.value?.$el as HTMLButtonElement | undefined;
      if (current() && target?.isConnected && !target.disabled && (returnFocus
        || (restoreFocus && (document.activeElement === document.body || document.activeElement === target)))) {
        returnFocus = false;
        target.focus();
      }
    }
  }
}

onMounted(() => {
  returnFocus = route.hash === hash && route.path === props.returnPath;
  watch([() => props.authorId, viewer], () => {
    active?.abort();
    active = undefined;
    pending.value = Boolean(viewer.value);
    subscribed.value = undefined;
    failed.value = false;
    unavailable.value = false;
    announcement.value = '';
    void update();
  }, { immediate: true, flush: 'sync' });
});
onBeforeUnmount(() => active?.abort());
</script>

<template>
  <div
    v-if="!unavailable && viewer !== authorId"
    :id="poiAuthorSubscriptionAnchor"
    class="poi-author-subscription"
  >
    <NuxtLink
      v-if="guest"
      class="tk-button tk-ui-button"
      :prefetch="false"
      :to="login"
    >
      <PhBellSimple aria-hidden="true" size="20" />
      Подписаться на места
    </NuxtLink>
    <UiButton
      v-else
      ref="button"
      :disabled="!viewer"
      :loading="pending"
      @click="update(subscribed === undefined ? undefined : !subscribed)"
    >
      <template #leading><PhBellSimple aria-hidden="true" size="20" :weight="subscribed ? 'fill' : 'regular'" /></template>
      {{ subscribed === undefined && failed ? 'Проверить подписку' : label }}
    </UiButton>
    <p v-if="failed" class="tk-field-error" role="alert">
      {{ subscribed === undefined ? 'Не удалось проверить подписку.' : 'Не удалось изменить подписку. Повтори попытку.' }}
    </p>
    <span class="tk-sr-only" role="status">{{ announcement }}</span>
  </div>
</template>

<style scoped>
.poi-author-subscription { display: grid; justify-items: start; gap: var(--tk-space-1); min-inline-size: 0; }
.poi-author-subscription .tk-button { inline-size: auto; max-inline-size: 100%; }
.poi-author-subscription a { text-decoration: none; }
.poi-author-subscription p { margin: 0; }
</style>
