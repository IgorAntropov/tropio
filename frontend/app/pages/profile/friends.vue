<script setup lang="ts">
definePageMeta({
  redirect: (to) => {
    const tab = to.query.tab;
    return {
      path: '/profile',
      query: { section: 'friends', tab: tab === 'incoming' || tab === 'sent' ? tab : undefined },
    };
  },
});
</script>

<template>
  <div />
</template>
