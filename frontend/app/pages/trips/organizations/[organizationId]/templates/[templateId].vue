<script setup lang="ts">
import { OrganizationDeparturesPage } from '@fsd/pages/organization-departures';
import { isResourceId } from '@fsd/shared/api';

definePageMeta({
  layout: 'workspace',
  middleware: 'workspace',
  key: route => route.path,
  validate: route => isResourceId(route.params.organizationId) && isResourceId(route.params.templateId),
});

const route = useRoute();
const { t } = useI18n();
useHead(() => ({
  title: t('pageTitle', { title: t('organizations.departures') }),
  meta: [{ name: 'robots', content: 'noindex' }],
}));
</script>

<template>
  <OrganizationDeparturesPage
    :organization-id="String(route.params.organizationId)"
    :template-id="String(route.params.templateId)"
  />
</template>
