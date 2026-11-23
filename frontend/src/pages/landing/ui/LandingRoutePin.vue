<script setup lang="ts">
import { MaterialSymbol } from '@fsd/shared/ui/material-symbol';
</script>

<template>
  <div aria-hidden="true" class="story-pin">
    <span class="pin-disc"><MaterialSymbol class="walker" name="directions_walk" /></span>
    <span class="pin-tip" />
  </div>
</template>

<style scoped>
.story-pin {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 2;
  width: 0;
  height: 0;
  pointer-events: none;
  will-change: transform;
}

.pin-disc {
  position: absolute;
  bottom: 6px;
  left: -16px;
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  border-radius: 55% 55% 55% 12%;
  transform: rotate(-45deg);
  background: #ffe3b2;
  border: 1.6px solid #fff4d7;
  color: #16443e;
  box-shadow: 0 2px 8px #21352b50;
}

.walker {
  font-size: 20px;
  transform: rotate(45deg);
}

.pin-tip {
  position: absolute;
  top: -2.5px;
  left: -2.5px;
  width: 5px;
  height: 5px;
  background: #d77c32;
  border-radius: 50%;
  outline: 1.5px solid #fff4d7;
}

@media (max-width: 590px) {
  .pin-disc {
    width: 23px;
    height: 23px;
    left: -11.5px;
    bottom: 4px;
  }

  .walker {
    font-size: 15.5px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .story-pin {
    display: none;
  }
}
</style>
