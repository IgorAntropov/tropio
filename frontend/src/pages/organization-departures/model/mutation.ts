import { ref } from 'vue';
import {
  identityApi,
  IdentityResponseError,
  useIdentityAction,
} from '@fsd/shared/api';
import { workspaceMemberKey } from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';

type Mutation = { csrf: string; key: string; signal: AbortSignal };

export function useOrganizationMutation() {
  const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
  const action = useIdentityAction();
  const uncertain = ref(false);
  let key = '';

  function clear() {
    key = '';
    uncertain.value = false;
    action.reset();
  }

  async function save<T>(send: (mutation: Mutation) => Promise<T>, accept: (result: T) => void) {
    let submitted = false;
    const done = await action.run(async (signal) => {
      const viewer = member.value?.id;
      const profile = await identityApi.me(signal);
      if (!viewer || viewer !== profile.id || viewer !== member.value?.id) {
        throw new IdentityResponseError(401, 'SESSION_REQUIRED');
      }
      key ||= crypto.randomUUID();
      submitted = true;
      const result = await send({ csrf: profile.csrf_token, signal, key });
      signal.throwIfAborted();
      if (viewer !== member.value?.id) {
        throw new IdentityResponseError(401, 'SESSION_REQUIRED');
      }
      return result;
    }, (result) => {
      clear();
      accept(result);
    });
    if (!done && submitted) {
      uncertain.value = !action.problem.value || action.problem.value.status >= 500;
      if (!uncertain.value) {
        key = '';
      }
    }
  }

  return {
    ...action,
    save,
    clear,
    uncertain,
  };
}
