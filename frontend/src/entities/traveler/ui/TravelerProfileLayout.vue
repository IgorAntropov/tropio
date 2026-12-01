<script setup lang="ts">
defineProps<{ single?: boolean; detailsPending?: boolean }>();

const content = useTemplateRef('content');
const activity = useTemplateRef('activity');
const activityScroll = useTemplateRef('activityScroll');

defineExpose({ content, activity, activityScroll });
</script>

<template>
  <div
    ref="content"
    class="profile-content"
    :class="{ 'profile-content-single': single }"
    data-scroll-region="profile"
  >
    <div class="profile-details">
      <div
        class="profile-details-scroll"
        :data-scroll-pending="detailsPending || undefined"
        data-scroll-region="profile-details"
      >
        <slot name="personal" />
      </div>
      <slot name="footer" />
    </div>
    <div v-if="!single" ref="activity" class="profile-sections">
      <div v-if="$slots['activity-header']" class="profile-tabs-bar"><slot name="activity-header" /></div>
      <div ref="activityScroll" class="profile-activity-scroll" data-scroll-region="profile-activity">
        <slot name="activity" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.profile-content { --profile-pad: clamp(1rem, 2.15vw, 2rem); position: relative; display: grid; grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr); grid-template-rows: minmax(0, 1fr); block-size: 100%; overflow: clip; background: var(--tk-surface); }
.profile-content-single { grid-template-columns: minmax(0, 1fr); }
.profile-details, .profile-sections { display: flex; flex-direction: column; min-inline-size: 0; }
.profile-details-scroll, .profile-activity-scroll { flex: 1; min-block-size: 0; overflow: auto; overscroll-behavior: contain; }
.profile-details-scroll { padding: var(--profile-pad); }
.profile-sections { border-inline-start: 1px solid var(--tk-line); }
.profile-tabs-bar { flex: none; padding: var(--profile-pad) var(--profile-pad) 0; background: var(--tk-surface); }
.profile-activity-scroll { padding: var(--tk-space-4) var(--profile-pad) var(--profile-pad); }
.profile-activity-scroll:first-child { padding-block-start: var(--profile-pad); }
@media (max-width: 800px) {
  .profile-content { display: block; overflow: auto; overscroll-behavior: contain; scroll-padding-block-start: 4.5rem; }
  .profile-details, .profile-sections { display: block; }
  .profile-details-scroll, .profile-activity-scroll { overflow: visible; }
  .profile-sections { border-inline-start: 0; border-block-start: 1px solid var(--tk-line); }
  .profile-tabs-bar { position: sticky; z-index: 1; inset-block-start: 0; padding-block: var(--tk-space-2); }
}
</style>
