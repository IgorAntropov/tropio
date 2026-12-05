<script setup lang="ts">
import {
  AiTripPlannerDialog,
  TrulyaAvatar,
} from '@fsd/features/ai-trip-planner';
import {
  NotificationBell,
  provideNotificationCenter,
} from '@fsd/features/notification-center';
import {
  TripDraftDialog,
  useTripCreation,
} from '@fsd/features/trip-draft-dialog';
import {
  browserSession,
  conversationsApi,
  conversationUnreadChanges,
  identityApi,
} from '@fsd/shared/api';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiBrandLogo,
  UiButton,
} from '@fsd/shared/ui/kit';
import '@fsd/shared/ui/kit/kit.css';
import { createConversationUnread } from '../model/conversation-unread';
import WorkspaceAccount from './WorkspaceAccount.vue';
import './workspace-shell.css';

const props = defineProps<{ guest?: boolean; immersive?: boolean }>();
const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const { public: { aiTripPlannerEnabled } } = useRuntimeConfig();
const creating = useTripCreation();
const planning = ref(false);
provideNotificationCenter();
const canAccessAdmin = ref(false);
const sidebarStorageKey = 'tropio:sidebar-collapsed';
const sidebarPreference = ref<boolean>();
const compactSidebar = ref(false);
const animateSidebar = ref(false);
const sidebarCollapsed = computed(() => sidebarPreference.value ?? compactSidebar.value);
let compactMedia: MediaQueryList | undefined;
let unreadTimer: ReturnType<typeof setInterval> | undefined;
const unreadDescription = useId();
const { count: chatUnread, refresh: refreshChatUnread, invalidate: invalidateChatUnread } = createConversationUnread(
  () => props.guest ? undefined : browserSession?.profile.value?.id,
  () => document.visibilityState === 'visible',
  conversationsApi.unreadCount,
);

async function openAiDraft({ tripId, dayId }: { tripId: string; dayId: string }) {
  const path = `/trips/${encodeURIComponent(tripId)}/days/${encodeURIComponent(dayId)}/route`;
  if (router.currentRoute.value.path !== path) {
    await router.push(path);
    if (router.currentRoute.value.path !== path) {
      throw new Error('Trip editor did not open');
    }
  }
  creating.value = false;
  planning.value = false;
}

function syncSidebar() {
  compactSidebar.value = compactMedia?.matches ?? false;
}

function toggleSidebar() {
  animateSidebar.value = true;
  sidebarPreference.value = !sidebarCollapsed.value;
  try {
    localStorage.setItem(sidebarStorageKey, sidebarPreference.value ? '1' : '0');
  }
  catch {
    return;
  }
}

onMounted(() => {
  compactMedia = window.matchMedia('(max-width: 1039px)');
  syncSidebar();
  compactMedia.addEventListener('change', syncSidebar);
  try {
    const stored = localStorage.getItem(sidebarStorageKey);
    if (stored === '0' || stored === '1') {
      sidebarPreference.value = stored === '1';
    }
  }
  catch {
    return;
  }
});

onMounted(() => {
  void refreshChatUnread();
  conversationUnreadChanges.addEventListener('change', invalidateChatUnread);
  window.addEventListener('focus', refreshChatUnread);
  document.addEventListener('visibilitychange', refreshChatUnread);
  unreadTimer = setInterval(refreshChatUnread, 30_000);
});

onBeforeUnmount(() => {
  compactMedia?.removeEventListener('change', syncSidebar);
  conversationUnreadChanges.removeEventListener('change', invalidateChatUnread);
  window.removeEventListener('focus', refreshChatUnread);
  document.removeEventListener('visibilitychange', refreshChatUnread);
  clearInterval(unreadTimer);
});

onMounted(() => {
  watch(() => props.guest ? undefined : browserSession?.profile.value?.id, (viewerId, _previous, onCleanup) => {
    canAccessAdmin.value = false;
    if (!viewerId) {
      return;
    }
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    void identityApi.checkAdminAccess(controller.signal).then(() => {
      if (!controller.signal.aborted) {
        canAccessAdmin.value = true;
      }
    }).catch(() => undefined);
  }, { immediate: true, flush: 'sync' });
});

const mainEntries = [
  {
    id: 'feed',
    path: '/feed',
    label: 'workspace.feed.title',
    compactLabel: 'workspace.feed.title',
    icon: 'news',
  },
  {
    id: 'catalog',
    path: '/catalog',
    label: 'catalog.short',
    compactLabel: 'catalog.short',
    icon: 'compass',
  },
  {
    id: 'trips',
    path: '/trips',
    label: 'workspace.trips',
    compactLabel: 'workspace.tripsCompact',
    icon: 'suitcase',
  },
  {
    id: 'chats',
    path: '/chats',
    label: 'workspace.chats',
    compactLabel: 'workspace.chats',
    icon: 'chat',
  },
] as const;

const adminEntry = {
  id: 'admin',
  path: '/admin',
  label: 'workspace.admin',
  compactLabel: 'workspace.admin',
  icon: 'shieldCheck',
} as const;

const entries = computed(() => canAccessAdmin.value ? [...mainEntries, adminEntry] : mainEntries);

const active = computed(() => {
  if (route.path.replace(/\/$/, '') === '/map' || route.path.startsWith('/trip-friend-invitations/')) {
    return 'trips';
  }
  return entries.value.find(entry => route.path === entry.path || route.path.startsWith(entry.path + '/'))?.id;
});
</script>

<template>
  <div
    :class="{ 'workspace-shell': !guest, 'workspace-shell--immersive': !guest && immersive, 'workspace-shell--animate-sidebar': !guest && animateSidebar }"
    :data-compact-sidebar="guest ? undefined : sidebarCollapsed"
    :data-sidebar-collapsed="guest ? undefined : sidebarPreference"
  >
    <a v-if="!guest" class="workspace-skip" href="#workspace-content">{{ t('workspace.skipToContent') }}</a>

    <aside v-if="!guest" id="workspace-sidebar" class="workspace-sidebar">
      <NuxtLink :aria-label="t('workspace.openFeed')" class="workspace-brand" to="/feed">
        <UiBrandLogo alt="" class="workspace-sidebar-full-logo" :height="60" />
        <UiBrandLogo
          alt=""
          class="workspace-sidebar-icon"
          compact
          :height="40"
        />
      </NuxtLink>

      <nav :aria-label="t('workspace.navigation')">
        <ul class="workspace-nav">
          <li v-for="entry in entries" :key="entry.id">
            <NuxtLink
              :aria-current="active === entry.id ? (route.path === entry.path ? 'page' : 'location') : undefined"
              :aria-describedby="entry.id === 'chats' && chatUnread ? unreadDescription : undefined"
              :aria-label="t(entry.label)"
              class="workspace-nav-link"
              :data-active="active === entry.id"
              :external="entry.id === 'admin'"
              :title="sidebarCollapsed ? t(entry.label) : undefined"
              :to="entry.path"
            >
              <UiIcon :name="entry.icon" />
              <span aria-hidden="true" class="workspace-sidebar-label">{{ t(entry.label) }}</span>
              <span aria-hidden="true" class="workspace-nav-label-compact">{{ t(entry.compactLabel) }}</span>
              <template v-if="entry.id === 'chats' && chatUnread">
                <span aria-hidden="true" class="workspace-nav-count">{{ chatUnread > 99 ? '99+' : chatUnread }}</span>
                <span :id="unreadDescription" class="tk-sr-only">{{ t('chats.totalUnread', chatUnread) }}</span>
              </template>
            </NuxtLink>
          </li>
        </ul>
      </nav>

      <button
        aria-controls="workspace-sidebar"
        :aria-expanded="!sidebarCollapsed"
        :aria-label="t(sidebarCollapsed ? 'workspace.expandSidebar' : 'workspace.collapseSidebar')"
        class="workspace-nav-link workspace-sidebar-toggle"
        :title="t(sidebarCollapsed ? 'workspace.expandSidebar' : 'workspace.collapseSidebar')"
        type="button"
        @click="toggleSidebar"
      >
        <svg
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="1.7"
          viewBox="0 0 24 24"
        >
          <path d="m14 6-6 6 6 6" />
        </svg>
        <span aria-hidden="true" class="workspace-sidebar-label">{{ t('workspace.collapseSidebarShort') }}</span>
      </button>
    </aside>

    <div :class="{ 'workspace-main': !guest }">
      <header v-if="!guest" class="workspace-header">
        <NuxtLink :aria-label="t('workspace.openFeed')" class="workspace-brand workspace-header-brand" to="/feed">
          <UiBrandLogo alt="" :height="44" />
        </NuxtLink>
        <UiButton
          v-if="aiTripPlannerEnabled"
          aria-haspopup="dialog"
          :aria-label="t('workspace.aiAssistant')"
          class="workspace-assistant"
          icon-only
          variant="ghost"
          @click="planning = true"
        >
          <TrulyaAvatar />
        </UiButton>
        <div class="workspace-header-actions">
          <button
            aria-haspopup="dialog"
            :aria-label="t('workspace.createTrip')"
            class="tk-button tk-button-primary workspace-create"
            type="button"
            @click="creating = true"
          >
            <UiIcon name="plus" />
            <span>{{ t('workspace.createTrip') }}</span>
          </button>
          <NotificationBell />
          <WorkspaceAccount />
        </div>
      </header>
      <div
        :id="guest ? undefined : 'workspace-content'"
        :class="{ 'workspace-content': !guest }"
        :tabindex="guest ? undefined : -1"
      >
        <slot />
      </div>
    </div>
    <TripDraftDialog v-if="!guest" v-model="creating">
      <template v-if="aiTripPlannerEnabled" #creation-action="{ disabled }">
        <UiButton
          aria-haspopup="dialog"
          :disabled="disabled"
          @click="planning = true"
        >{{ t('tripDrafts.createWithAi') }}</UiButton>
      </template>
    </TripDraftDialog>
    <AiTripPlannerDialog
      v-if="!guest && aiTripPlannerEnabled"
      v-model="planning"
      :open-draft="openAiDraft"
    />
  </div>
</template>
