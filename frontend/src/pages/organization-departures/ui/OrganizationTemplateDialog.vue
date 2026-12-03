<script setup lang="ts">
import {
  computed,
  ref,
  watch,
} from 'vue';
import { organizationsApi } from '@fsd/shared/api';
import type { OrganizationTemplate } from '@fsd/shared/api';
import {
  hasInvalidText,
  useFormValidation,
} from '@fsd/shared/ui/form';
import {
  UiButton,
  UiDialog,
  UiTextField,
} from '@fsd/shared/ui/kit';
import { useOrganizationMutation } from '../model/mutation';

const props = defineProps<{ organizationId: string; template?: OrganizationTemplate }>();
const open = defineModel<boolean>({ required: true });
const emit = defineEmits<{ saved: [template: OrganizationTemplate]; accessLost: []; refresh: [] }>();
const { t } = useI18n();
const title = ref('');
const description = ref('');
const days = ref<string[]>([]);
const source = ref<OrganizationTemplate>();
const { pending, problem, message, uncertain, save, clear } = useOrganizationMutation();
const locked = computed(() => pending.value || uncertain.value || problem.value?.status === 409);

function descriptionIssue(value: string) {
  if (hasInvalidText(value)) {
    return t('tripDrafts.titleInvalid');
  }
  if ([...value.trim()].length > 4000) {
    return t('tripDrafts.descriptionTooLong');
  }
}

const { errors, valid, touch, reset } = useFormValidation({
  title: () => {
    if (!title.value.trim()) {
      return t('tripDrafts.titleRequired');
    }
    if (hasInvalidText(title.value)) {
      return t('tripDrafts.titleInvalid');
    }
    if ([...title.value.trim()].length > 120) {
      return t('tripDrafts.titleTooLong');
    }
  },
  description: () => descriptionIssue(description.value),
  days: () => days.value.map(descriptionIssue).find(Boolean),
});

watch(open, (opening) => {
  if (opening) {
    source.value = props.template;
    title.value = props.template?.title ?? '';
    description.value = props.template?.description ?? '';
    days.value = props.template?.days.map(day => day.description ?? '') ?? [''];
    reset();
    clear();
  }
});

function closed() {
  if (uncertain.value || problem.value?.status === 409) {
    emit('refresh');
  }
}

async function submit() {
  if (!valid.value || pending.value || problem.value?.status === 409) {
    return;
  }
  const { organizationId } = props;
  const base = source.value;
  const body = {
    title: title.value.trim(),
    description: description.value.trim() || null,
    days: days.value.map(value => ({ description: value.trim() || null })),
  };
  await save(
    mutation => base
      ? organizationsApi.updateTemplate(organizationId, base.id, { ...body, template_revision_id: base.template_revision_id }, mutation)
      : organizationsApi.createTemplate(organizationId, body, mutation),
    (template) => {
      open.value = false;
      emit('saved', template);
    },
  );
  if (problem.value && [401, 403, 404].includes(problem.value.status)) {
    open.value = false;
    emit('accessLost');
  }
}
</script>

<template>
  <UiDialog
    v-model="open"
    class="organization-template-dialog"
    layout="landscape"
    :persistent="pending"
    size="large"
    :title="t(template ? 'organizations.editTemplate' : 'organizations.newTemplate')"
    @closed="closed"
  >
    <form
      v-if="open"
      class="organization-template-form"
      novalidate
      @submit.prevent="submit"
    >
      <div class="organization-template-fields">
        <UiTextField
          v-model="title"
          :disabled="locked"
          :error="errors.title"
          :label="t('organizations.templateTitle')"
          required
          @blur="touch('title')"
        />
        <UiTextField
          v-model="description"
          :disabled="locked"
          :error="errors.description"
          :label="t('tripDrafts.description')"
          :rows="2"
          @blur="touch('description')"
        />
        <UiTextField
          v-for="(_, index) in days"
          :key="index"
          :disabled="locked"
          :error="errors.days ? descriptionIssue(days[index]!) : undefined"
          :label="t('organizations.day', { number: index + 1 })"
          :model-value="days[index] ?? ''"
          :rows="2"
          @blur="touch('days')"
          @update:model-value="days[index] = $event"
        />
        <div class="organization-template-days">
          <UiButton :disabled="locked || days.length >= 31" @click="days.push('')">{{ t('organizations.addDay') }}</UiButton>
          <UiButton
            v-if="days.length > 1"
            :disabled="locked"
            variant="ghost"
            @click="days.pop()"
          >{{ t('organizations.removeDay') }}</UiButton>
        </div>
      </div>
      <footer class="organization-template-footer">
        <p v-if="message" class="tk-field-error" role="alert">
          {{ uncertain ? t('organizations.unknownResult') : problem?.status === 409 ? t('organizations.templateChanged') : t(message) }}
        </p>
        <UiButton
          :disabled="!valid || problem?.status === 409"
          :loading="pending"
          type="submit"
          variant="primary"
        >{{ t(uncertain ? 'catalog.retry' : 'organizations.saveTemplate') }}</UiButton>
      </footer>
    </form>
  </UiDialog>
</template>

<style scoped>
.organization-template-dialog :deep(.tk-dialog-inner) { block-size: 100%; grid-template-rows: auto minmax(0, 1fr); }
.organization-template-form { display: grid; grid-template-rows: minmax(0, 1fr) auto; gap: var(--tk-space-4); min-block-size: 0; }
.organization-template-fields { display: grid; align-content: start; gap: var(--tk-space-4); overflow: auto; }
.organization-template-days { display: flex; flex-wrap: wrap; gap: var(--tk-space-2); }
.organization-template-days .tk-ui-button, .organization-template-footer .tk-ui-button { inline-size: auto; }
.organization-template-footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--tk-space-3); padding-block-start: var(--tk-space-3); border-block-start: 1px solid var(--tk-line); }
.organization-template-footer p { margin: 0; flex: 1; }
@media (max-width: 639px) {
  .organization-template-footer { align-items: stretch; flex-direction: column; }
}
</style>
