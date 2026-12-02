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
  const canWriteDirect = ref(false);
  const sessionProfile = computed(() => browserSession?.profile.value);
  const sessionReady = computed(() => sessionProfile.value?.id === target().viewerId && Boolean(sessionProfile.value?.csrf_token));
  const ready = computed(() => sessionReady.value && (target().kind === 'trip' || canWriteDirect.value));
  let active: AbortController | undefined;
  let checkingAccess: AbortController | undefined;

  function clearAccess() {
    checkingAccess?.abort();
    checkingAccess = undefined;
    canWriteDirect.value = false;
  }

  function cancel() {
    clearAccess();
    active?.abort();
    active = undefined;
    pending.value = false;
    issue.value = undefined;
  }

  async function refreshAccess() {
    const { kind, targetId } = target();
    if (kind !== 'direct' || !sessionReady.value || checkingAccess) {
      return;
    }
    const request = new AbortController();
    checkingAccess = request;
    canWriteDirect.value = false;
    const access = await conversationsApi.directAccess(targetId, request.signal).catch(() => undefined);
    if (checkingAccess !== request) {
      return;
    }
    checkingAccess = undefined;
    canWriteDirect.value = access?.can_send === true;
    if (canWriteDirect.value) {
      issue.value = undefined;
    }
  }

  watch([() => target().kind, () => target().targetId, () => target().viewerId, sessionProfile], () => {
    cancel();
    void refreshAccess();
  }, { flush: 'sync', immediate: true });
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
        if (kind === 'direct' && chat.can_send !== true) {
          clearAccess();
          issue.value = chat.can_send === false ? 'chats.openUnavailable' : 'chats.openError';
        }
        else {
          await navigate('/chats/' + encodeURIComponent(chat.id));
        }
      }
    }
    catch (error) {
      if (current()) {
        const status = readFailureStatus(error);
        if (kind === 'direct' && (status === 404 || status === 410)) {
          clearAccess();
        }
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
    refreshAccess,
  };
}
