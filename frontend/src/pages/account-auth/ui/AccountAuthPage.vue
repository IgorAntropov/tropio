<script setup lang="ts">
import { isLoopbackHost } from '#shared/utils/loopback-host';
import {
  identityApi,
  useIdentityAction,
} from '@fsd/shared/api';
import {
  friendInvitationReturnPath,
  invitationFocusKey,
  invitationReturnPath,
  organizerReturnPath,
  participationReturnPath,
  workspaceHome,
  workspaceReturnPath,
} from '@fsd/shared/session';
import { AccountPanel } from '@fsd/shared/ui/account-panel';
import { useFormValidation } from '@fsd/shared/ui/form';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiSkeleton,
  UiTextField,
} from '@fsd/shared/ui/kit';
import {
  isEmailAddress,
  passwordIssue,
} from '../validation';
import AccountOAuthRegistration from './AccountOAuthRegistration.vue';
// Alternative Yandex ID button: https://yandex.ru/dev/id/doc/ru/codes/buttons-design
import yandexSignIn from './assets/yandex-sign-in.svg';

type Credentials = { email: string; password: string };
type RegistrationDocuments = Awaited<ReturnType<typeof identityApi.registrationDocuments>>;
const props = defineProps<{
  mode: 'login' | 'register' | 'recovery' | 'verify' | 'reset';
}>();
const { t } = useI18n();
const route = useRoute();
const config = useRuntimeConfig();
const oauthMode = computed(() => props.mode === 'login' || props.mode === 'register');
const oauthConfirm = computed(() => props.mode === 'register' && route.query.oauth === 'confirm');
const oauthFailed = computed(() => oauthMode.value && route.query.oauth === 'failed');
const yandexEnabled = config.public.oauthProviders.split(',').some(provider => provider.trim() === 'yandex');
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
    return resetFlow ? participationReturnPath(saved.path) ?? organizerReturnPath(saved.path) : workspaceReturnPath(saved.path);
  }
  return explicit;
});

function authLink(path: string) {
  return returnTo.value ? path + '?' + new URLSearchParams({ returnTo: returnTo.value }).toString() : path;
}

function yandexLink() {
  const path = '/api/v1/auth/oauth/yandex/start';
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
  const path = resetFlow ? participationReturnPath(returnTo.value) ?? organizerReturnPath(returnTo.value) : returnTo.value;
  emailReturn.value = path ? { path, expiresAt: Date.now() + emailLifetime * 1000 } : null;
}

const prefilledEmail = useState('identity-recovery-email', () => '');
const email = ref(props.mode === 'recovery' ? prefilledEmail.value : '');
const password = ref('');
const showPassword = ref(false);
const acceptedTerms = ref(false);
const termsDocuments = shallowRef<RegistrationDocuments>();
const termsChanged = ref(false);
const { pending: termsLoading, message: termsLoadError, run: runTerms } = useIdentityAction();
const documentsRequired = computed(() => props.mode === 'register'
  && (config.public.registrationDocumentsRequired || yandexEnabled));
const documentsMissing = computed(() => documentsRequired.value
  && (!termsDocuments.value || termsLoading.value || !!termsLoadError.value));
const view = ref<'form' | 'sent' | 'done'>('form');
const token = ref('');
const findingToken = ref(props.mode === 'verify' || props.mode === 'reset');
const resent = ref(false);
const resendCooldownSeconds = 60;
const resendSecondsLeft = ref(0);
let resendTimer: ReturnType<typeof setInterval> | undefined;
const { pending, message, problem, reset, run } = useIdentityAction();
const redirecting = ref(false);
const working = computed(() => pending.value || redirecting.value);
const needsEmail = computed(() => ['login', 'register', 'recovery'].includes(props.mode));
const needsPassword = computed(() => ['login', 'register', 'reset'].includes(props.mode));
const backToLogin = computed(() => props.mode === 'register' || props.mode === 'recovery');
const loginForm = useTemplateRef<HTMLFormElement>('loginForm');
let loginEdited = false;
let testAccountEmail: string | undefined;

function startResendCountdown(seconds = resendCooldownSeconds) {
  clearInterval(resendTimer);
  const deadline = Date.now() + seconds * 1000;
  resendSecondsLeft.value = seconds;
  resendTimer = setInterval(() => {
    resendSecondsLeft.value = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    if (!resendSecondsLeft.value) {
      clearInterval(resendTimer);
    }
  }, 250);
}

onScopeDispose(() => clearInterval(resendTimer));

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

function loadTermsDocuments() {
  return runTerms(identityApi.registrationDocuments, (documents) => {
    if (termsDocuments.value && termsDocuments.value.terms_version !== documents.terms_version) {
      acceptedTerms.value = false;
      termsChanged.value = true;
      reset();
    }
    termsDocuments.value = documents;
  });
}

onMounted(() => {
  watch(() => documentsRequired.value && !oauthConfirm.value, (showDocuments) => {
    if (showDocuments && !termsDocuments.value) {
      void loadTermsDocuments();
    }
  }, { immediate: true });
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

async function enterWorkspace(target: string) {
  focusInvitation.value = invitationReturnPath(target);
  try {
    await navigateTo(target, { replace: true });
  }
  finally {
    redirecting.value = false;
  }
}

async function submit() {
  if (working.value || invalidToken.value || !valid.value || documentsMissing.value) {
    return;
  }
  reset();
  const normalizedEmail = email.value.trim();
  const credentials = { email: normalizedEmail, password: password.value };

  switch (props.mode) {
    case 'login':
      if (await run(signal => identityApi.login(credentials, signal), () => {
        redirecting.value = true;
        resetValidation();
        password.value = '';
        showPassword.value = false;
      })) {
        await enterWorkspace(returnTo.value ?? workspaceHome);
      }
      break;
    case 'register': {
      const completed = await run(signal => identityApi.register({
        ...credentials,
        accepted_terms: true,
        ...(termsDocuments.value ? { terms_version: termsDocuments.value.terms_version } : {}),
      }, signal), () => {
        rememberReturn();
        email.value = normalizedEmail;
        password.value = '';
        showPassword.value = false;
        startResendCountdown();
        view.value = 'sent';
      });
      if (!completed && documentsRequired.value && problem.value?.code === 'INVALID_REQUEST') {
        await loadTermsDocuments();
      }
      break;
    }
    case 'recovery':
      await run(signal => identityApi.requestPasswordReset({ email: normalizedEmail }, signal), () => {
        rememberReturn();
        view.value = 'sent';
      });
      break;
    case 'verify': {
      const target = returnTo.value ?? workspaceHome;
      if (await run(signal => identityApi.verifyEmail({ token: token.value }, signal), () => {
        redirecting.value = true;
        emailReturn.value = null;
      })) {
        await enterWorkspace(target);
      }
      break;
    }
    case 'reset': {
      const target = returnTo.value ? authLink('/login') : undefined;
      const completed = await run(signal => identityApi.resetPassword({ token: token.value, password: password.value }, signal), () => {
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
  if (pending.value || resendSecondsLeft.value) {
    return;
  }
  resent.value = false;
  const completed = await run(signal => identityApi.resendVerification({ email: email.value }, signal), () => {
    rememberReturn();
    resent.value = true;
    startResendCountdown();
  });
  if (!completed && problem.value?.status === 429 && problem.value.retryAfter) {
    startResendCountdown(problem.value.retryAfter);
    reset();
  }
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
      'account-surface-oauth': yandexEnabled,
      'account-surface-recovery': mode === 'recovery',
      'account-surface-register': mode === 'register' && !oauthConfirm,
    }"
    :login-link="authLink('/login')"
    :title="title"
  >
    <AccountOAuthRegistration v-if="oauthConfirm" :registration-link="authLink('/register')" />
    <p v-else-if="findingToken" class="account-notice" role="status">{{ t('identity.loading') }}</p>
    <template v-else-if="invalidToken">
      <p class="account-notice">{{ t(`identity.${mode}.invalidHint`) }}</p>
      <NuxtLink
        class="tk-button tk-ui-button account-notice-action"
        data-size="md"
        data-variant="primary"
        :to="authLink(mode === 'reset' ? '/request-password-reset' : '/register')"
      >{{ t(mode === 'reset' ? 'identity.reset.newLink' : 'identity.verify.returnToRegistration') }}</NuxtLink>
    </template>
    <div v-else-if="view === 'sent'" class="account-form">
      <p v-if="mode === 'register'" class="account-notice account-registration-notice" role="status">
        <span>{{ t('identity.register.sentHint') }}</span>
        <strong>{{ email }}</strong>
        <span>{{ t('identity.register.sentBrowserHint') }}</span>
      </p>
      <p v-else class="account-notice" role="status">{{ t('identity.recovery.emailHint') }}</p>
      <p v-if="resent" class="account-notice" role="status">{{ t('identity.register.resent') }}</p>
      <div v-if="mode === 'register'" class="account-resend">
        <p v-if="resendSecondsLeft" class="account-notice" role="timer">
          {{ t('identity.register.resendCountdown', { seconds: resendSecondsLeft }) }}
        </p>
        <button
          v-else
          class="tk-button"
          :disabled="pending"
          type="button"
          @click="resend"
        >
          {{ t(pending ? 'identity.working' : 'identity.register.resend') }}
        </button>
      </div>
    </div>
    <template v-else-if="view === 'done'">
      <p class="account-notice" role="status">{{ t(`identity.${mode}.doneHint`) }}</p>
      <NuxtLink
        class="tk-button tk-ui-button account-notice-action"
        data-size="md"
        data-variant="primary"
        :to="authLink('/login')"
      >{{ t('identity.login.submit') }}</NuxtLink>
    </template>
    <form
      v-else
      ref="loginForm"
      :aria-busy="working"
      class="account-form"
      novalidate
      @input="trackLoginInput"
      @submit.prevent="submit"
    >
      <p v-if="mode === 'login' && friendInvitationReturnPath(returnTo)" class="account-notice">
        {{ t('identity.login.friendInvitationHint') }}
      </p>
      <p v-else-if="mode === 'recovery'" class="account-notice">{{ t('identity.recovery.emailHint') }}</p>
      <UiTextField
        v-if="needsEmail"
        v-model="email"
        :autocomplete="mode === 'login' ? 'username' : 'email'"
        :disabled="working"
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
        :disabled="working"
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
            :aria-describedby="termsChanged ? 'terms-changed' : errors.terms ? 'terms-error' : undefined"
            :aria-invalid="errors.terms && !termsChanged ? true : undefined"
            :disabled="pending || documentsMissing"
            name="terms"
            required
            type="checkbox"
            @blur="touch('terms')"
            @change="termsChanged = false"
          >
          <span>{{ t('identity.register.terms') }} <span aria-hidden="true" class="tk-required">*</span></span>
        </label>
        <div v-if="termsLoadError" class="account-terms-retry">
          <p class="account-notice" role="alert">{{ t('identity.oauth.documentsUnavailable') }}</p>
          <button class="tk-button tk-button-text" type="button" @click="loadTermsDocuments">{{ t('identity.retry') }}</button>
        </div>
        <nav v-else-if="termsDocuments" :aria-label="t('identity.oauth.documents')" class="account-links account-terms-documents">
          <a :href="termsDocuments.terms_url" rel="noopener noreferrer" target="_blank">{{ t('identity.oauth.termsDocument') }}</a>
          <a :href="termsDocuments.privacy_url" rel="noopener noreferrer" target="_blank">{{ t('identity.oauth.privacyDocument') }}</a>
        </nav>
        <div v-else-if="documentsMissing" aria-hidden="true" class="account-terms-placeholder">
          <UiSkeleton />
          <UiSkeleton />
        </div>
        <p
          v-if="termsChanged"
          id="terms-changed"
          class="account-notice"
          role="status"
        >{{ t('identity.register.termsUpdated') }}</p>
        <p
          v-else-if="errors.terms"
          id="terms-error"
          class="tk-field-error"
          role="alert"
        >{{ errors.terms }}</p>
      </div>
      <p v-if="mode === 'verify'" class="account-notice">{{ t('identity.verify.hint') }}</p>
      <p v-if="message || oauthFailed" class="account-notice account-notice-error" role="alert">{{ t(message || 'identity.oauth.failed') }}</p>
      <button class="tk-button tk-button-primary" :disabled="working || !valid || documentsMissing" type="submit">
        {{ t(working ? 'identity.working' : `identity.${mode}.submit`) }}
      </button>
      <div v-if="oauthMode && yandexEnabled" class="account-oauth">
        <p class="account-oauth-caption">{{ t('identity.oauth.alternative') }}</p>
        <a class="account-oauth-link" :href="yandexLink()">
          <img
            :alt="t('identity.oauth.yandexLabel')"
            height="56"
            :src="yandexSignIn"
            width="260"
          >
        </a>
      </div>
    </form>
    <p v-if="view === 'sent' && message" class="account-notice account-notice-error" role="alert">{{ t(message) }}</p>
    <nav
      v-if="!oauthConfirm && mode !== 'recovery' && view !== 'done' && (mode !== 'verify' || !redirecting)"
      :aria-label="t('identity.navigation')"
      class="account-links"
      :class="{ 'account-login-prompt': mode === 'register', 'account-invalid-link-login': invalidToken }"
    >
      <template v-if="mode === 'login'">
        <NuxtLink class="tk-text-link" :to="authLink('/register')">{{ t('identity.register.submit') }}</NuxtLink>
        <NuxtLink class="tk-text-link" :to="authLink('/request-password-reset')" @click="rememberEmail">{{ t('identity.recovery.forgot') }}</NuxtLink>
      </template>
      <template v-else>
        <span v-if="mode === 'register'">{{ t('identity.register.existingAccount') }}</span>
        <NuxtLink :class="{ 'tk-text-link': mode === 'register' && view === 'form' }" :to="authLink('/login')">{{ t('identity.login.submit') }}</NuxtLink>
      </template>
    </nav>
  </AccountPanel>
</template>

<style scoped>
.account-surface-login .account-notice-error {
  background-color: color-mix(in srgb, var(--tk-danger) 6%, var(--tk-surface));
  border-color: color-mix(in srgb, var(--tk-danger) 30%, var(--tk-surface));
}

.account-notice-action {
  margin-block-start: var(--tk-space-4);
  text-decoration: none;
}

.account-invalid-link-login {
  justify-content: center;
  margin-block-start: var(--tk-space-2);
}

.account-links.account-invalid-link-login a {
  display: inline-flex;
  align-items: center;
  min-block-size: var(--tk-target);
  text-decoration: underline;
}

.account-registration-notice {
  display: grid;
  gap: var(--tk-space-2);
  padding: var(--tk-space-4);
  border-radius: var(--tk-radius);
  background: var(--tk-raised);
  color: var(--tk-ink);
}

.account-registration-notice strong { overflow-wrap: anywhere; }

.account-resend {
  display: grid;
  place-items: center;
  min-block-size: var(--tk-target);
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.account-terms .account-terms-documents {
  flex-wrap: nowrap;
  justify-content: start;
  column-gap: var(--tk-space-4);
  margin-block-start: 0;
}

.account-terms-documents a {
  font-size: var(--tk-text-sm);
  line-height: 1.3;
  overflow-wrap: anywhere;
}

@media (max-width: 360px) {
  .account-terms .account-terms-documents {
    display: grid;
    grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
    column-gap: var(--tk-space-2);
  }

  .account-terms .account-terms-documents a {
    margin-inline: 0;
    padding-inline: 0;
  }
}

.account-terms-retry {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--tk-space-2);
}

.account-terms-placeholder {
  display: flex;
  align-items: center;
  gap: var(--tk-space-4);
  min-block-size: var(--tk-target);
}

.account-terms-placeholder > * {
  inline-size: 40%;
  block-size: var(--tk-text-sm);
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

.account-oauth-link {
  display: grid;
  place-items: center;
  inline-size: min(260px, 100%);
  min-block-size: var(--tk-target);
  border-radius: var(--tk-radius);
  background: #fff;
}

.account-oauth-link img {
  display: block;
  inline-size: 100%;
  block-size: auto;
}

.account-oauth-link:hover {
  box-shadow: 0 0 0 1px var(--tk-accent);
}
</style>
