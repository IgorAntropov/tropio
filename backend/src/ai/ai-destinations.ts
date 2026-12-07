export const aiCities = ['Томск', 'Казань', 'Стамбул'] as const;
export type AiCity = typeof aiCities[number];
export const defaultAiProgramDays = 3;

export interface AiArea {
  name: string;
  bounds: readonly [west: number, south: number, east: number, north: number];
  center: { lon: number; lat: number };
}

export interface AiDestination {
  name: string;
  country: string;
  countryCode: string;
  center: AiArea['center'];
  areas: readonly AiArea[];
  sourceName?: string;
  language?: 'default' | 'en';
}

interface PilotDestination {
  dative: string;
  countryCode: string;
  areas: readonly AiArea[];
}

export const aiDestinations: Readonly<Record<AiCity, PilotDestination>> = {
  Томск: {
    dative: 'Томску',
    countryCode: 'RU',
    areas: [
      { name: 'Университетский квартал', bounds: [84.942, 56.461, 84.959, 56.478], center: { lon: 84.9505, lat: 56.4695 } },
      { name: 'Набережная Томи', bounds: [84.938, 56.478, 84.955, 56.496], center: { lon: 84.9465, lat: 56.487 } },
      { name: 'Белое озеро', bounds: [84.954, 56.485, 84.976, 56.503], center: { lon: 84.965, lat: 56.494 } },
    ],
  },
  Казань: {
    dative: 'Казани',
    countryCode: 'RU',
    areas: [
      { name: 'Казанский кремль', bounds: [49.092, 55.7935, 49.121, 55.808], center: { lon: 49.1068, lat: 55.7975 } },
      { name: 'Улица Баумана', bounds: [49.102, 55.782, 49.129, 55.7935], center: { lon: 49.1169, lat: 55.79 } },
      { name: 'Старо-Татарская слобода', bounds: [49.112, 55.769, 49.139, 55.782], center: { lon: 49.1245, lat: 55.7788 } },
    ],
  },
  Стамбул: {
    dative: 'Стамбулу',
    countryCode: 'TR',
    areas: [
      { name: 'Султанахмет', bounds: [28.962, 41, 28.990, 41.016], center: { lon: 28.9767, lat: 41.0081 } },
      { name: 'Галата', bounds: [28.96, 41.019, 28.987, 41.035], center: { lon: 28.9732, lat: 41.0266 } },
      { name: 'Кадыкёй', bounds: [29.013, 40.978, 29.040, 40.997], center: { lon: 29.027, lat: 40.9876 } },
    ],
  },
};

export function tripTitle(city: AiCity): string {
  return `Три пеших дня по ${aiDestinations[city].dative}`;
}
