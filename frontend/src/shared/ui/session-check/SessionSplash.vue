<script setup lang="ts">
import animatedLogo from './assets/trulala.gif';
import stillLogo from './assets/trulala-still.png';

const { t } = useI18n();
</script>

<template>
  <div class="session-splash">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" :srcset="stillLogo">
      <img
        alt=""
        fetchpriority="high"
        height="362"
        :src="animatedLogo"
        width="362"
      >
    </picture>
    <span role="status">{{ t('workspace.sessionChecking') }}</span>
    <slot />
  </div>
</template>

<style scoped>
.session-splash {
  position: fixed;
  inset: 0;
  z-index: 10;
  display: none;
  align-content: center;
  justify-items: center;
  background: #fff;
  color: #095152;
  font: 500 .9375rem/1.5 Inter, sans-serif;
}
@media (scripting: enabled) {
  .session-splash { display: grid; }
}
.session-splash img {
  display: block;
  inline-size: clamp(10rem, 50vmin, 16rem);
  block-size: auto;
}
</style>
