<script setup lang="ts">
import {
  onMounted,
  ref,
  watch,
} from 'vue';
import { organizationsApi } from '@fsd/shared/api';
import { workspaceMemberKey } from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import { UiButton } from '@fsd/shared/ui/kit';

const { t } = useI18n();
const router = useRouter();
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const available = ref(false);

onMounted(() => {
  watch(() => member.value?.id, (viewer, _, cleanup) => {
    available.value = false;
    if (!viewer) {
      return;
    }
    const request = new AbortController();
    cleanup(() => request.abort());
    void organizationsApi.memberships(request.signal).then(({ items }) => {
      if (!request.signal.aborted && viewer === member.value?.id) {
        available.value = items.length > 0;
      }
    }).catch(() => undefined);
  }, { immediate: true, flush: 'sync' });
});
</script>

<template>
  <UiButton v-if="available" class="account-organizations-link" @click="router.push('/trips/organizations')">
    {{ t('organizations.title') }}
  </UiButton>
</template>

<style scoped>
.account-organizations-link { inline-size: auto; justify-self: start; }
</style>
