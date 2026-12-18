<script setup lang="ts">
import { ProfileAchievements } from '@fsd/entities/achievement';
import {
  ProfileTripStats,
  TravelerProfileLayout,
  TravelerRating,
  useAccountOverview,
  useAccountSessionRecovery,
} from '@fsd/entities/traveler';
import {
  browserSession,
  identityApi,
  useIdentityAction,
} from '@fsd/shared/api';
import type {
  FriendsKind,
  IdentityProfile,
  SystemAvatar,
} from '@fsd/shared/api';
import {
  imagePreview,
  useImageFile,
} from '@fsd/shared/image-file';
import type { ImageUpload } from '@fsd/shared/image-file';
import { historyEntry } from '@fsd/shared/navigation';
import {
  workspaceMemberKey,
  workspaceMemberOf,
} from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import {
  hasInvalidText,
  useFormValidation,
} from '@fsd/shared/ui/form';
import {
  UiAvatar,
  UiSkeleton,
  UiStatus,
  UiTextField,
} from '@fsd/shared/ui/kit';
import { UiIcon } from '@fsd/shared/ui/icon';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import { WorkspacePage } from '@fsd/shared/ui/workspace-page/index';
import AccountDeletionPanel from './AccountDeletionPanel.vue';
import ProfileAvatarPicker from './ProfileAvatarPicker.vue';
import ProfileFriendsPanel from './ProfileFriendsPanel.vue';
import '@fsd/shared/ui/account-panel/account-form.css';

const { t } = useI18n();
const route = useRoute();
const nuxt = useNuxtApp();
const sections = [
  { value: 'friends', label: 'friendships.title' },
  { value: 'publications', label: 'workspace.feed.myPosts' },
] as const;
type ProfileSection = typeof sections[number]['value'];
const requestedSection = computed<ProfileSection>(() => route.query.section === 'publications' ? 'publications' : 'friends');
const requestedFriendsTab = computed<FriendsKind>(() => {
  const tab = route.query.tab;
  return requestedSection.value === 'friends' && (tab === 'incoming' || tab === 'sent') ? tab : 'friends';
});
function activeView() {
  return historyEntry(route.fullPath);
}

function readSections(): { section: ProfileSection; friends: FriendsKind } {
  const entry = activeView();
  const selected = entry?.selections.get('profile-section');
  const friends = entry?.selections.get('profile-friends');
  return {
    section: selected === 'friends' || selected === 'publications' ? selected : requestedSection.value,
    friends: friends === 'friends' || friends === 'incoming' || friends === 'sent' ? friends : requestedFriendsTab.value,
  };
}

const initial = import.meta.client && !nuxt.isHydrating
  ? readSections()
  : { section: requestedSection.value, friends: requestedFriendsTab.value };
const section = ref(initial.section);
const friendsTab = ref(initial.friends);
const friendsOpened = ref(section.value === 'friends');
const profileLayout = useTemplateRef('profileLayout');
const profileForm = useTemplateRef<HTMLFormElement>('profileForm');
const saveButton = useTemplateRef<HTMLButtonElement>('saveButton');
const revealActivity = ref(false);
const sectionId = useId();
const inlineActionsId = useId();
const mobileProfile = ref(false);
let profileViewport: MediaQueryList | undefined;

function updateProfileViewport() {
  mobileProfile.value = profileViewport?.matches ?? false;
}

onMounted(() => {
  profileViewport = window.matchMedia('(max-width: 699px)');
  updateProfileViewport();
  profileViewport.addEventListener('change', updateProfileViewport);
});
onBeforeUnmount(() => profileViewport?.removeEventListener('change', updateProfileViewport));

function restoreSections() {
  const current = readSections();
  friendsTab.value = current.friends;
  showSection(current.section);
  revealActivity.value = (route.query.section === 'publications' || route.query.section === 'friends')
    && !activeView()?.positions?.some(position => position.name === 'profile');
}

watch(() => route.fullPath, restoreSections);
onMounted(restoreSections);

function showSection(value: ProfileSection) {
  if (value === section.value) {
    return;
  }
  profileLayout.value?.activityScroll?.scrollTo({ top: 0 });
  scrollToActivity(true);
  section.value = value;
  if (value === 'friends') {
    friendsOpened.value = true;
  }
}

function scrollToActivity(onlyIfPastStart: boolean) {
  const content = profileLayout.value?.content;
  const activity = profileLayout.value?.activity;
  if (!content || !activity || getComputedStyle(content).overflowY !== 'auto') {
    return;
  }
  const offset = activity.getBoundingClientRect().top - content.getBoundingClientRect().top;
  if (!onlyIfPastStart || offset < 0) {
    content.scrollBy({ top: offset });
  }
}

function selectSection(value: ProfileSection) {
  showSection(value);
  activeView()?.selections.set('profile-section', value);
}

function selectFriendsTab(value: FriendsKind) {
  friendsTab.value = value;
  activeView()?.selections.set('profile-friends', value);
}

function moveSectionFocus(event: KeyboardEvent, index: number) {
  const positions: Record<string, number> = {
    ArrowLeft: (index + sections.length - 1) % sections.length,
    ArrowRight: (index + 1) % sections.length,
    Home: 0,
    End: sections.length - 1,
  };
  const position = positions[event.key];
  if (position === undefined) {
    return;
  }
  event.preventDefault();
  const next = sections[position]!.value;
  selectSection(next);
  document.getElementById(sectionId + '-tab-' + next)?.focus({ preventScroll: true });
}

const { overview, error: overviewError, reload: reloadOverview } = useAccountOverview(true, { refreshPlaceAchievements: true });
const recoverSession = useAccountSessionRecovery();
const profile = shallowRef<IdentityProfile>();
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const assets = shallowRef<SystemAvatar[]>();
const name = ref('');
const bio = ref('');
const editingAvatar = ref(false);
const selectedId = ref('');
const feedback = ref('');
const picker = useTemplateRef('picker');
const avatarPanelId = useId();
const photo = shallowRef<ImageUpload>();
const removedPhotoId = ref('');
const file = useImageFile();
const { loading: reading, error: fileError } = file;
const avatarOpener = ref<HTMLButtonElement>();

const loadProfile = useIdentityAction();
const loadAssets = useIdentityAction();
const save = useIdentityAction();
const { pending, message, problem: saveProblem } = save;
const { pending: loadingProfile, message: profileError, problem: profileProblem } = loadProfile;
const { message: assetsError } = loadAssets;
const detailsPending = computed(() => (!profile.value && !profileError.value) || (!overview.value && !overviewError.value));
watch([revealActivity, detailsPending], ([reveal, loading]) => {
  if (!reveal || loading) {
    return;
  }
  revealActivity.value = false;
  if (profileLayout.value?.content?.scrollTop === 0) {
    scrollToActivity(false);
  }
}, { flush: 'post' });

const signInNeeded = computed(() => profileProblem.value?.status === 401 && profileProblem.value.code === 'SESSION_REQUIRED');
const sessionExpired = computed(() => saveProblem.value?.status === 401 && saveProblem.value.code === 'SESSION_REQUIRED');
watch([signInNeeded, sessionExpired], ([readExpired, writeExpired]) => {
  if (readExpired || writeExpired) {
    recoverSession();
  }
});

const { valid, errors, touch, reset: resetValidation } = useFormValidation({
  name: () => {
    const value = name.value.trim();
    if (!value) {
      return t('identity.profile.nameError');
    }
    if (hasInvalidText(value)) {
      return t('identity.profile.invalidText');
    }
    if ([...value].length > 80) {
      return t('identity.profile.nameMaxError');
    }
  },
  bio: () => {
    if (hasInvalidText(bio.value)) {
      return t('identity.profile.invalidText');
    }
    if ([...bio.value].length > 1000) {
      return t('identity.profile.bioMaxError');
    }
  },
});
const customOptions = computed(() => {
  const options = [];
  const current = profile.value?.avatar;
  if (current?.url.startsWith('/api/v1/users/') && current.id !== removedPhotoId.value) {
    options.push({ ...current, label: t('identity.profile.currentAvatar') });
  }
  if (photo.value) {
    options.push({ id: 'upload', url: imagePreview(photo.value), label: t('identity.profile.customPhoto') });
  }
  return options;
});
const previewId = computed(() => selectedId.value || (removedPhotoId.value ? assets.value?.[0]?.id : '') || '');
const avatarUrl = computed(() => customOptions.value.find(item => item.id === previewId.value)?.url
  ?? assets.value?.find(item => item.id === previewId.value)?.url
  ?? (removedPhotoId.value ? undefined : profile.value?.avatar?.url));
const changedAvatar = computed(() => {
  if (!selectedId.value && removedPhotoId.value) {
    return { remove_custom_id: removedPhotoId.value };
  }
  if (!selectedId.value || selectedId.value === profile.value?.avatar?.id) {
    return;
  }
  return selectedId.value === 'upload' ? photo.value : { avatar_id: selectedId.value };
});
const hasEdits = computed(() => !!changedAvatar.value || name.value.trim() !== profile.value?.display_name || (bio.value || null) !== profile.value?.bio);
const hasDraft = computed(() => !!(profile.value && (hasEdits.value || fileError.value || reading.value || photo.value)));
watch(hasEdits, (edited) => {
  if (edited) {
    feedback.value = '';
  }
});
if (browserSession) {
  watch(browserSession.profile, (current) => {
    if (current && current.id === profile.value?.id && !hasEdits.value && !reading.value && !pending.value) {
      profile.value = current;
      resetFields();
    }
  });
}
const canSave = computed(() => profile.value && !pending.value && hasEdits.value && valid.value && !fileError.value && !reading.value);
const pageTitle = computed(() => t('identity.profile.title'));

useHead(() => ({
  title: t('pageTitle', { title: pageTitle.value }),
  meta: [{ name: 'robots', content: 'noindex' }],
}));

onMounted(reloadProfile);

function resetFields() {
  name.value = profile.value?.display_name ?? '';
  bio.value = profile.value?.bio ?? '';
  selectedId.value = profile.value?.avatar?.id ?? '';
  removedPhotoId.value = '';
  photo.value = undefined;
  file.reset();
  resetValidation();
}

async function reloadProfile() {
  await loadProfile.run(identityApi.me, (result) => {
    applyProfile(result);
    resetFields();
  });
}

function applyProfile(result: IdentityProfile) {
  if (member.value && member.value.id !== result.id) {
    recoverSession();
    return;
  }
  profile.value = result;
  member.value = workspaceMemberOf(result);
}

async function reloadAssets() {
  await loadAssets.run(identityApi.avatarAssets, (result) => {
    assets.value = result.items;
  });
}

async function toggleAvatars(event: MouseEvent) {
  if (editingAvatar.value) {
    closeAvatars();
    return;
  }
  editingAvatar.value = true;
  if (!assets.value) {
    void reloadAssets();
  }
  if (event.detail === 0) {
    await nextTick();
    picker.value?.focus();
  }
}

function closeAvatars() {
  editingAvatar.value = false;
  if (fileError.value) {
    file.reset();
  }
  avatarOpener.value?.focus({ preventScroll: true });
}

function dismissAvatars(event: KeyboardEvent) {
  if (editingAvatar.value) {
    event.preventDefault();
    event.stopPropagation();
    closeAvatars();
  }
}

function selectAvatar(id: string) {
  file.reset();
  feedback.value = '';
  save.reset();
  selectedId.value = id;
}

function removePhoto(id: string) {
  if (id === 'upload') {
    photo.value = undefined;
  }
  else {
    removedPhotoId.value = id;
  }
  const fallback = removedPhotoId.value ? '' : profile.value?.avatar?.id ?? '';
  selectAvatar(selectedId.value === id ? fallback : selectedId.value);
}

async function selectFile(chosen: File) {
  feedback.value = '';
  save.reset();
  const upload = await file.read(chosen);
  if (upload) {
    photo.value = upload;
    selectedId.value = 'upload';
  }
  else if (fileError.value) {
    editingAvatar.value = true;
  }
}

function cancelProfile() {
  if (mobileProfile.value) {
    profileForm.value?.focus({ preventScroll: true });
  }
  editingAvatar.value = false;
  const latest = browserSession?.profile.value;
  if (latest && latest.id === profile.value?.id) {
    profile.value = latest;
  }
  resetFields();
  feedback.value = '';
  save.reset();
}

async function saveProfile() {
  const current = profile.value;
  if (!current || !canSave.value) {
    return;
  }
  const focused = document.activeElement;
  const restoreFocus = mobileProfile.value && (focused === saveButton.value || profileForm.value?.contains(focused));
  save.reset();
  feedback.value = '';
  const displayName = name.value.trim();
  const saved = await save.run(signal => identityApi.updateProfile({
    ...(displayName !== current.display_name && { display_name: displayName }),
    ...((bio.value || null) !== current.bio && { bio: bio.value || null }),
    ...(changedAvatar.value && { avatar: changedAvatar.value }),
  }, current.csrf_token, signal), (result) => {
    applyProfile(result);
    resetFields();
    editingAvatar.value = false;
    feedback.value = 'identity.profile.saved';
  });
  if (restoreFocus) {
    await nextTick();
    if (mobileProfile.value && document.activeElement === document.body) {
      (saved ? profileForm.value : saveButton.value)?.focus({ preventScroll: true });
    }
  }
}
</script>

<template>
  <WorkspacePage>
    <TravelerProfileLayout ref="profileLayout" :details-pending="detailsPending" @keydown.esc="dismissAvatars">
      <template #personal>
        <h1 class="tk-sr-only">{{ pageTitle }}</h1>
        <form
          v-if="profile"
          id="personal-profile-form"
          ref="profileForm"
          :aria-busy="pending"
          class="profile-form account-form"
          novalidate
          tabindex="-1"
          @submit.prevent="saveProfile"
        >
          <div>
            <div class="profile-person">
              <button
                ref="avatarOpener"
                :aria-controls="avatarPanelId"
                :aria-expanded="editingAvatar"
                :aria-label="t(editingAvatar ? 'identity.profile.closeAvatarPicker' : 'identity.profile.changeAvatar')"
                class="profile-avatar-button"
                :disabled="pending"
                :title="t(editingAvatar ? 'identity.profile.closeAvatarPicker' : 'identity.profile.changeAvatar')"
                type="button"
                @click="toggleAvatars"
              >
                <UiAvatar :name="profile.display_name" :src="avatarUrl" />
                <span aria-hidden="true" class="profile-avatar-edit">
                  <svg v-if="editingAvatar" class="profile-avatar-close" viewBox="0 0 20 20"><path d="m5 5 10 10M15 5 5 15" /></svg>
                  <UiIcon v-else name="edit" />
                </span>
              </button>
              <div class="profile-name">
                <UiTextField
                  v-model="name"
                  autocomplete="nickname"
                  :disabled="pending"
                  :error="errors.name"
                  :label="t('identity.profile.name')"
                  :maxlength="160"
                  name="display-name"
                  required
                  @blur="touch('name')"
                />
                <TravelerRating v-if="overview" :rating="overview.rating" />
                <UiSkeleton v-else-if="!overviewError" class="profile-rating-skeleton" />
              </div>
            </div>
            <div
              :id="avatarPanelId"
              class="profile-avatar-reveal"
              :class="{ 'is-expanded': editingAvatar }"
              :inert="!editingAvatar"
            >
              <div class="profile-avatar-clip">
                <div class="profile-avatar-panel">
                  <ProfileAvatarPicker
                    ref="picker"
                    :assets="assets"
                    :assets-error="assetsError"
                    :custom-options="customOptions"
                    :disabled="pending"
                    :file-error="fileError"
                    :has-custom-photo="!!customOptions.length"
                    :reading="reading"
                    :removing-photo="!!removedPhotoId"
                    :selected-id="previewId"
                    @file="selectFile"
                    @remove="removePhoto"
                    @retry="reloadAssets"
                    @select="selectAvatar"
                  />
                </div>
              </div>
            </div>
          </div>
          <UiTextField
            v-model="bio"
            :disabled="pending"
            :error="errors.bio"
            :label="t('identity.profile.bio')"
            :maxlength="2000"
            name="bio"
            :rows="4"
            @blur="touch('bio')"
          />
          <p v-if="message" class="account-notice account-notice-error" role="alert">{{ t(message) }}</p>
          <NuxtLink v-if="sessionExpired" to="/login?returnTo=/profile">{{ t('identity.login.submit') }}</NuxtLink>
        </form>
        <div
          v-else-if="loadingProfile || !profileError"
          :aria-label="t('identity.loading')"
          class="profile-form account-form"
          role="status"
        >
          <div class="profile-person"><UiSkeleton class="profile-avatar-placeholder" /><UiSkeleton class="profile-name-placeholder" /></div>
          <UiSkeleton class="profile-bio-placeholder" />
        </div>
        <SystemErrorState
          v-else
          compact
          :description="t(profileError)"
          :status-code="profileProblem?.status"
          :title="t('profileOverview.profileError')"
        >
          <NuxtLink v-if="signInNeeded" class="tk-button" to="/login?returnTo=/profile">{{ t('identity.login.submit') }}</NuxtLink>
          <button
            v-else
            class="tk-button"
            type="button"
            @click="reloadProfile"
          >{{ t('identity.retry') }}</button>
        </SystemErrorState>
        <div :id="inlineActionsId" />
        <SystemErrorState
          v-if="overviewError"
          class="profile-overview-error"
          compact
          :description="t(overviewError === 401 ? 'identity.errors.sessionRequired' : 'accountTrips.unavailableHint')"
          :status-code="overviewError"
          :title="t('profileOverview.overviewError')"
        >
          <NuxtLink v-if="overviewError === 401" class="tk-button" to="/login?returnTo=/profile">{{ t('identity.login.submit') }}</NuxtLink>
          <button
            v-else
            class="tk-button"
            type="button"
            @click="reloadOverview"
          >{{ t('identity.retry') }}</button>
        </SystemErrorState>
        <div v-else class="profile-statistics">
          <ProfileTripStats :trips="overview?.trips" />
          <ProfileAchievements
            :overview="overview"
            :poi-expert-progress="overview?.poi_expert_progress"
            :poi-favorite-progress="overview?.poi_favorite_progress"
            :poi-guide-progress="overview?.poi_guide_progress"
          />
        </div>
        <AccountDeletionPanel v-if="profile" :profile="profile" />
      </template>
      <template #footer>
        <Teleport :disabled="!mobileProfile" :to="'#' + inlineActionsId">
          <footer v-if="!mobileProfile || hasDraft || pending || feedback" class="profile-footer">
            <UiStatus v-if="feedback" tone="success">{{ t(feedback) }}</UiStatus>
            <div v-if="!mobileProfile || hasDraft || pending" class="account-actions">
              <button
                class="tk-button"
                :disabled="pending || !hasDraft"
                type="button"
                @click="cancelProfile"
              >{{ t('identity.cancel') }}</button>
              <button
                ref="saveButton"
                class="tk-button tk-button-primary"
                :disabled="!canSave"
                form="personal-profile-form"
                type="submit"
              >
                {{ t(pending ? 'identity.working' : 'identity.save') }}
              </button>
            </div>
          </footer>
        </Teleport>
      </template>
      <template #activity-header>
        <div :aria-label="pageTitle" class="profile-tabs tk-segmented" role="tablist">
          <button
            v-for="({ value, label }, index) in sections"
            :id="sectionId + '-tab-' + value"
            :key="value"
            :aria-controls="sectionId + '-panel-' + value"
            :aria-selected="section === value"
            class="profile-tab"
            role="tab"
            :tabindex="section === value ? 0 : -1"
            type="button"
            @click="selectSection(value)"
            @keydown="moveSectionFocus($event, index)"
          >{{ t(label) }}</button>
        </div>
      </template>
      <template #activity>
        <div
          v-for="{ value } in sections"
          v-show="section === value"
          :id="sectionId + '-panel-' + value"
          :key="value"
          :aria-labelledby="sectionId + '-tab-' + value"
          class="profile-section"
          role="tabpanel"
          tabindex="0"
        >
          <ProfileFriendsPanel
            v-if="value === 'friends' && friendsOpened && member"
            :model-value="friendsTab"
            @update:model-value="selectFriendsTab"
          />
          <slot v-if="value === 'publications' && section === value && member" name="publications" />
        </div>
      </template>
    </TravelerProfileLayout>
  </WorkspacePage>
</template>

<style scoped>
.profile-tabs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); border-radius: var(--tk-radius); background: var(--tk-raised); }
.profile-tab { min-block-size: var(--tk-target); padding: .25rem; border: 1px solid transparent; border-radius: var(--tk-radius); background: transparent; color: var(--tk-ink); font: inherit; font-size: var(--tk-text-sm); font-weight: 650; line-height: 1.18; cursor: pointer; }
.profile-tab:hover { background: var(--tk-selected); }
.profile-tab[aria-selected="true"] { border-color: var(--tk-line); background: var(--tk-surface); color: var(--tk-accent); }
.profile-statistics { display: grid; gap: var(--tk-space-5); margin-block-start: var(--tk-space-5); }
.profile-content a:focus-visible, .profile-avatar-button:focus-visible, .profile-tab:focus-visible, .profile-section:focus-visible { outline: 2px solid var(--tk-focus); outline-offset: 2px; }
.profile-person { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: var(--tk-space-4); }
.profile-name { display: grid; gap: var(--tk-space-2); }
.profile-overview-error { margin: var(--tk-space-5) auto 0; }
.profile-avatar-button { position: relative; display: grid; place-items: center; padding: 0; border: 0; border-radius: 50%; background: transparent; cursor: pointer; }
.profile-avatar-button :deep(.tk-avatar), .profile-avatar-placeholder { inline-size: clamp(4.25rem, 7.5vw, 6rem); block-size: auto; aspect-ratio: 1; border-radius: 50%; }
.profile-avatar-edit { position: absolute; display: grid; place-items: center; inset: auto 0 0 auto; inline-size: 1.7rem; aspect-ratio: 1; border: 2px solid var(--tk-surface); border-radius: 50%; background: var(--tk-accent); color: var(--tk-on-accent); font-size: .9rem; }
.profile-avatar-button:hover .profile-avatar-edit { background: var(--tk-focus); }
.profile-rating-skeleton { max-inline-size: 11rem; }
.profile-name-placeholder { block-size: var(--tk-text-input-height); }
.profile-bio-placeholder { block-size: 6.5rem; }
.profile-footer { display: flex; flex: none; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--tk-space-2); padding: var(--tk-space-3) var(--profile-pad); border-block-start: 1px solid var(--tk-line); }
.profile-footer :deep(.tk-status) { margin-inline-end: auto; }
.profile-avatar-reveal { display: grid; grid-template-rows: 0fr; opacity: 0; }
.profile-avatar-reveal.is-expanded { grid-template-rows: 1fr; opacity: 1; }
.profile-avatar-clip { min-block-size: 0; overflow: hidden; }
.profile-avatar-panel { padding-block-start: var(--tk-space-3); }
.profile-avatar-close { inline-size: 1rem; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; }
@media (prefers-reduced-motion: no-preference) {
  .profile-avatar-reveal { transition: grid-template-rows 220ms ease, opacity 180ms ease; }
}
@media (max-width: 800px) {
  .profile-footer { border-block-start: 0; padding-block-start: 0; }
}
@media (max-width: 699px) {
  .profile-footer { padding: var(--tk-space-3) 0 0; }
}
@media (max-width: 400px) {
  .profile-person { gap: var(--tk-space-3); }
}
</style>
