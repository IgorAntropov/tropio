import type { landingDays } from './landing-days';

export interface LandingPlace {
  stopIndex: 0 | 1;
  photo: string;
  author: string;
  source: string;
  licenseVersion: string;
  descriptionKey: string;
  altKey: string;
  portrait: boolean;
}

export const landingPlaces = {
  'university': {
    stopIndex: 0,
    photo: 'grove.webp',
    author: 'Bogdanov-62',
    source: 'https://commons.wikimedia.org/wiki/File:University_Grove_TSU.JPG',
    licenseVersion: '3.0',
    descriptionKey: 'landing.places.grove.description',
    altKey: 'landing.places.grove.alt',
    portrait: false,
  },
  'embankment': {
    stopIndex: 1,
    photo: 'chekhov.webp',
    author: 'Sandy Balfour',
    source: 'https://commons.wikimedia.org/wiki/File:Anton_Chekhov_statue,_Tomsk,_Russia.jpg',
    licenseVersion: '4.0',
    descriptionKey: 'landing.places.chekhov.description',
    altKey: 'landing.places.chekhov.alt',
    portrait: true,
  },
  'lake-walk': {
    stopIndex: 1,
    photo: 'lake.webp',
    author: 'АО «Сибкабель»',
    source: 'https://commons.wikimedia.org/wiki/File:Белое_озеро_Томск.jpg',
    licenseVersion: '4.0',
    descriptionKey: 'landing.places.lake.description',
    altKey: 'landing.places.lake.alt',
    portrait: false,
  },
} as const satisfies Record<typeof landingDays[number]['district'], LandingPlace>;
