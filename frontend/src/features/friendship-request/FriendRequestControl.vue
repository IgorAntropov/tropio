<script setup lang="ts">
import { useAccountSessionRecovery } from '@fsd/entities/traveler';
import {
  friendshipApi,
  identityApi,
  IdentityResponseError,
} from '@fsd/shared/api';
import type { FriendshipState } from '@fsd/shared/api';
import {
  UiButton,
  UiSkeleton,
} from '@fsd/shared/ui/kit';

const props = defineProps<{ userId: string; viewerId: string }>();
const { t } = useI18n();
const recover = useAccountSessionRecovery();
const relationship = ref<FriendshipState>();
const issue = ref('');
const sending = ref(false);
const controls = useTemplateRef('controls');
let request: AbortController | undefined;
let sendKey: string | undefined;

function clear() {
  request?.abort();
  request = undefined;
  sendKey = undefined;
  issue.value = '';
  relationship.value = undefined;
  sending.value = false;
}

async function load(send: boolean = false) {
  if (request || (send && relationship.value !== 'none')) {
    return;
  }
  const controller = new AbortController();
  request = controller;
  const { signal } = controller;
  const { userId, viewerId } = props;
  const focused = send && !!controls.value?.contains(document.activeElement);
  sending.value = send;
  issue.value = '';
  try {
    const result = send
      ? await sendWithSession(userId, viewerId, signal)
      : await friendshipApi.status(userId, signal);
    signal.throwIfAborted();
    if (!result || result.viewer_id !== viewerId) {
      recover();
      return;
    }
    relationship.value = result.state;
    if (send) {
      sendKey = undefined;
      if (result.state === 'none') {
        issue.value = 'friendships.errors.handled';
      }
    }
  }
  catch (failure) {
    if (!signal.aborted) {
      if (failure instanceof IdentityResponseError && failure.code === 'SESSION_REQUIRED') {
        recover();
      }
      else {
        issue.value = send ? 'friendships.errors.send' : 'friendships.errors.state';
      }
    }
  }
  finally {
    if (request === controller) {
      request = undefined;
      sending.value = false;
      await nextTick();
      if (focused && !signal.aborted && document.activeElement === document.body) {
        controls.value?.querySelector<HTMLElement>('a, button:not(:disabled), [tabindex="-1"]')?.focus({ preventScroll: true });
      }
    }
  }
}

async function sendWithSession(userId: string, viewerId: string, signal: AbortSignal) {
  const viewer = await identityApi.me(signal);
  signal.throwIfAborted();
  if (viewer.id === viewerId) {
    sendKey ??= crypto.randomUUID();
    return await friendshipApi.send(userId, viewer.csrf_token, sendKey, signal);
  }
}

function restore(event: PageTransitionEvent) {
  if (event.persisted) {
    void load();
  }
}

onMounted(() => {
  watch(() => [props.viewerId, props.userId], () => {
    clear();
    void load();
  }, { immediate: true, flush: 'sync' });
  window.addEventListener('pagehide', clear);
  window.addEventListener('pageshow', restore);
});
onBeforeUnmount(() => {
  clear();
  window.removeEventListener('pagehide', clear);
  window.removeEventListener('pageshow', restore);
});
</script>

<template>
  <div ref="controls" class="friend-request">
    <div v-if="relationship === 'none'" class="friend-request-actions">
      <UiButton
        :disabled="sending"
        variant="primary"
        @click="load(true)"
      >{{ t(sending ? 'friendships.sending' : 'friendships.send') }}</UiButton>
    </div>
    <div v-else-if="relationship === 'sent'" class="friend-request-actions">
      <strong class="friend-request-status" role="status">{{ t('friendships.sentStatus') }}</strong>
      <NuxtLink class="tk-button" :to="{ path: '/profile', query: { section: 'friends', tab: 'sent' } }">{{ t('friendships.goSent') }}</NuxtLink>
    </div>
    <div v-else-if="relationship === 'incoming'" class="friend-request-actions">
      <NuxtLink class="tk-button" :to="{ path: '/profile', query: { section: 'friends', tab: 'incoming' } }">{{ t('friendships.goIncoming') }}</NuxtLink>
    </div>
    <strong
      v-else-if="relationship === 'friends'"
      class="friend-request-status"
      role="status"
      tabindex="-1"
    >{{ t('friendships.confirmed') }}</strong>
    <template v-else-if="!issue">
      <UiSkeleton class="friend-request-placeholder" />
      <p class="tk-sr-only" role="status">{{ t('friendships.loadingState') }}</p>
    </template>
    <p v-if="issue" class="friend-request-error" role="alert">{{ t(issue) }}</p>
    <UiButton v-if="issue && !relationship" @click="load()">{{ t('identity.retry') }}</UiButton>
  </div>
</template>

<style scoped>
.friend-request { display: grid; justify-items: start; gap: var(--tk-space-2); min-block-size: var(--tk-target); }
.friend-request-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tk-space-2); }
.friend-request-actions a { text-decoration: none; }
.friend-request-status { color: var(--tk-accent); }
.friend-request > .friend-request-status { display: flex; align-items: center; }
.friend-request-placeholder { inline-size: min(11rem, 100%); block-size: var(--tk-target); }
.friend-request-error { margin: 0; color: var(--tk-danger); }
</style>
