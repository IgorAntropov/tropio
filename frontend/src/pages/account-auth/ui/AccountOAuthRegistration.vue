<script setup lang="ts">
import {
  browserSession,
  sessionEvents,
  useIdentityAction,
} from '@fsd/shared/api';
import { identityRequest } from '@fsd/shared/api/identity';
import {
  invitationFocusKey,
  invitationReturnPath,
  workspaceHome,
  workspaceReturnPath,
} from '@fsd/shared/session';

type Registration = { terms_version: string; terms_url: string; privacy_url: string };

defineProps<{ registrationLink: string }>();

const { t } = useI18n();
const focusInvitation = useState<string | undefined>(invitationFocusKey, () => undefined);
const registration = shallowRef<Registration>();
const accepted = ref(false);
const { pending, message, run } = useIdentityAction();
const endpoint = '/auth/oauth/registration';

function isDocumentLink(value: unknown): value is string {
  if (typeof value !== 'string' || /[\\\s]/.test(value)) {
    return false;
  }
  if (value.startsWith('/') && !value.startsWith('//')) {
    return true;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  }
  catch {
    return false;
  }
}

onMounted(() => run(async (signal) => {
  const result = await identityRequest<Registration>(endpoint, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  if (!result || typeof result.terms_version !== 'string' || !result.terms_version.trim()
    || !isDocumentLink(result.terms_url) || !isDocumentLink(result.privacy_url)) {
    throw new Error('Invalid OAuth registration documents');
  }
  return result;
}, (result) => {
  registration.value = result;
}));

async function submit() {
  const { value } = registration;
  if (!accepted.value || !value || pending.value) {
    return;
  }
  let target = workspaceHome;
  const completed = await run(signal => identityRequest<{ return_to: string }>(endpoint, {
    method: 'POST',
    body: { terms_version: value.terms_version, accepted_terms: true },
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  }), (result) => {
    target = workspaceReturnPath(result?.return_to) ?? workspaceHome;
  });
  if (completed) {
    browserSession?.replace(undefined);
    sessionEvents.dispatchEvent(new Event('changed'));
    focusInvitation.value = invitationReturnPath(target);
    await navigateTo(target, { replace: true });
  }
}
</script>

<template>
  <form
    v-if="registration"
    :aria-busy="pending"
    class="account-form"
    novalidate
    @submit.prevent="submit"
  >
    <p class="account-notice">{{ t('identity.oauth.confirmHint') }}</p>
    <div class="account-links oauth-documents">
      <a :href="registration.terms_url">{{ t('identity.oauth.termsDocument') }}</a>
      <a :href="registration.privacy_url">{{ t('identity.oauth.privacyDocument') }}</a>
    </div>
    <label class="account-check">
      <input
        v-model="accepted"
        :disabled="pending"
        required
        type="checkbox"
      >
      <span>{{ t('identity.register.terms') }} <span aria-hidden="true" class="tk-required">*</span></span>
    </label>
    <p v-if="message" class="account-notice account-notice-error" role="alert">{{ t('identity.oauth.failed') }}</p>
    <button class="tk-button tk-button-primary" :disabled="pending || !accepted" type="submit">
      {{ t(pending ? 'identity.working' : 'identity.oauth.confirmSubmit') }}
    </button>
  </form>
  <p v-else-if="message" class="account-notice account-notice-error" role="alert">{{ t('identity.oauth.documentsUnavailable') }}</p>
  <p v-else class="account-notice" role="status">{{ t('identity.loading') }}</p>

  <nav v-if="message" :aria-label="t('identity.navigation')" class="account-links">
    <NuxtLink :to="registrationLink">{{ t('identity.oauth.backToRegistration') }}</NuxtLink>
  </nav>
</template>

<style scoped>
.account-links.oauth-documents {
  justify-content: start;
  row-gap: var(--tk-space-1);
  margin: 0;
}

.account-links.oauth-documents a {
  margin-inline: 0;
  padding-inline: 0;
  text-decoration: underline;
  text-decoration-thickness: 1px;
}
</style>
