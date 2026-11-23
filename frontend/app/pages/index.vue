<script setup lang="ts">
import { SessionSplash } from '@fsd/shared/ui/session-check';

definePageMeta({ middleware: 'session-entry' });
useSeoMeta({ robots: 'noindex' });
</script>

<template>
  <main>
    <SessionSplash />
  </main>
</template>
