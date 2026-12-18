import {
  ref,
  shallowRef,
} from 'vue';
import {
  browserSession,
  identityApi,
  IdentityResponseError,
  organizationsApi,
  useIdentityAction,
} from '@fsd/shared/api';
import type {
  DepartureChangePreview,
  DepartureChangeRequest,
  DepartureChangeResult,
  OrganizationDeparture,
} from '@fsd/shared/api';
import {
  readChangeAttempt,
  storeChangeAttempt,
} from './change-attempt';
import type { ChangeAttempt } from './change-attempt';

type Review = { preview: DepartureChangePreview; explanation: string };

function waitForNextStatus(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const timeout = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, 750);
    function stop() {
      clearTimeout(timeout);
      reject(signal.reason);
    }
    signal.addEventListener('abort', stop, { once: true });
  });
}

export function useDepartureChange(
  source: () => OrganizationDeparture,
  viewer: () => string | undefined,
  refresh: () => void,
  accessLost: () => void,
  changed: (result: DepartureChangeResult) => void,
) {
  const request = useIdentityAction();
  const review = shallowRef<Review>();
  const result = shallowRef<DepartureChangeResult>();
  const attempt = shallowRef<ChangeAttempt>();
  const code = ref<string>();

  function reset() {
    const user = viewer();
    attempt.value = user ? readChangeAttempt(user, source()) : undefined;
    review.value = undefined;
    result.value = undefined;
    code.value = undefined;
    request.reset();
  }

  function edit() {
    review.value = undefined;
    code.value = undefined;
    request.reset();
  }

  function assertViewer(user?: string) {
    if (!user || user !== viewer()) {
      throw new IdentityResponseError(401, 'SESSION_REQUIRED');
    }
    return user;
  }

  async function session(signal: AbortSignal) {
    const user = assertViewer(viewer());
    const profile = await identityApi.me(signal);
    assertViewer(profile.id === user ? user : undefined);
    signal.throwIfAborted();
    return { user, csrf: profile.csrf_token };
  }

  function handleError(confirmed: boolean) {
    const problem = request.problem.value;
    code.value = problem?.code;
    if (problem?.code === 'CSRF_REJECTED') {
      browserSession?.invalidateProfile();
      return;
    }
    if (confirmed && problem && problem.status < 500 && ![408, 429].includes(problem.status)) {
      const user = viewer();
      if (user) {
        storeChangeAttempt(user, source());
      }
      attempt.value = undefined;
      review.value = undefined;
      refresh();
    }
    if (problem && [401, 403, 404].includes(problem.status)) {
      accessLost();
    }
  }

  async function preview(body: DepartureChangeRequest) {
    code.value = undefined;
    const departure = source();
    const done = await request.run(async (signal) => {
      const { csrf, user } = await session(signal);
      const response = await organizationsApi.previewChange(departure, body, { csrf, signal });
      assertViewer(user);
      return response;
    }, (response) => {
      review.value = { preview: response, explanation: body.explanation ?? '' };
    });
    if (!done) {
      handleError(false);
    }
  }

  async function confirm(explanation = '') {
    if (request.pending.value || (!attempt.value && !review.value)) {
      return;
    }
    const departure = source();
    code.value = undefined;
    const done = await request.run(async (signal) => {
      const user = assertViewer(viewer());
      let active = attempt.value;
      if (!active?.operation) {
        const { csrf } = await session(signal);
        if (!active && review.value) {
          const previous = review.value;
          if (previous.preview.action === 'reschedule' && explanation !== previous.explanation) {
            const updated = await organizationsApi.previewChange(departure, {
              action: 'reschedule',
              new_start_date: previous.preview.new_start_date,
              ...(explanation ? { explanation } : {}),
            }, { csrf, signal });
            assertViewer(user);
            review.value = { preview: updated, explanation };
            return;
          }
          active = { action: review.value.preview.action, key: crypto.randomUUID(), token: review.value.preview.preview_token };
          attempt.value = active;
          storeChangeAttempt(user, departure, active);
        }
        if (!active) {
          return;
        }
        const accepted = await organizationsApi.confirmChange(departure, active.token, { csrf, key: active.key, signal });
        assertViewer(user);
        if (accepted.action === 'cancel') {
          return accepted;
        }
        active = { ...active, operation: accepted.operation_id };
        attempt.value = active;
        storeChangeAttempt(user, departure, active);
      }
      const operation = active.operation!;
      const until = Date.now() + 130_000;
      do {
        const status = await organizationsApi.changeStatus(departure, operation, signal);
        assertViewer(user);
        if (status.status !== 'pending') {
          return status;
        }
        await waitForNextStatus(signal);
      } while (Date.now() < until);
      throw new IdentityResponseError(503, 'DEPENDENCY_UNAVAILABLE');
    }, (received) => {
      if (!received) {
        return;
      }
      const user = viewer();
      if (user) {
        storeChangeAttempt(user, departure);
      }
      attempt.value = undefined;
      if ('status' in received && received.status === 'failed') {
        review.value = undefined;
        code.value = received.code;
      }
      else {
        result.value = received;
        changed(received);
      }
      refresh();
    });
    if (!done) {
      handleError(!!attempt.value || !!review.value);
    }
  }

  return {
    ...request,
    review,
    result,
    attempt,
    code,
    reset,
    edit,
    preview,
    confirm,
  };
}
