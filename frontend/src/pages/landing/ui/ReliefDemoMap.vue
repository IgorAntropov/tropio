<script setup lang="ts">
import { UiButton } from '@fsd/shared/ui/kit';

const props = defineProps<{
  stops: readonly { id: string; name: string }[];
  activeId?: string;
  day: 'saturday' | 'sunday';
  interest: 'nature' | 'museums';
}>();

const emit = defineEmits<{ select: [id: string, event: MouseEvent] }>();

const profiles = {
  saturday: {
    nature: [61, 43, 52, 29],
    museums: [58, 35, 54, 33],
  },
  sunday: {
    nature: [58, 34, 48, 30],
    museums: [62, 47, 34, 44],
  },
} as const;

const markers = computed(() => props.stops.map((stop, index) => {
  const x = 14 + (index * 72) / Math.max(1, props.stops.length - 1);
  const y = profiles[props.day][props.interest][index] ?? 50;
  return { ...stop, x, y };
}));

const route = computed(() => markers.value.reduce((path, marker, index) => {
  const x = marker.x * 10;
  const y = marker.y * 5;
  if (index === 0) {
    return `M ${x} ${y}`;
  }
  const previous = markers.value[index - 1]!;
  const previousX = previous.x * 10;
  const previousY = previous.y * 5;
  const bend = (x - previousX) * 0.48;
  return `${path} C ${previousX + bend} ${previousY}, ${x - bend} ${y}, ${x} ${y}`;
}, ''));

const activeStop = computed(() => props.stops.find(stop => stop.id === props.activeId));
</script>

<template>
  <div aria-label="Схема маршрута. Выбери остановку" class="relief-map" role="group">
    <svg
      aria-hidden="true"
      class="relief-map__drawing"
      preserveAspectRatio="none"
      viewBox="0 0 1000 500"
    >
      <defs>
        <linearGradient
          id="relief-map-ground"
          x1="0"
          x2="1"
          y1="0"
          y2="1"
        >
          <stop offset="0" stop-color="var(--map-ground-top)" />
          <stop offset="1" stop-color="var(--map-ground)" />
        </linearGradient>
      </defs>
      <rect fill="url(#relief-map-ground)" height="500" width="1000" />
      <g class="relief-map__contours">
        <path d="M-100 117 C-35 55 38 40 122 67 S270 125 336 84 S422 15 501 25 S633 116 724 88 S875 5 1038 47" />
        <path d="M-110 133 C-40 69 36 52 118 80 S268 139 342 99 S424 29 498 38 S630 129 728 102 S881 20 1039 61" />
        <path d="M-110 150 C-36 83 36 66 114 94 S265 153 348 114 S426 44 495 51 S627 142 732 116 S888 34 1041 76" />
        <path d="M-108 168 C-33 98 37 81 110 108 S263 167 354 129 S428 59 492 65 S624 156 736 131 S894 49 1043 90" />
        <path d="M-105 187 C-28 114 39 96 107 123 S260 181 360 144 S431 74 489 79 S621 169 739 145 S900 64 1045 105" />
        <path d="M-101 207 C-24 131 42 112 104 138 S258 196 365 160 S433 90 486 93 S618 183 743 160 S906 80 1048 121" />
        <path d="M-96 229 C-18 150 45 129 101 154 S255 211 370 176 S435 106 483 108 S615 197 747 175 S912 97 1052 137" />
        <path d="M-91 253 C-11 170 49 147 99 171 S253 227 375 193 S438 123 480 123 S612 212 751 191 S918 115 1057 154" />
        <path d="M-88 279 C-5 191 53 166 98 190 S250 244 380 211 S441 141 477 139 S609 227 755 208 S924 134 1062 172" />
        <path d="M-83 306 C1 214 58 186 97 209 S248 262 384 230 S444 160 475 156 S607 243 759 226 S930 155 1068 191" />
        <path d="M-78 334 C8 239 64 207 98 230 S245 281 387 250 S447 180 473 174 S604 260 762 245 S937 177 1074 212" />
        <path d="M-73 363 C15 265 71 230 100 252 S243 302 389 272 S450 201 472 193 S602 278 765 266 S944 201 1080 234" />
        <path d="M-67 394 C23 293 78 254 104 276 S241 325 391 295 S454 224 473 214 S600 297 769 288 S952 226 1088 257" />
        <path d="M-59 427 C32 323 86 281 109 302 S239 350 392 320 S457 249 475 237 S600 318 773 312 S960 253 1096 282" />
        <path d="M-50 463 C42 356 95 310 116 330 S238 377 393 347 S460 276 478 262 S601 341 777 338 S969 282 1105 309" />
        <path d="M-40 500 C53 391 105 341 124 360 S237 407 393 376 S463 306 483 290 S603 366 782 366 S979 313 1115 338" />
        <path d="M-30 540 C65 428 116 374 134 392 S239 438 395 408 S467 338 489 321 S607 394 788 396 S990 347 1125 369" />
      </g>
      <path
        class="relief-map__river relief-map__river--bank"
        d="M-25 471 C117 443 148 368 255 355 S419 415 539 375 S704 270 799 284 S940 335 1023 272"
      />
      <path
        class="relief-map__river"
        d="M-25 471 C117 443 148 368 255 355 S419 415 539 375 S704 270 799 284 S940 335 1023 272"
      />
      <path class="relief-map__route-shadow" :d="route" />
      <path class="relief-map__route" :d="route" />
    </svg>

    <div class="relief-map__heading">
      <span>Схема маршрута</span>
    </div>

    <UiButton
      v-for="(stop, index) in markers"
      :key="stop.id"
      :aria-label="stop.name"
      :aria-pressed="stop.id === activeId"
      class="relief-map__marker"
      :class="{ 'relief-map__marker--active': stop.id === activeId }"
      :style="{ left: `${stop.x}%`, top: `${stop.y}%` }"
      variant="ghost"
      @click="emit('select', stop.id, $event)"
    >
      <span aria-hidden="true">{{ index + 1 }}</span>
    </UiButton>

    <div class="relief-map__footer">
      <div v-if="activeStop" aria-live="polite" class="relief-map__selected">
        <span>Остановка</span>
        <strong>{{ activeStop.name }}</strong>
      </div>
      <div v-else class="relief-map__selected">
        <strong>Выбери остановку</strong>
      </div>
      <span class="relief-map__caption">Условная схема</span>
    </div>
  </div>
</template>

<style scoped>
.relief-map {
  --map-ground: color-mix(in srgb, var(--tk-canvas) 90%, var(--tk-brand-mint));
  --map-ground-top: color-mix(in srgb, var(--tk-surface) 84%, var(--tk-brand-mint));
  --map-marker-shadow: color-mix(in srgb, var(--tk-canvas) 65%, transparent);
  --map-active-ring: color-mix(in srgb, var(--tk-brand-orange) 32%, transparent);
  position: relative;
  isolation: isolate;
  width: 100%;
  height: 100%;
  min-height: 255px;
  overflow: hidden;
  color: var(--tk-ink);
  background: var(--map-ground);
  border-radius: 18px;
}

.relief-map__drawing {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}

.relief-map__contours {
  fill: none;
  stroke: var(--tk-muted);
  stroke-width: 1;
  opacity: .16;
  vector-effect: non-scaling-stroke;
}

.relief-map__river {
  fill: none;
  stroke: var(--tk-brand-mint);
  stroke-width: 7;
  opacity: .55;
  stroke-linecap: round;
}

.relief-map__river--bank {
  stroke: var(--tk-brand-mint);
  stroke-width: 17;
  opacity: .12;
}

.relief-map__route-shadow,
.relief-map__route {
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
  vector-effect: non-scaling-stroke;
}

.relief-map__route-shadow {
  stroke: var(--tk-canvas);
  stroke-width: 9;
  opacity: .8;
}

.relief-map__route {
  stroke: var(--tk-brand-orange);
  stroke-width: 3;
}

.relief-map__heading {
  position: absolute;
  z-index: 1;
  top: 20px;
  left: 22px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 15px;
  font-weight: 650;
}

.relief-map__heading span + span {
  color: var(--tk-muted);
  font-size: 12px;
  font-weight: 450;
}

.relief-map :deep(.relief-map__marker.tk-ui-button) {
  position: absolute;
  z-index: 2;
  width: 44px;
  min-width: 44px;
  height: 44px;
  min-height: 44px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  color: var(--tk-canvas);
  background: var(--tk-ink);
  box-shadow: 0 3px 12px var(--map-marker-shadow);
  transform: translate(-50%, -50%);
  -webkit-tap-highlight-color: transparent;
}

.relief-map :deep(.relief-map__marker.tk-ui-button:hover:not(:disabled)) {
  color: var(--tk-canvas);
  background: var(--tk-ink);
}

.relief-map :deep(.relief-map__marker--active.tk-ui-button),
.relief-map :deep(.relief-map__marker--active.tk-ui-button:hover:not(:disabled)) {
  color: var(--tk-canvas);
  background: var(--tk-brand-orange);
  box-shadow: 0 0 0 5px var(--map-active-ring), 0 3px 12px var(--map-marker-shadow);
}

.relief-map :deep(.relief-map__marker:focus-visible) {
  outline: 3px solid var(--tk-focus);
  outline-offset: 4px;
}

.relief-map__marker span {
  font-size: 14px;
  font-weight: 750;
}

.relief-map__footer {
  position: absolute;
  right: 20px;
  bottom: 17px;
  left: 22px;
  display: flex;
  align-items: end;
  justify-content: space-between;
  gap: 12px;
  pointer-events: none;
}

.relief-map__selected {
  display: flex;
  min-width: 0;
  max-width: 75%;
  flex-direction: column;
  gap: 4px;
}

.relief-map__selected span,
.relief-map__caption {
  color: var(--tk-muted);
  font-size: 11px;
  line-height: 1.3;
}

.relief-map__selected strong {
  overflow: hidden;
  font-size: 14px;
  font-weight: 650;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.relief-map__caption {
  flex: none;
  text-align: right;
}

@media (max-width: 600px) {
  .relief-map__heading {
    top: 16px;
    left: 17px;
    font-size: 13px;
  }

  .relief-map__footer {
    right: 15px;
    bottom: 14px;
    left: 17px;
  }

  .relief-map__selected strong {
    font-size: 13px;
  }
}
</style>
