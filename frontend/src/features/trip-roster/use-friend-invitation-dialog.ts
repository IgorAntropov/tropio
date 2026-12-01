import {
  canRetryRead,
  friendInvitationsApi,
  identityApi,
  readFailureStatus,
} from '@fsd/shared/api';
import type { TripFriendInvitationCandidate } from '@fsd/shared/api';
import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue';
import type { Ref } from 'vue';

type Candidate = TripFriendInvitationCandidate;
type LoadMode = 'initial' | 'more' | 'refresh';
type Command = { candidate: Candidate; key: string };

const timeout = 10_000;

export function canSelectForInvitation(candidate: Candidate) {
  return candidate.status === 'available' || candidate.status === 'declined';
}

export function useFriendInvitationDialog(open: Ref<boolean>, context: { tripId: string; viewerId: string }, onSessionMismatch: () => void) {
  const query = ref('');
  const items = shallowRef<Candidate[]>([]);
  const cursor = ref<string | null>(null);
  const selectedId = ref<string>();
  const selected = computed(() => items.value.find(candidate => candidate.user.id === selectedId.value));
  const loading = ref(false);
  const loadingMore = ref(false);
  const saving = ref(false);
  const issue = ref<'sendFailed' | 'revokeFailed' | 'changed' | 'unavailable'>();
  const feedback = ref<'sent' | 'revoked'>();
  const readIssue = shallowRef<{ mode: LoadMode; status: number }>();
  const canWrite = computed(() => !loading.value && !saving.value && readIssue.value?.mode !== 'refresh');
  const canSend = computed(() => canWrite.value && !!selected.value && canSelectForInvitation(selected.value));
  let listRequest: AbortController | undefined;
  let writeRequest: AbortController | undefined;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let pages = 0;
  let command: Command | undefined;

  function cancelList() {
    clearTimeout(searchTimer);
    listRequest?.abort();
    loadingMore.value = false;
  }

  function reset() {
    cancelList();
    writeRequest?.abort();
    command = undefined;
    query.value = '';
    items.value = [];
    cursor.value = null;
    selectedId.value = undefined;
    issue.value = undefined;
    feedback.value = undefined;
    readIssue.value = undefined;
    loading.value = false;
    saving.value = false;
    pages = 0;
  }

  function viewerMatches(id: string) {
    if (id === context.viewerId) {
      return true;
    }
    open.value = false;
    onSessionMismatch();
    return false;
  }

  async function load(mode: LoadMode = 'initial') {
    if (!open.value || (mode === 'more' && (!cursor.value || loading.value || loadingMore.value || saving.value))) {
      return;
    }
    cancelList();
    const controller = listRequest = new AbortController();
    const { signal } = controller;
    const append = mode === 'more';
    const rows = new Map(append ? items.value.map(candidate => [candidate.user.id, candidate]) : []);
    let next = append ? cursor.value : null;
    const depth = mode === 'refresh' ? Math.max(1, pages) : 1;
    let count = 0;
    loading.value = !append;
    loadingMore.value = append;
    readIssue.value = undefined;
    try {
      for (let index = 0; index < depth; index++) {
        const page = await friendInvitationsApi.candidates(context.tripId, {
          q: query.value.trim(),
          cursor: next ?? undefined,
        }, AbortSignal.any([signal, AbortSignal.timeout(timeout)]));
        signal.throwIfAborted();
        if (!viewerMatches(page.viewer_id)) {
          return;
        }
        if (next && next === page.next_cursor) {
          throw new Error('Friend invitation pagination cursor did not advance');
        }
        for (const candidate of page.items) {
          rows.set(candidate.user.id, candidate);
        }
        next = page.next_cursor;
        count++;
        if (!next) {
          break;
        }
      }
      items.value = [...rows.values()];
      cursor.value = next;
      pages = append ? pages + count : count;
      if (mode === 'refresh' && (!selected.value || !canSelectForInvitation(selected.value))) {
        selectedId.value = undefined;
      }
    }
    catch (error) {
      if (!signal.aborted) {
        const status = readFailureStatus(error);
        if (status === 401) {
          open.value = false;
          onSessionMismatch();
        }
        else {
          readIssue.value = { mode, status };
        }
      }
    }
    finally {
      if (listRequest === controller && !signal.aborted) {
        loading.value = false;
        loadingMore.value = false;
      }
    }
  }

  function select(candidate: Candidate) {
    if (!canWrite.value || !canSelectForInvitation(candidate) || selectedId.value === candidate.user.id) {
      return;
    }
    selectedId.value = candidate.user.id;
    command = undefined;
    issue.value = undefined;
    feedback.value = undefined;
  }

  function replaceCandidate(candidate: Candidate) {
    items.value = items.value.map(item => item.user.id === candidate.user.id ? candidate : item);
  }

  async function update(candidate: Candidate, action: 'send' | 'revoke') {
    if (!open.value || !canWrite.value || (action === 'send' && !canSend.value)
      || (action === 'revoke' && (candidate.status !== 'sent' || !candidate.invitation_id))) {
      return;
    }
    cancelList();
    const controller = writeRequest = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]);
    let refresh = false;
    saving.value = true;
    issue.value = undefined;
    feedback.value = undefined;
    try {
      const session = await identityApi.me(signal);
      signal.throwIfAborted();
      if (!viewerMatches(session.id)) {
        return;
      }
      const options = { csrf: session.csrf_token, signal };
      if (action === 'revoke') {
        await friendInvitationsApi.revoke(context.tripId, candidate.invitation_id!, options);
        signal.throwIfAborted();
        feedback.value = 'revoked';
        refresh = true;
      }
      else {
        command ??= { candidate, key: crypto.randomUUID() };
        const result = await friendInvitationsApi.send(context.tripId, {
          recipient_user_id: command.candidate.user.id,
          candidate_version: command.candidate.candidate_version,
        }, { ...options, key: command.key });
        signal.throwIfAborted();
        command = undefined;
        selectedId.value = undefined;
        if (result.status === 'sent') {
          replaceCandidate({ ...candidate, invitation_id: result.invitation_id, status: 'sent' });
          feedback.value = 'sent';
        }
        else {
          refresh = true;
        }
      }
    }
    catch (error) {
      if (!controller.signal.aborted) {
        const status = readFailureStatus(error);
        if (status === 401) {
          open.value = false;
          onSessionMismatch();
        }
        else if (canRetryRead(status)) {
          issue.value = action === 'send' ? 'sendFailed' : 'revokeFailed';
        }
        else {
          if (action === 'send') {
            command = undefined;
          }
          issue.value = status === 409 ? 'changed' : 'unavailable';
          refresh = status === 409 || status === 404;
        }
      }
    }
    finally {
      if (writeRequest === controller && !controller.signal.aborted) {
        if (refresh) {
          await load('refresh');
        }
        if (!controller.signal.aborted) {
          saving.value = false;
        }
      }
    }
  }

  async function send() {
    if (selected.value) {
      await update(selected.value, 'send');
    }
  }

  watch(open, (shown) => {
    if (shown) {
      void load();
    }
    else {
      reset();
    }
  }, { immediate: true });
  watch(query, () => {
    if (!open.value) {
      return;
    }
    cancelList();
    items.value = [];
    cursor.value = null;
    selectedId.value = undefined;
    command = undefined;
    readIssue.value = undefined;
    issue.value = undefined;
    feedback.value = undefined;
    loading.value = true;
    searchTimer = setTimeout(() => void load(), 250);
  }, { flush: 'sync' });
  watch(() => [context.tripId, context.viewerId], () => {
    open.value = false;
  });
  onScopeDispose(() => {
    cancelList();
    writeRequest?.abort();
  });

  return {
    query,
    items,
    cursor,
    selectedId,
    loading,
    loadingMore,
    saving,
    issue,
    feedback,
    readIssue,
    canWrite,
    canSend,
    load,
    select,
    send,
    revoke: (candidate: Candidate) => update(candidate, 'revoke'),
  };
}
