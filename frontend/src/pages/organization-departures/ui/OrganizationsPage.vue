<script setup lang="ts">
import { PhArrowLeft } from '@phosphor-icons/vue';
import {
  computed,
  ref,
} from 'vue';
import {
  canRetryRead,
  organizationsApi,
} from '@fsd/shared/api';
import type { OrganizationTemplate } from '@fsd/shared/api';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiBackLink,
  UiButton,
  UiSelect,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import { WorkspacePage } from '@fsd/shared/ui/workspace-page';
import { useOrganizationRead } from '../model/read';
import {
  organizationDeparturesPath,
  organizationsPath,
} from '../paths';
import OrganizationTemplateDialog from './OrganizationTemplateDialog.vue';
import '@fsd/shared/ui/kit/kit.css';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const creating = ref(false);
const memberships = useOrganizationRead(() => 'memberships', (_, signal) => organizationsApi.memberships(signal));
const options = computed(() => memberships.data.value?.items.map(item => ({ value: item.id, label: item.name })) ?? []);
const organization = computed(() => {
  const query = route.query.organization;
  const items = memberships.data.value?.items ?? [];
  return typeof query === 'string' ? items.find(item => item.id === query) : items[0];
});
const templates = useOrganizationRead(() => organization.value?.id, organizationsApi.templates);
const selected = computed<readonly string[]>({
  get: () => organization.value ? [organization.value.id] : [],
  set: (values) => {
    creating.value = false;
    void router.replace({ path: organizationsPath, query: { organization: values[0] } });
  },
});
const status = computed(() => memberships.status.value ?? templates.status.value);
const loading = computed(() => memberships.loading.value || templates.loading.value);

function retry() {
  if (memberships.status.value) {
    void memberships.load();
  }
  else {
    void templates.load();
  }
}

function accessLost() {
  templates.invalidate(404);
  void memberships.load();
}

function templateCreated(template: OrganizationTemplate) {
  void router.push(organizationDeparturesPath(template.organization_id, template.id));
}
</script>

<template>
  <WorkspacePage :data-scroll-pending="loading || undefined">
    <section :aria-label="t('organizations.title')" class="organization-index">
      <header class="organization-index-header">
        <UiBackLink class="organization-index-back" to="/trips">
          <PhArrowLeft aria-hidden="true" />{{ t('workspace.trips') }}
        </UiBackLink>
        <h1 class="workspace-page-title">{{ t('organizations.title') }}</h1>
      </header>
      <UiSkeleton v-if="memberships.loading.value" class="organization-index-filter" />
      <div v-else-if="options.length" class="organization-index-picker">
        <UiSelect
          v-model="selected"
          class="organization-index-filter"
          :label="t('organizations.organization')"
          :options="options"
        />
        <NuxtLink
          v-if="organization"
          class="tk-button"
          :to="{ path: '/organizations/' + organization.id, query: { returnTo: route.fullPath } }"
        >{{ t('organizationProfile.link') }}</NuxtLink>
      </div>
      <SystemErrorState v-if="status" compact :status-code="status">
        <UiButton v-if="canRetryRead(status)" @click="retry">{{ t('catalog.retry') }}</UiButton>
      </SystemErrorState>
      <template v-else-if="loading">
        <span class="tk-sr-only" role="status">{{ t('organizations.loading') }}</span>
        <UiSkeleton v-for="row in 3" :key="row" class="organization-index-loading" />
      </template>
      <template v-else-if="organization">
        <div class="organization-index-actions">
          <h2>{{ t('organizations.templates') }}</h2>
          <UiButton variant="primary" @click="creating = true">{{ t('organizations.newTemplate') }}</UiButton>
        </div>
        <OrganizationTemplateDialog
          :key="organization.id"
          v-model="creating"
          :organization-id="organization.id"
          @access-lost="accessLost"
          @refresh="templates.load"
          @saved="templateCreated"
        />
        <ul v-if="templates.data.value?.items.length" class="organization-index-list">
          <li v-for="template in templates.data.value.items" :key="template.id">
            <NuxtLink class="tk-button" :to="organizationDeparturesPath(organization.id, template.id)">
              {{ template.title }}
            </NuxtLink>
          </li>
        </ul>
        <UiEmptyState
          v-else
          :description="t('organizations.noTemplates')"
          illustration="trips"
          role="status"
        />
      </template>
      <UiEmptyState
        v-else
        :description="t(options.length ? 'organizations.selectOrganization' : 'organizations.noOrganizations')"
        illustration="trips"
        role="status"
      />
    </section>
  </WorkspacePage>
</template>

<style scoped>
.organization-index { display: grid; align-content: start; gap: var(--tk-space-4); max-inline-size: 64rem; padding: var(--tk-space-4); margin-inline: auto; }
.organization-index-header { display: grid; justify-items: start; gap: var(--tk-space-2); }
.organization-index-back { display: inline-flex; align-items: center; gap: var(--tk-space-2); color: var(--tk-accent); font-weight: 650; text-decoration: none; }
.organization-index-header h1, .organization-index-actions h2 { margin: 0; }
.organization-index-picker { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tk-space-2); }
.organization-index-picker .organization-index-filter { flex: 1 1 16rem; }
.organization-index-filter { max-inline-size: 28rem; min-block-size: var(--tk-target); }
.organization-index-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--tk-space-3); }
.organization-index-actions .tk-ui-button { inline-size: auto; }
.organization-index-list { display: grid; gap: var(--tk-space-2); padding: 0; margin: 0; list-style: none; }
.organization-index-list li .tk-button { inline-size: 100%; justify-content: flex-start; text-align: start; text-decoration: none; overflow-wrap: anywhere; }
.organization-index-loading { min-block-size: var(--tk-target); }
</style>
