<script setup lang="ts">
import { isLoopbackHost } from '#shared/utils/loopback-host';
import {
  identityApi,
  useIdentityAction,
} from '@fsd/shared/api';
import {
  invitationFocusKey,
  invitationReturnPath,
  participationReturnPath,
  workspaceHome,
  workspaceReturnPath,
} from '@fsd/shared/session';
import { AccountPanel } from '@fsd/shared/ui/account-panel';
import { useFormValidation } from '@fsd/shared/ui/form';
import { UiIcon } from '@fsd/shared/ui/icon';
import { UiTextField } from '@fsd/shared/ui/kit';
import {
  isEmailAddress,
  passwordIssue,
} from '../validation';
import AccountOAuthRegistration from './AccountOAuthRegistration.vue';
// Yandex ID icon: https://yandex.ru/dev/id/doc/ru/codes/buttons-design
// Mail and VK icons: https://github.com/VKCOM/vkid-web-sdk/blob/master/src/widgets/oauthList/template.ts
// Copyright © 2023 V Kontakte LLC (MIT); see assets/LICENSE.vkid.
import mailIcon from './assets/mail.svg';
import vkIcon from './assets/vk.svg';
import yandexIcon from './assets/yandex.svg';

type Credentials = { email: string; password: string };
const props = defineProps<{
  mode: 'login' | 'register' | 'recovery' | 'verify' | 'reset';
}>();
const { t } = useI18n();
const route = useRoute();
const config = useRuntimeConfig();
const oauthMode = computed(() => props.mode === 'login' || props.mode === 'register');
const oauthConfirm = computed(() => props.mode === 'register' && route.query.oauth === 'confirm');
const oauthFailed = computed(() => oauthMode.value && route.query.oauth === 'failed');
const oauthCaptionId = useId();
const enabledProviders = new Set(String(config.public.oauthProviders ?? '').split(',').map(provider => provider.trim()));
const oauthProviders = [
  {
    id: 'yandex',
    icon: yandexIcon,
    width: 44,
    height: 44,
  },
  {
    id: 'mail',
    icon: mailIcon,
    width: 28,
    height: 28,
  },
  {
    id: 'vk',
    icon: vkIcon,
    width: 29,
    height: 28,
  },
].filter(({ id }) => enabledProviders.has(id));
const focusInvitation = useState<string | undefined>(invitationFocusKey, () => undefined);
const resetFlow = props.mode === 'recovery' || props.mode === 'reset';
const emailLink = props.mode === 'verify' || props.mode === 'reset';
const emailLifetime = resetFlow ? 1800 : 3600;
const emailReturn = useCookie<{ path: string; expiresAt: number } | null>(
  resetFlow ? 'tropio_reset_return' : 'tropio_registration_return',
  { sameSite: 'lax', maxAge: emailLifetime, path: config.app.baseURL },
);
const returnTo = computed(() => {
  const explicit = workspaceReturnPath(route.query.returnTo);
  const saved = emailReturn.value;
  if (emailLink && !explicit && saved && saved.expiresAt > Date.now()) {
    return participationReturnPath(saved.path);
  }
  return explicit;
});

function authLink(path: string) {
  return returnTo.value ? path + '?' + new URLSearchParams({ returnTo: returnTo.value }).toString() : path;
}

function oauthLink(provider: string) {
  const path = `/api/v1/auth/oauth/${provider}/start`;
  const query = new URLSearchParams();
  if (props.mode === 'register') {
    query.set('mode', 'register');
  }
  if (returnTo.value) {
    query.set('returnTo', returnTo.value);
  }
  return query.size ? `${path}?${query}` : path;
}

function rememberReturn() {
  const path = participationReturnPath(returnTo.value);
  emailReturn.value = path ? { path, expiresAt: Date.now() + emailLifetime * 1000 } : null;
}

const prefilledEmail = useState('identity-recovery-email', () => '');
const email = ref(props.mode === 'recovery' ? prefilledEmail.value : '');
const password = ref('');
const showPassword = ref(false);
const acceptedTerms = ref(false);
const termsDocuments = shallowRef<{ terms_version: string; terms_url: string; privacy_url: string }>();
const termsLoadFailed = ref(false);
const documentsMissing = computed(() => props.mode === 'register' && oauthProviders.length > 0 && !termsDocuments.value);
const view = ref<'form' | 'sent' | 'done'>('form');
const token = ref('');
const findingToken = ref(props.mode === 'verify' || props.mode === 'reset');
const resent = ref(false);
const { pending, message, problem, reset, run } = useIdentityAction();
const needsEmail = computed(() => ['login', 'register', 'recovery'].includes(props.mode));
const needsPassword = computed(() => ['login', 'register', 'reset'].includes(props.mode));
const backToLogin = computed(() => props.mode === 'register' || props.mode === 'recovery');
const loginForm = useTemplateRef<HTMLFormElement>('loginForm');
let loginEdited = false;
let testAccountEmail: string | undefined;

function trackLoginInput(event: Event) {
  if (props.mode === 'login') {
    loginEdited = true;
    if (event.target instanceof HTMLInputElement && event.target.name === 'email') {
      testAccountEmail = undefined;
    }
  }
}

if (props.mode === 'login') {
  const request = new AbortController();
  onBeforeUnmount(() => request.abort());
  onMounted(async () => {
    if (!isLoopbackHost(window.location.host)) {
      return;
    }
    const prefill = await $fetch<Credentials>('/api/dev/login-prefill', {
      signal: request.signal,
    }).catch(() => undefined);
    if (!prefill || request.signal.aborted || loginEdited || email.value || password.value) {
      return;
    }

    const emailField = loginForm.value?.elements.namedItem('email');
    const passwordField = loginForm.value?.elements.namedItem('password');
    if (!(emailField instanceof HTMLInputElement) || !(passwordField instanceof HTMLInputElement)
      || emailField.value || passwordField.value) {
      return;
    }

    testAccountEmail = prefill.email;
    email.value = prefill.email;
    password.value = prefill.password;
  });
}

const invalidToken = computed(() => !findingToken.value
  && (props.mode === 'verify' || props.mode === 'reset') && view.value !== 'done'
  && (!token.value || (problem.value?.status === 422 && problem.value.code === 'INVALID_AUTH_TOKEN')));

const { valid, errors, touch, reset: resetValidation } = useFormValidation({
  email: () => needsEmail.value && !isEmailAddress(email.value) ? t('identity.emailError') : undefined,
  password: () => {
    if (!needsPassword.value) {
      return undefined;
    }
    const issue = passwordIssue(password.value, props.mode === 'login' ? 1 : 12);
    return issue ? t(issue) : undefined;
  },
  terms: () => props.mode === 'register' && !acceptedTerms.value ? t('identity.termsError') : undefined,
});

const title = computed(() => {
  if (oauthConfirm.value) {
    return t('identity.oauth.confirmTitle');
  }
  if (invalidToken.value) {
    return t('identity.invalidLink');
  }
  if (view.value !== 'form') {
    return t(`identity.${props.mode}.${view.value}Title`);
  }
  return t(`identity.${props.mode}.title`);
});

useHead(() => ({
  title: t('pageTitle', { title: title.value }),
  meta: [
    { name: 'robots', content: 'noindex' },
    { name: 'referrer', content: 'no-referrer' },
  ],
}));

onMounted(() => {
  if (documentsMissing.value && !oauthConfirm.value) {
    void $fetch<typeof termsDocuments.value>('/api/v1/auth/registration-documents', { retry: 0 })
      .then((value) => {
        termsDocuments.value = value;
      })
      .catch(() => {
        termsLoadFailed.value = true;
      });
  }
  if (props.mode === 'recovery') {
    prefilledEmail.value = '';
  }
  if (!findingToken.value) {
    return;
  }

  const location = new URL(window.location.href);
  const linkToken = new URLSearchParams(location.hash.slice(1)).get('token') ?? location.searchParams.get('token');
  token.value = linkToken ?? '';
  location.hash = '';
  location.searchParams.delete('token');
  window.history.replaceState(window.history.state, '', location);
  findingToken.value = false;
});

async function submit() {
  if (pending.value || invalidToken.value || !valid.value || documentsMissing.value) {
    return;
  }
  reset();
  const normalizedEmail = email.value.trim();
  const credentials = { email: normalizedEmail, password: password.value };

  switch (props.mode) {
    case 'login':
      if (await run(signal => identityApi.login(credentials, signal), () => {
        password.value = '';
      })) {
        const target = returnTo.value ?? workspaceHome;
        focusInvitation.value = invitationReturnPath(target);
        await navigateTo(target, { replace: true });
      }
      break;
    case 'register':
      await run(signal => identityApi.register({
        ...credentials,
        accepted_terms: true,
        ...(termsDocuments.value ? { terms_version: termsDocuments.value.terms_version } : {}),
      }, signal), () => {
        rememberReturn();
        email.value = normalizedEmail;
        password.value = '';
        showPassword.value = false;
        resent.value = false;
        view.value = 'sent';
      });
      break;
    case 'recovery':
      await run(signal => identityApi.requestPasswordReset({ email: normalizedEmail }, signal), () => {
        rememberReturn();
        view.value = 'sent';
      });
      break;
    case 'verify':
    case 'reset': {
      const target = returnTo.value ? authLink('/login') : undefined;
      const completed = await run(signal => props.mode === 'verify'
        ? identityApi.verifyEmail({ token: token.value }, signal)
        : identityApi.resetPassword({ token: token.value, password: password.value }, signal), () => {
        view.value = 'done';
        password.value = '';
        token.value = '';
      });
      if (completed) {
        emailReturn.value = null;
        if (target) {
          await navigateTo(target, { replace: true });
        }
      }
      break;
    }
  }
}

async function resend() {
  resent.value = false;
  await run(signal => identityApi.resendVerification({ email: email.value }, signal), () => {
    rememberReturn();
    resent.value = true;
  });
}

function editEmail() {
  reset();
  resetValidation();
  view.value = 'form';
}

function rememberEmail() {
  const address = email.value.trim();
  prefilledEmail.value = address === testAccountEmail ? '' : address;
}
</script>

<template>
  <AccountPanel
    auth
    :back-to-login="backToLogin"
    :class="{
      'account-surface-login': mode === 'login',
      'account-surface-oauth': oauthMode && oauthProviders.length && view === 'form' && !oauthConfirm,
    }"
    :login-link="authLink('/login')"
    :title="title"
  >
    <AccountOAuthRegistration v-if="oauthConfirm" :registration-link="authLink('/register')" />
    <p v-else-if="findingToken" class="account-notice" role="status">{{ t('identity.loading') }}</p>
    <p v-else-if="invalidToken" class="account-notice">{{ t(`identity.${mode}.invalidHint`) }}</p>
    <div v-else-if="view === 'sent'" class="account-form">
      <p class="account-notice" role="status">{{ t(`identity.${mode}.sentHint`, { email }) }}</p>
      <p v-if="resent" class="account-notice" role="status">{{ t('identity.register.resent') }}</p>
      <div v-if="mode === 'register'" class="account-actions">
        <button
          class="tk-button"
          :disabled="pending"
          type="button"
          @click="editEmail"
        >
          {{ t('identity.register.editEmail') }}
        </button>
        <button
          class="tk-button"
          :disabled="pending"
          type="button"
          @click="resend"
        >
          {{ t(pending ? 'identity.working' : 'identity.register.resend') }}
        </button>
      </div>
    </div>
    <p v-else-if="view === 'done'" class="account-notice" role="status">{{ t(`identity.${mode}.doneHint`) }}</p>
    <form
      v-else
      ref="loginForm"
      :aria-busy="pending"
      class="account-form"
      novalidate
      @input="trackLoginInput"
      @submit.prevent="submit"
    >
      <UiTextField
        v-if="needsEmail"
        v-model="email"
        :autocomplete="mode === 'login' ? 'username' : 'email'"
        :disabled="pending"
        :error="errors.email"
        :label="t('identity.email')"
        :maxlength="254"
        name="email"
        placeholder="name@example.com"
        required
        type="email"
        @blur="touch('email')"
      />
      <UiTextField
        v-if="needsPassword"
        v-model="password"
        :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
        :disabled="pending"
        :error="errors.password"
        :hint="mode === 'login' ? undefined : t('identity.passwordHint')"
        :label="t(mode === 'reset' ? 'identity.reset.newPassword' : 'identity.password')"
        :maxlength="256"
        name="password"
        required
        :type="showPassword ? 'text' : 'password'"
        @blur="touch('password')"
      >
        <template #trailing="{ inputId, disabled }">
          <button
            :aria-controls="inputId"
            :aria-label="t(showPassword ? 'identity.hidePassword' : 'identity.showPassword')"
            class="account-password-toggle"
            :disabled="disabled"
            type="button"
            @click="showPassword = !showPassword"
          >
            <UiIcon :name="showPassword ? 'eyeOff' : 'eye'" />
          </button>
        </template>
      </UiTextField>
      <div v-if="mode === 'register'" class="account-terms">
        <label class="account-check">
          <input
            v-model="acceptedTerms"
            :aria-describedby="errors.terms ? 'terms-error' : undefined"
            :aria-invalid="errors.terms ? true : undefined"
            :disabled="pending || documentsMissing"
            name="terms"
            required
            type="checkbox"
            @blur="touch('terms')"
          >
          <span>{{ t('identity.register.terms') }} <span aria-hidden="true" class="tk-required">*</span></span>
        </label>
        <nav v-if="termsDocuments" :aria-label="t('identity.oauth.documents')" class="account-links">
          <a :href="termsDocuments.terms_url" rel="noopener noreferrer" target="_blank">{{ t('identity.oauth.termsDocument') }}</a>
          <a :href="termsDocuments.privacy_url" rel="noopener noreferrer" target="_blank">{{ t('identity.oauth.privacyDocument') }}</a>
        </nav>
        <p v-if="termsLoadFailed" class="account-notice" role="alert">{{ t('identity.oauth.documentsUnavailable') }}</p>
        <p
          v-if="errors.terms"
          id="terms-error"
          class="tk-field-error"
          role="alert"
        >{{ errors.terms }}</p>
      </div>
      <p v-if="mode === 'verify'" class="account-notice">{{ t('identity.verify.hint') }}</p>
      <p v-if="message || oauthFailed" class="account-notice account-notice-error" role="alert">{{ t(message || 'identity.oauth.failed') }}</p>
      <button class="tk-button tk-button-primary" :disabled="pending || !valid || documentsMissing" type="submit">
        {{ t(pending ? 'identity.working' : `identity.${mode}.submit`) }}
      </button>
      <div v-if="oauthMode && oauthProviders.length" class="account-oauth">
        <p :id="oauthCaptionId" class="account-oauth-caption">{{ t('identity.oauth.caption') }}</p>
        <div :aria-labelledby="oauthCaptionId" class="account-oauth-providers" role="group">
          <a
            v-for="{ id, icon, width, height } in oauthProviders"
            :key="id"
            :aria-label="t('identity.oauth.providerLabel', { provider: t(`identity.oauth.providers.${id}`) })"
            class="account-oauth-link"
            :class="{ 'account-oauth-link-yandex': id === 'yandex' }"
            :href="oauthLink(id)"
            :title="t('identity.oauth.providerLabel', { provider: t(`identity.oauth.providers.${id}`) })"
          >
            <img
              alt=""
              :height="height"
              :src="icon"
              :width="width"
            >
          </a>
        </div>
      </div>
    </form>
    <p v-if="view === 'sent' && message" class="account-notice account-notice-error" role="alert">{{ t(message) }}</p>
    <nav
      v-if="!oauthConfirm && mode !== 'recovery'"
      :aria-label="t('identity.navigation')"
      class="account-links"
      :class="{ 'account-login-prompt': mode === 'register' }"
    >
      <template v-if="mode === 'login'">
        <NuxtLink :to="authLink('/register')">{{ t('identity.register.submit') }}</NuxtLink>
        <NuxtLink :to="authLink('/request-password-reset')" @click="rememberEmail">{{ t('identity.recovery.forgot') }}</NuxtLink>
      </template>
      <template v-else>
        <span v-if="mode === 'register'">{{ t('identity.register.existingAccount') }}</span>
        <NuxtLink :to="authLink('/login')">{{ t('identity.login.submit') }}</NuxtLink>
      </template>
      <NuxtLink v-if="invalidToken && mode === 'reset'" :to="authLink('/request-password-reset')">{{ t('identity.reset.newLink') }}</NuxtLink>
      <NuxtLink v-if="invalidToken && mode === 'verify'" :to="authLink('/register')">{{ t('identity.verify.retry') }}</NuxtLink>
    </nav>
  </AccountPanel>
</template>

<style scoped>
.account-surface-oauth :deep(.account-panel) {
  block-size: auto;
  min-block-size: min(31rem, 100%);
  max-block-size: 100%;
}

.account-oauth {
  display: grid;
  justify-items: center;
  gap: var(--tk-space-1);
  margin-block-start: calc(-1 * var(--tk-space-2));
}

.account-oauth-caption {
  margin: 0;
  color: var(--tk-muted);
  font-size: var(--tk-text-xs);
  line-height: 1.5;
  text-align: center;
}

.account-oauth-providers {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--tk-space-3);
}

.account-oauth-link {
  display: grid;
  place-items: center;
  inline-size: var(--tk-target);
  block-size: var(--tk-target);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: #fff;
}

.account-oauth-link:hover {
  box-shadow: 0 0 0 1px var(--tk-accent);
}

.account-oauth-link-yandex {
  border: 0;
  background: transparent;
}
</style>
