<script setup lang="ts">
withDefaults(defineProps<{ name: string; size?: number }>(), { size: 20 });
</script>

<template>
  <svg
    aria-hidden="true"
    fill="none"
    :height="size"
    stroke="currentColor"
    stroke-linecap="round"
    stroke-linejoin="round"
    stroke-width="1.65"
    viewBox="0 0 24 24"
    :width="size"
  >
    <g v-if="name === 'overview'"><rect
      height="7"
      rx="1.4"
      width="7"
      x="3"
      y="3"
    /><rect
      height="7"
      rx="1.4"
      width="7"
      x="14"
      y="3"
    /><rect
      height="7"
      rx="1.4"
      width="7"
      x="3"
      y="14"
    /><rect
      height="7"
      rx="1.4"
      width="7"
      x="14"
      y="14"
    /></g>
    <g v-else-if="name === 'shield'"><path d="M12 22c4.5-2.3 8-5.3 8-10V5l-8-3-8 3v7c0 4.7 3.5 7.7 8 10Z" /><path d="m8.5 12 2.2 2.2 4.8-4.8" /></g>
    <g v-else-if="name === 'people'"><circle cx="9" cy="7" r="3" /><path d="M2 20v-2.5A4.5 4.5 0 0 1 6.5 13h5a4.5 4.5 0 0 1 4.5 4.5V20M17 4a3 3 0 0 1 0 6m1.5 3a4.5 4.5 0 0 1 3.5 4.4V20" /></g>
    <g v-else-if="name === 'content'"><rect
      height="16"
      rx="2"
      width="18"
      x="3"
      y="4"
    /><path d="m3 15 4-4 4 4 2-2 5 5" /><circle cx="16" cy="8" r="1" /></g>
    <g v-else-if="name === 'chart'"><path d="M3 3v18h18M7 16l4-6 4 3 5-7" /></g>
    <g v-else-if="name === 'system'"><rect
      height="6"
      rx="2"
      width="18"
      x="3"
      y="4"
    /><rect
      height="6"
      rx="2"
      width="18"
      x="3"
      y="14"
    /><path d="M7 7h.02M7 17h.02m4-10h6m-6 10h6" /></g>
    <g v-else-if="name === 'book'"><path d="M12 6v14m0-14c-3-2-6-2.5-9-1.5v14c3-1 6-.5 9 1.5 3-2 6-2.5 9-1.5v-14C18 3.5 15 4 12 6Z" /></g>
    <g v-else-if="name === 'audit'"><rect
      height="18"
      rx="2"
      width="14"
      x="5"
      y="3"
    /><path d="M9 7h6m-6 5h6m-6 5h4" /></g>
    <g v-else-if="name === 'right'"><path d="M4 12h15m-6-6 6 6-6 6" /></g>
    <g v-else-if="name === 'search'"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></g>
    <g v-else-if="name === 'close'"><path d="m6 6 12 12M18 6 6 18" /></g>
    <g v-else-if="name === 'menu'"><path d="M4 6h16M4 12h16M4 18h16" /></g>
    <g v-else-if="name === 'pin'"><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" /><circle cx="12" cy="10" r="2.5" /></g>
    <g v-else-if="name === 'trip'"><path d="m3 20 6-12 4 7 2-4 6 9Zm11-14h4m-2-2v4" /></g>
    <g v-else-if="name === 'chat'"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H8l-4 2v-5a7.5 7.5 0 0 1 6-12h2.5a7.5 7.5 0 0 1 7.5 7.5Z" /><path d="M8 12h8" /></g>
    <g v-else-if="name === 'settings'"><path d="M5 5v14m7-14v14m7-14v14" /><circle cx="5" cy="9" r="2" /><circle cx="12" cy="15" r="2" /><circle cx="19" cy="10" r="2" /></g>
    <g v-else-if="name === 'check'"><path d="m5 12 4 4L19 6" /></g>
    <g v-else-if="name === 'retry'"><path d="M20 9a8 8 0 1 0 .4 5M20 4v5h-5" /></g>
  </svg>
</template>
