<script setup lang="ts">
import { UiSegmented } from '@fsd/shared/ui/kit';
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
} from 'vue';
import type {
  AdminRecord,
  AdminSection,
} from '../model/demo';
import {
  demoData,
  sectionGroups,
  sections,
  tabs,
} from '../model/demo';
import AdminChart from './AdminChart.vue';
import AdminModerationReportsPanel from './AdminModerationReportsPanel.vue';
import AdminIcon from './AdminIcon.vue';
import AdminRecordDetail from './AdminRecordDetail.vue';
import AdminRecords from './AdminRecords.vue';
import AdminUsersPanel from './AdminUsersPanel.vue';
import '@fsd/shared/ui/kit/kit.css';
import './admin.css';

const props = defineProps<{ live?: boolean }>();
const { t } = useI18n();
const base = useRuntimeConfig().app.baseURL.replace(/\/+$/, '');
const data = ref(props.live ? undefined : demoData());
const initialSection = props.live ? 'people' : 'overview';
const section = ref<AdminSection>(initialSection);
const activeTab = ref(0);
const menuOpen = ref(false);
const menu = ref<HTMLButtonElement>();
const sidebar = ref<HTMLElement>();
const workspace = ref<HTMLElement>();
const usersPanel = ref<InstanceType<typeof AdminUsersPanel>>();
const query = ref('');
const filter = ref('');
const dictionary = ref('0');
const metric = ref('0');
const reportPeriod = ref(0);
const detail = ref<AdminRecord | null>(null);
const toast = ref('');
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let detailButton: HTMLElement | undefined;
let narrowScreen: MediaQueryList | undefined;
const pending = computed(() => data.value?.reviews.filter(item => item.status === 'pending').length ?? 0);
const current = computed<{ title: string; description?: string }>(() => sections[section.value]);
const viewingUsers = computed(() => section.value === 'people' && activeTab.value === 0);
const viewingReports = computed(() => props.live && section.value === 'moderation');
const sectionTabs = computed(() => viewingReports.value ? undefined : tabs[section.value]);
const pageTitle = computed(() => viewingReports.value ? t('admin.moderation.title') : current.value.title);
const stats = computed(() => [
  {
    name: 'Публикации за 7 дней',
    value: 31,
    note: 'Всего за период',
    section: 'analytics' as const,
  },
  {
    name: 'Требуют внимания',
    value: data.value?.tasks.filter(row => row.status === 'failed').length ?? 0,
    note: 'Фоновые задачи',
    section: 'system' as const,
  },
  {
    name: 'Ждут проверки',
    value: data.value?.organizations.filter(row => row.status === 'unverified').length ?? 0,
    note: 'Организации',
    section: 'people' as const,
    tab: 1,
  },
]);
const reportMetrics = ['Публикации', 'Снятия с публикации', 'Разделения треков'].map((label, index) => ({ label, value: String(index) }));

useSeoMeta({
  title: () => `${pageTitle.value} · Администрирование · Тру-ла-ла`,
  robots: 'noindex, nofollow',
});

const tabPaths: Partial<Record<AdminSection, string>> = {
  people: 'organizations',
  system: 'integrations',
  content: 'dictionaries',
};
const sectionAnchors = sectionGroups.flatMap(group => group.flatMap(item =>
  tabPaths[item] ? [item, `${item}/${tabPaths[item]}`] : [item],
));

function sectionHref(next: AdminSection, tab = 0) {
  return `#${next}${tab === 1 && tabPaths[next] ? `/${tabPaths[next]}` : ''}`;
}

function changeSection(moveFocus = true) {
  const [selected, subsection] = window.location.hash.slice(1).split('/');
  if (selected === 'workspace') {
    return;
  }
  const next = selected && Object.hasOwn(sections, selected) ? selected as AdminSection : initialSection;
  section.value = next;
  activeTab.value = subsection && subsection === tabPaths[next] ? 1 : 0;
  menuOpen.value = false;
  query.value = '';
  filter.value = '';
  detail.value = null;
  if (moveFocus) {
    void nextTick(() => {
      window.scrollTo(0, 0);
      workspace.value?.focus({ preventScroll: true });
    });
  }
}

function selectTab(index: number, focus = false) {
  activeTab.value = index;
  query.value = '';
  filter.value = '';
  if (focus) {
    void nextTick(() => workspace.value?.querySelector<HTMLElement>(`#tab-${index}`)?.focus());
  }
}

function tabKey(event: KeyboardEvent) {
  const count = sectionTabs.value?.length ?? 0;
  if (!count) {
    return;
  }
  const target = {
    ArrowLeft: (activeTab.value - 1 + count) % count,
    ArrowRight: (activeTab.value + 1) % count,
    Home: 0,
    End: count - 1,
  }[event.key];
  if (target !== undefined) {
    event.preventDefault();
    selectTab(target, true);
  }
}

function inspect(row: AdminRecord, button: HTMLElement) {
  detailButton = button;
  detail.value = row;
}

function closeDetail() {
  detail.value = null;
  if (detailButton?.isConnected) {
    detailButton.focus();
  }
  else {
    workspace.value?.querySelector<HTMLElement>('[name=admin-search]')?.focus();
  }
  detailButton = undefined;
}

function recordChange(entry: Omit<AdminRecord, 'id' | 'actor' | 'date'>) {
  if (!data.value) {
    return;
  }
  const clock = new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit' }).format(new Date());
  data.value.audit.unshift({
    ...entry,
    id: `l${data.value.audit.length + 1}`,
    actor: 'Мария Орлова',
    date: `Сегодня, ${clock}`,
  });
  toast.value = entry.name;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.value = '';
  }, 3900);
}

function hashChanged() {
  changeSection();
}

function followLink(event: MouseEvent) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-route]');
  if (!link?.hash || (!props.live && link.hash !== window.location.hash)) {
    return;
  }
  event.preventDefault();
  if (link.hash !== window.location.hash) {
    usersPanel.value?.rememberScroll();
    window.history.pushState(window.history.state, '', link.hash);
  }
  changeSection();
}

function closeMenu() {
  menuOpen.value = false;
  void nextTick(() => menu.value?.focus());
}

function toggleMenu() {
  if (menuOpen.value) {
    closeMenu();
    return;
  }
  menuOpen.value = true;
  void nextTick(() => sidebar.value?.querySelector<HTMLElement>('[aria-current=page]')?.focus());
}

function menuKeys(event: KeyboardEvent) {
  if (!menuOpen.value) {
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    closeMenu();
    return;
  }
  if (event.key !== 'Tab' || !sidebar.value) {
    return;
  }
  const items = [...sidebar.value.querySelectorAll<HTMLAnchorElement>('a[href]')];
  const start = items[0];
  const end = items.at(-1);
  const active = document.activeElement;
  const outside = !sidebar.value.contains(active);
  if (outside || (event.shiftKey ? active === start : active === end)) {
    event.preventDefault();
    (event.shiftKey ? end : start)?.focus();
  }
}

function closeWideMenu(event: MediaQueryListEvent) {
  if (!event.matches) {
    menuOpen.value = false;
  }
}

onMounted(() => {
  changeSection(false);
  narrowScreen = window.matchMedia('(max-width: 740px)');
  narrowScreen.addEventListener('change', closeWideMenu);
  window.addEventListener('hashchange', hashChanged);
});

onUnmounted(() => {
  narrowScreen?.removeEventListener('change', closeWideMenu);
  window.removeEventListener('hashchange', hashChanged);
  clearTimeout(toastTimer);
});
</script>

<template>
  <div
    class="admin-page"
    :class="{ 'menu-open': menuOpen }"
    @click="followLink"
    @keydown="menuKeys"
  >
    <span
      v-for="anchor in sectionAnchors"
      :id="anchor"
      :key="anchor"
      aria-hidden="true"
      class="section-anchor"
    />
    <a class="skip-link" href="#workspace" @click.prevent="workspace?.focus()">К содержимому</a>
    <div class="shell">
      <aside ref="sidebar" aria-label="Боковая панель" class="sidebar">
        <a class="brand" data-route="overview" href="#overview">
          <span class="brand-mark"><img alt="" :src="`${base}/trulala-icon.svg`"></span>
          <span><strong>Тру-ла-ла</strong><small>Администрирование</small></span>
        </a>
        <nav id="navigation" aria-label="Разделы администрирования">
          <div v-for="group in sectionGroups" :key="group[0]" class="nav-group">
            <a
              v-for="item in group"
              :key="item"
              :aria-current="item === section ? 'page' : undefined"
              class="nav-item"
              :data-route="item"
              :href="sectionHref(item)"
            >
              <AdminIcon :name="sections[item].icon" :size="18" />
              <span>{{ sections[item].title }}</span>
              <span
                v-if="item === 'moderation' && pending"
                :aria-label="`${pending} ожидают проверки`"
                class="nav-count"
              >{{ pending }}</span>
            </a>
          </div>
          <div class="nav-group">
            <a
              aria-label="Документация, новая вкладка"
              class="nav-item"
              :href="`${base}/${live ? 'admin/handbook' : '_local/handbook'}/index.html`"
              rel="noopener"
              target="_blank"
            >
              <AdminIcon name="book" :size="18" /><span>Документация</span>
            </a>
            <NuxtLink
              v-if="live"
              class="nav-item admin-back-link"
              external
              to="/feed"
            >
              <AdminIcon name="right" :size="18" /><span>{{ t('admin.back') }}</span>
            </NuxtLink>
          </div>
        </nav>
        <div v-if="data" class="sidebar-foot"><span class="signal" /><span>Демонстрационные данные</span></div>
      </aside>
      <div class="work-area" :inert="menuOpen">
        <header class="bar">
          <button
            ref="menu"
            aria-controls="navigation"
            :aria-expanded="menuOpen"
            :aria-label="menuOpen ? 'Закрыть меню' : 'Открыть меню'"
            class="icon-button menu-button"
            data-action="menu"
            type="button"
            @click="toggleMenu"
          ><AdminIcon name="menu" /></button>
          <div aria-label="Текущий раздел" class="breadcrumbs">
            <span class="root-crumb">Администрирование</span><span aria-hidden="true" class="crumb-divider">/</span><span id="crumb">{{ current.title }}</span>
          </div>
          <div v-if="data" class="operator">
            <img alt="" :src="`${base}/avatars/avatar_01.png`">
            <div><strong>Мария Орлова</strong><small>Администратор</small></div>
          </div>
        </header>
        <main id="workspace" ref="workspace" tabindex="-1">
          <div class="page-head">
            <div>
              <h1>{{ pageTitle }}</h1>
              <p v-if="current.description && (!live || section === 'people')">{{ current.description }}</p>
            </div>
            <time v-if="data && section === 'overview'" datetime="2026-11-23">Понедельник, 23 ноября</time>
          </div>
          <template v-if="data && section === 'overview'">
            <section class="overview-hero">
              <div class="hero-body">
                <strong class="hero-number">{{ pending }}</strong>
                <h2>В очереди на модерацию</h2>
                <p>Проверь публикации, фотографии и жалобы.</p>
                <a class="button primary" data-route="moderation" href="#moderation">Открыть очередь <AdminIcon name="right" :size="16" /></a>
              </div>
              <a
                class="hero-caption"
                href="https://www.openstreetmap.org/copyright"
                rel="noopener"
                target="_blank"
              >© OpenStreetMap</a>
            </section>
            <div class="quick-stats">
              <a
                v-for="item in stats"
                :key="item.section"
                class="quick-stat"
                :data-route="item.section"
                :href="sectionHref(item.section, item.tab)"
              >
                <AdminIcon name="right" :size="16" />
                <span>{{ item.name }}</span><strong>{{ item.value }}</strong><span class="delta">{{ item.note }}</span>
              </a>
            </div>
            <div class="two-col">
              <AdminChart />
              <section class="panel">
                <div class="panel-head">
                  <h2>Последние действия</h2>
                  <a class="text-link" data-route="audit" href="#audit">В журнал <AdminIcon name="right" :size="16" /></a>
                </div>
                <ul class="event-list">
                  <li v-for="item in data.audit.slice(0, 4)" :key="item.id">
                    <span><AdminIcon :name="item.type ?? 'audit'" :size="16" /></span>
                    <div><strong>{{ item.name }}</strong><small>{{ item.object }}</small></div>
                    <time>{{ item.date?.split(', ').at(-1) }}</time>
                  </li>
                </ul>
              </section>
            </div>
          </template>
          <template v-else-if="data && section === 'analytics'">
            <UiSegmented
              v-model="metric"
              class="admin-segments"
              label="Показатели"
              :options="reportMetrics"
            />
            <AdminChart v-model="reportPeriod" :metric="Number(metric)" report />
          </template>
          <template v-else>
            <div
              v-if="sectionTabs?.length"
              aria-label="Подразделы"
              class="tabs"
              role="tablist"
              @keydown="tabKey"
            >
              <button
                v-for="(label, index) in sectionTabs"
                :id="`tab-${index}`"
                :key="label"
                aria-controls="tab-panel"
                :aria-selected="activeTab === index"
                role="tab"
                :tabindex="activeTab === index ? 0 : -1"
                type="button"
                @click="selectTab(index)"
              >{{ label }}</button>
            </div>
            <div
              id="tab-panel"
              :aria-labelledby="sectionTabs?.length ? `tab-${activeTab}` : undefined"
              :role="sectionTabs?.length ? 'tabpanel' : undefined"
            >
              <AdminRecords
                v-if="data"
                v-model:dictionary="dictionary"
                v-model:filter="filter"
                v-model:query="query"
                :base="base"
                :data="data"
                :section="section"
                :tab="activeTab"
                @inspect="inspect"
              />
              <template v-else>
                <div v-show="viewingUsers">
                  <AdminUsersPanel ref="usersPanel" :active="viewingUsers" />
                </div>
                <AdminModerationReportsPanel v-if="viewingReports" />
                <div v-else-if="!viewingUsers" class="panel admin-section-notice">
                  <p>{{ t('admin.unavailableSection') }}</p>
                  <a class="button" data-route="people" href="#people">{{ sections.people.title }}</a>
                </div>
              </template>
            </div>
          </template>
        </main>
      </div>
    </div>
    <AdminRecordDetail
      v-if="data"
      :base="base"
      :record="detail"
      @change="recordChange"
      @closed="closeDetail"
    />
    <div
      id="announce"
      aria-atomic="true"
      class="toast"
      role="status"
    >{{ toast }}</div>
    <button
      v-if="menuOpen"
      aria-label="Закрыть меню"
      class="mobile-scrim"
      data-action="menu"
      tabindex="-1"
      type="button"
      @click="closeMenu"
    />
  </div>
</template>
