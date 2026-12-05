import { LineChart } from 'echarts/charts';
import type { LineSeriesOption } from 'echarts/charts';
import { GridComponent } from 'echarts/components';
import type { GridComponentOption } from 'echarts/components';
import {
  init,
  use,
} from 'echarts/core';
import type { ComposeOption } from 'echarts/core';
import { SVGRenderer } from 'echarts/renderers';
import type { Track } from '@fsd/shared/api';

type Profile = NonNullable<Track['elevation_profile']>['profile'];

use([LineChart, GridComponent, SVGRenderer]);

const axisNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

export function drawElevationChart(element: HTMLElement, profile: Profile) {
  const style = getComputedStyle(element);
  const accent = style.getPropertyValue('--tk-accent').trim();
  const gridLine = style.getPropertyValue('--tk-line').trim();
  const label = style.getPropertyValue('--tk-muted').trim();
  const area = style.getPropertyValue('--tk-selected').trim();
  const inKilometers = (profile.at(-1)?.distance_m ?? 0) >= 1000;
  const labels = { color: label, fontSize: 11, hideOverlap: true };
  const options: ComposeOption<GridComponentOption | LineSeriesOption> = {
    animation: false,
    textStyle: { fontFamily: style.fontFamily },
    grid: {
      top: 12,
      right: 12,
      bottom: 8,
      left: 10,
      outerBoundsMode: 'same',
      outerBoundsContain: 'axisLabel',
    },
    xAxis: {
      type: 'value',
      min: 0,
      max: 'dataMax',
      splitNumber: 4,
      axisLabel: {
        ...labels,
        formatter: value => inKilometers ? `${axisNumber.format(Number(value) / 1000)} км` : `${axisNumber.format(Number(value))} м`,
      },
      axisLine: { lineStyle: { color: gridLine } },
      axisTick: { show: false },
      splitLine: { show: false },
    },
    yAxis: {
      type: 'value',
      scale: true,
      splitNumber: 3,
      minInterval: 1,
      axisLabel: { ...labels, formatter: value => `${axisNumber.format(Number(value))} м` },
      splitLine: { lineStyle: { color: gridLine } },
    },
    series: [{
      type: 'line',
      silent: true,
      data: profile.map(({ distance_m, elevation_m }) => [distance_m, elevation_m]),
      connectNulls: false,
      symbol: (_value, { dataIndex }) =>
        profile[dataIndex - 1]?.elevation_m == null && profile[dataIndex + 1]?.elevation_m == null ? 'circle' : 'none',
      symbolSize: 5,
      lineStyle: { color: accent, width: 2 },
      itemStyle: { color: accent },
      areaStyle: { color: area, opacity: 0.72, origin: 'start' },
    }],
  };
  const chart = init(element, undefined, { renderer: 'svg' });
  try {
    chart.setOption(options);
  }
  catch (error) {
    chart.dispose();
    throw error;
  }
  return chart;
}
