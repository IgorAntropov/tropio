import {
  browserSession,
  conversationsApi,
  readFailureStatus,
} from '@fsd/shared/api';
import {
  computed,
  onScopeDispose,
  ref,
  watch,
} from 'vue';

export type ConversationTarget = { kind: 'direct' | 'trip'; targetId: string; viewerId: string };

export function useOpenConversation(target: () => ConversationTarget, navigate: (path: string) => unknown) {
  const pending = ref(false);
  const issue = ref<'chats.openUnavailable' | 'chats.openError'>();
  const sessionProfile = computed(() => browserSession?.profile.value);
  const ready = computed(() => sessionProfile.value?.id === target().viewerId && Boolean(sessionProfile.value?.csrf_token));
  let active: AbortController | undefined;

  function cancel() {
    active?.abort();
    active = undefined;
    pending.value = false;
    issue.value = undefined;
  }

  watch([() => target().kind, () => target().targetId, () => target().viewerId, sessionProfile], cancel, { flush: 'sync' });
  onScopeDispose(cancel);

  async function open() {
    const session = browserSession;
    const profile = sessionProfile.value;
    if (!session || !profile || !ready.value || active) {
      return;
    }
    const { kind, targetId, viewerId } = target();
    const request = new AbortController();
    const revision = session.revision();
    const current = () => !request.signal.aborted && session.revision() === revision && session.profile.value?.id === viewerId;
    active = request;
    pending.value = true;
    issue.value = undefined;
    try {
      const openTarget = kind === 'direct' ? conversationsApi.openDirect : conversationsApi.openTrip;
      const chat = await openTarget(targetId, profile.csrf_token, request.signal);
      if (current()) {
        await navigate('/chats/' + encodeURIComponent(chat.id));
      }
    }
    catch (error) {
      if (current()) {
        const status = readFailureStatus(error);
        issue.value = status === 404 || status === 410 ? 'chats.openUnavailable' : 'chats.openError';
      }
    }
    finally {
      if (active === request) {
        active = undefined;
        pending.value = false;
      }
    }
  }

  return {
    ready,
    pending,
    issue,
    open,
    cancel,
  };
}
