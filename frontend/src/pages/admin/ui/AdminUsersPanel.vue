<script setup lang="ts">
import {
  browserSession,
  identityApi,
  IdentityResponseError,
  sessionEvents,
} from '@fsd/shared/api';
import type {
  AdminUserList,
  AdminUserStatus,
} from '@fsd/shared/api';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiButton,
  UiSearchField,
  UiSelect,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import AdminIcon from './AdminIcon.vue';
import { statusText } from '../model/demo';

const props = defineProps<{ active: boolean }>();
const { t, locale } = useI18n();
const dateFormat = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium' }));
const search = ref('');
const selection = ref<readonly string[]>([]);
const statuses: AdminUserStatus[] = ['active', 'blocked', 'unverified'];
const options = computed(() => [
  { value: '', label: t('admin.users.allStatuses') },
  ...statuses.map(value => ({ value, label: t(`admin.users.statusOptions.${value}`) })),
]);
const query = computed(() => search.value.trim());
const status = computed(() => statuses.find(value => value === selection.value[0]));
const filtered = computed(() => Boolean(query.value || status.value));
const page = ref(1);
const retry = ref(0);
const enabled = ref(false);
const result = shallowRef<AdminUserList>();
const pending = ref(true);
const failed = ref(false);
const paginated = ref(false);
const pageIndicator = ref<HTMLElement>();
const active = computed(() => enabled.value && props.active);
let scrollPosition = 0;
let scrollReady = false;
let listHash = '';
let restoreScroll = false;

watch([query, status], () => {
  page.value = 1;
  paginated.value = false;
  scrollPosition = 0;
});

function clearList() {
  scrollReady = false;
  result.value = undefined;
  failed.value = false;
  pending.value = true;
}

function accessLost() {
  enabled.value = false;
  clearList();
  showError({ statusCode: 404, statusMessage: 'Not found' });
}

watch([active, query, status, page, retry], ([ready, q, selected, number], [wasReady, previousQuery], onCleanup) => {
  clearList();
  if (!ready) {
    return;
  }
  restoreScroll ||= !wasReady;

  const request = new AbortController();
  const revision = browserSession?.revision();
  async function load() {
    try {
      const response = await identityApi.listAdminUsers({ q, status: selected, page: number }, request.signal);
      if (!request.signal.aborted && browserSession?.revision() === revision) {
        result.value = response;
        paginated.value ||= response.has_more;
        pending.value = false;
        await nextTick();
        if (!request.signal.aborted) {
          listHash = window.location.hash;
          if (restoreScroll) {
            window.scrollTo(0, scrollPosition);
            restoreScroll = false;
          }
          scrollPosition = window.scrollY;
          scrollReady = true;
        }
      }
    }
    catch (error) {
      if (request.signal.aborted) {
        return;
      }
      if (error instanceof IdentityResponseError && [401, 404].includes(error.status)) {
        accessLost();
        return;
      }
      if (browserSession?.revision() !== revision) {
        return;
      }
      failed.value = true;
      pending.value = false;
    }
  }
  const timer = window.setTimeout(() => void load(), q !== previousQuery ? 250 : 0);
  onCleanup(() => {
    window.clearTimeout(timer);
    request.abort();
  });
});

function trackScroll() {
  if (active.value && scrollReady && window.location.hash === listHash) {
    scrollPosition = window.scrollY;
  }
}

defineExpose({ rememberScroll: trackScroll });

function turnPage(offset: number) {
  pageIndicator.value?.focus({ preventScroll: true });
  page.value += offset;
}

function hide() {
  enabled.value = false;
  clearList();
}

function restore(event: PageTransitionEvent) {
  if (event.persisted) {
    enabled.value = true;
  }
}

onMounted(() => {
  enabled.value = true;
  sessionEvents.addEventListener('changed', accessLost);
  sessionEvents.addEventListener('expired', accessLost);
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', restore);
  window.addEventListener('scroll', trackScroll, { passive: true });
});
onUnmounted(() => {
  sessionEvents.removeEventListener('changed', accessLost);
  sessionEvents.removeEventListener('expired', accessLost);
  window.removeEventListener('pagehide', hide);
  window.removeEventListener('pageshow', restore);
  window.removeEventListener('scroll', trackScroll);
});
</script>

<template>
  <div class="controls">
    <UiSearchField
      v-model="search"
      class="admin-search"
      :label="t('admin.users.search')"
      :maxlength="120"
      name="admin-search"
    />
    <UiSelect
      v-model="selection"
      class="admin-user-filter"
      :label="t('admin.users.filter')"
      label-hidden
      :options="options"
      :placeholder="t('admin.users.allStatuses')"
    />
  </div>
  <div :aria-busy="pending || undefined">
    <div v-if="pending" class="panel admin-users-loading" role="status">
      <span class="visually-hidden">{{ t('admin.users.loading') }}</span>
      <UiSkeleton v-for="row in 4" :key="row" />
    </div>
    <UiEmptyState
      v-else-if="failed"
      class="panel"
      heading="h3"
      illustration="people"
      size="compact"
      :title="t('admin.users.failed')"
    >
      <UiButton @click="retry++">{{ t('admin.users.retry') }}</UiButton>
    </UiEmptyState>
    <UiEmptyState
      v-else-if="!result?.items.length"
      class="panel"
      :description="filtered ? t('admin.empty.refine') : undefined"
      heading="h3"
      :illustration="filtered ? 'search' : 'people'"
      size="compact"
      :title="t(filtered ? 'admin.users.noMatches' : 'admin.users.empty')"
    />
    <div v-else class="panel">
      <table class="records admin-users-table">
        <colgroup><col style="width: 46%"><col style="width: 25%"><col style="width: 29%"></colgroup>
        <thead><tr>
          <th scope="col">{{ t('admin.users.name') }}</th>
          <th scope="col">{{ t('admin.users.date') }}</th>
          <th scope="col">{{ t('admin.users.status') }}</th>
        </tr></thead>
        <tbody>
          <tr v-for="user in result.items" :key="user.id">
            <td>
              <span class="person">
                <span class="item-icon"><AdminIcon name="people" :size="18" /></span>
                <span>
                  <span class="record-main">{{ user.display_name }}</span>
                  <span class="meta">{{ user.email ?? t('admin.users.noEmail') }}</span>
                </span>
              </span>
            </td>
            <td><time :datetime="user.created_at">{{ dateFormat.format(new Date(user.created_at)) }}</time></td>
            <td><span class="badge" :class="statusText[user.status][1]">{{ t(`admin.users.statuses.${user.status}`) }}</span></td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
  <nav
    v-if="paginated"
    :aria-label="t('admin.users.pagination')"
    class="admin-users-pagination"
  >
    <UiButton :disabled="page === 1 || pending" @click="turnPage(-1)">{{ t('admin.users.previous') }}</UiButton>
    <span ref="pageIndicator" aria-live="polite" tabindex="-1">{{ t('admin.users.page', { page }) }}</span>
    <UiButton :disabled="!result?.has_more || pending" @click="turnPage(1)">{{ t('admin.users.next') }}</UiButton>
  </nav>
</template>
