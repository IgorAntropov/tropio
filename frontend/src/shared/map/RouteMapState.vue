<script setup lang="ts">
defineProps<{ error?: string; loading: boolean; view: 'label' | 'mosaic' | 'surface' }>();

const { t } = useI18n();
const ground = ['ground', 'paper', 'field', 'ground'];

function tileTone(row: number, column: number): string {
  const river = 3.6 + Math.sin(row * 0.77) * 0.8;
  if (Math.abs(column - river) < 0.75) {
    return 'water';
  }
  if ((row < 2 && column > 5) || (row > 4 && column < 2)) {
    return 'park';
  }
  return ground[(column * 3 + row * 5) % ground.length] as string;
}

const tiles = Array.from({ length: 80 }, (_, index) => {
  const row = Math.floor(index / 10);
  const column = index % 10;
  const delay = (Math.abs(row - 3) * 0.14 + Math.abs(column - 4) * 0.08 + (index % 3) * 0.04).toFixed(2);
  const tone = tileTone(row, column);
  const mobileTone = tileTone(Math.floor(index / 6), index % 6 + 1);

  return {
    '--tile-color': `var(--map-tile-${tone})`,
    '--tile-color-mobile': `var(--map-tile-${mobileTone})`,
    '--tile-delay': `-${delay}s`,
    '--tile-offset': column % 2 ? '4px' : '-4px',
  };
});
</script>

<template>
  <Transition :css="!loading && !error" name="route-map-mosaic">
    <div v-if="loading && view === 'mosaic'" aria-hidden="true" class="route-map__mosaic">
      <span
        v-for="(tile, index) in tiles"
        :key="index"
        class="route-map__tile"
        :style="tile"
      />
    </div>
  </Transition>
  <p v-if="error" class="route-map__message" role="alert">{{ error }}</p>
  <p v-else-if="loading" :class="view === 'label' ? 'route-map__message' : 'tk-sr-only'" role="status">{{ t('mapControls.loading') }}</p>
</template>

<style scoped>
.route-map__mosaic {
  --map-tile-ground: color-mix(in srgb, var(--tk-canvas) 24%, var(--tk-line));
  --map-tile-paper: color-mix(in srgb, var(--tk-canvas) 48%, var(--tk-line));
  --map-tile-field: color-mix(in srgb, var(--tk-raised) 55%, var(--tk-line));
  --map-tile-park: color-mix(in srgb, var(--tk-success) 9%, var(--tk-raised));
  --map-tile-water: color-mix(in srgb, var(--tk-accent) 15%, var(--tk-raised));
  position: absolute;
  z-index: 3;
  inset: 0;
  display: grid;
  grid-template: repeat(8, minmax(0, 1fr)) / repeat(10, minmax(0, 1fr));
  gap: 1px;
  overflow: hidden;
  background: var(--tk-canvas);
  pointer-events: none;
}
.route-map__tile {
  background: var(--tile-color);
}
@media (max-width: 699px) {
  .route-map__mosaic {
    grid-template: repeat(10, minmax(0, 1fr)) / repeat(6, minmax(0, 1fr));
  }
  .route-map__tile { background: var(--tile-color-mobile); }
  .route-map__tile:nth-child(n + 61) { display: none; }
}
@media (prefers-reduced-motion: no-preference) {
  .route-map__tile {
    animation: route-map-tile-settle 2.25s var(--tile-delay) cubic-bezier(.22, .68, .33, 1) both infinite;
  }
  .route-map-mosaic-leave-active { transition: opacity .22s ease; }
  .route-map-mosaic-leave-to { opacity: 0; }
}
@keyframes route-map-tile-settle {
  0%, 100% { opacity: .32; transform: translate(var(--tile-offset), 5px) scale(.945); }
  32%, 74% { opacity: .96; transform: translate(0) scale(1); }
}
.route-map__message {
  position: absolute;
  z-index: 3;
  top: 50%;
  left: 50%;
  width: max-content;
  max-width: calc(100% - 3rem);
  margin: 0;
  padding: .75rem 1rem;
  border: 1px solid #d5ddd6;
  border-radius: .75rem;
  color: #253b36;
  background: #f9fbf5;
  text-align: center;
  transform: translate(-50%, -50%);
  pointer-events: none;
}
</style>
