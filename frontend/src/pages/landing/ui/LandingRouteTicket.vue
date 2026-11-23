<script setup lang="ts">
import { landingDays } from '../model/landing-days';

const { t } = useI18n();
const day = landingDays[0];
const stops = [day.lines[0]![0]!, ...day.lines.map(line => line.at(-1)!)];
const coordinates = day.lines.flat();
const longitudeScale = Math.cos(coordinates[0]![1] * Math.PI / 180);
const longitudes = coordinates.map(point => point[0] * longitudeScale);
const latitudes = coordinates.map(point => -point[1]);
const west = Math.min(...longitudes);
const east = Math.max(...longitudes);
const north = Math.min(...latitudes);
const south = Math.max(...latitudes);
const scale = Math.min(70 / (east - west), 86 / (south - north));

function project(point: readonly number[]) {
  return {
    x: 47 + (point[0]! * longitudeScale - (west + east) / 2) * scale,
    y: 56 + (-point[1]! - (north + south) / 2) * scale,
  };
}

const markers = stops.map(project);
const path = coordinates.map((point, index) => {
  const { x, y } = project(point);
  return `${index ? 'L' : 'M'} ${x.toFixed(2)} ${y.toFixed(2)}`;
}).join(' ');
</script>

<template>
  <figure aria-labelledby="example-title" class="route-ticket">
    <figcaption class="ticket-header">
      <span id="example-title">{{ t(day.titleKey) }}</span>
      <span class="ticket-distance">{{ t('landing.days.metres', { value: day.distanceMetres }) }}</span>
    </figcaption>
    <div class="ticket-body">
      <svg aria-hidden="true" class="ticket-map" viewBox="0 0 94 112">
        <rect
          fill="#304845"
          height="111"
          rx="10"
          stroke="#60736c"
          width="93"
          x=".5"
          y=".5"
        />
        <path class="mini-guide" :d="path" />
        <path class="mini-line" :d="path" pathLength="1" />
        <circle
          v-for="(marker, index) in markers"
          :key="day.stopKeys[index]"
          :cx="marker.x"
          :cy="marker.y"
          :fill="index === markers.length - 1 ? '#f8c286' : '#cef0da'"
          r="3.4"
          stroke="#253e35"
          stroke-width="1.3"
        />
      </svg>
      <ol class="ticket-stops">
        <li v-for="key in day.stopKeys" :key="key">{{ t(key) }}</li>
      </ol>
    </div>
  </figure>
</template>

<style scoped>
.route-ticket,.ticket-stops {
  margin: 0;
}

.route-ticket {
  position: relative;
  justify-self: start;
  width: min(365px, 100%);
  color: #f8f7ec;
  border: 1px solid #d6e0c342;
  border-radius: 17px;
  background: #16332ff2;
  padding: 20px;
  box-shadow: 0 10px 45px #12252426;
}

.ticket-header {
  display: flex;
  justify-content: space-between;
  align-items: start;
  gap: 8px;
  padding-bottom: 14px;
  border-bottom: 1px solid #d9e5d337;
  font-size: 14px;
  line-height: 1.25;
  font-weight: 590;
}

.ticket-distance {
  white-space: nowrap;
  color: #ffe4b5;
  font-variant-numeric: tabular-nums;
}

.ticket-body {
  display: grid;
  grid-template-columns: 75px 1fr;
  align-items: center;
  gap: 15px;
  padding-top: 14px;
}

.ticket-map {
  display: block;
  width: 100%;
}

.mini-guide, .mini-line {
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.mini-guide {
  stroke: #6b8c7c;
  stroke-width: 2.5;
}

.mini-line {
  stroke: #b1e8cf;
  stroke-width: 2.7;
  stroke-dasharray: 1;
  stroke-dashoffset: var(--mini-remain, 0);
}

.ticket-stops {
  list-style: none;
  padding: 0;
  display: grid;
  gap: 9px;
  font-size: 13px;
  line-height: 1.2;
  color: #f1f2e4;
}

.ticket-stops li {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.ticket-stops li::before {
  content: "";
  flex: 0 0 auto;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #a7d4bc;
  transform: translateY(-2px);
}

@media (max-width: 850px) {
  .route-ticket {
    width: min(315px, 59vw);
  }
}

@media (max-width: 590px) {
  .route-ticket {
    width: min(275px, 70%);
    margin-left: 0;
    padding: 14px;
    border-radius: 12px;
  }

  .ticket-header {
    font-size: 12px;
    padding-bottom: 10px;
  }

  .ticket-body {
    grid-template-columns: 48px 1fr;
    gap: 10px;
    padding-top: 10px;
  }

  .ticket-stops {
    font-size: 11.5px;
    gap: 5px;
  }
}
</style>
