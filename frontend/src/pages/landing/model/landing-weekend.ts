export const weekendPlaceSources = {
  outbound: null,
  back: null,
  home: null,
  breakfast: 'https://tomorrowkate.ru/',
  volna: 'https://volna-rk.ru/contacts',
  hotel: 'https://tomriverplaza.ru/contacts/',
  port: 'https://port42.ru/',
  hotelBreakfast: 'https://tomriverplaza.ru/restaraunt/',
  druzhba: 'https://vkusno42.ru/sxema-proezda',
  embankment: 'https://visit-kuzbass.ru/avtomarshruty/druzhim-gorodami-kemerovo',
  park: 'https://chudes.ru/',
  forest: 'https://turist-kemerovo.ru/docs/d_programmy2/turisty-provodniki23.pdf#page=70',
  lookout: 'https://redhill-kemerovo.ru/vyistavki/vyistavki/territoriya-muzeya%E2%80%93zapovednika/',
  natureMuseum: 'https://kuzbasskray.ru/posetitelyam/adresa-i-chasy-raboty.php',
  fineArt: 'https://kuzbassizo.ru/about/',
  redhill: 'https://redhill-kemerovo.ru/spravochnaya-informacziya/',
  machinery: 'https://redhill-kemerovo.ru/vyistavki/vyistavki/territoriya-muzeya%E2%80%93zapovednika/',
  history: 'https://kuzbasskray.ru/departments/history.php',
  square: 'https://visit-kuzbass.ru/avtomarshruty/druzhim-gorodami-kemerovo',
  sundayDinner: 'https://port.coffee/',
} as const;

type Place = keyof typeof weekendPlaceSources;

export const weekendInterests = ['nature', 'museums'] as const;
export const weekendDays = ['saturday', 'sunday'] as const;
export type WeekendInterest = typeof weekendInterests[number];
export type WeekendDay = typeof weekendDays[number];

function stop(time: string, kind: string, place: Place, action = kind) {
  const entry = { action, place };
  return {
    time,
    kind,
    nature: entry,
    museums: entry,
  };
}

function visit(time: string, nature: Place, museums: Place) {
  return {
    time,
    kind: 'activity',
    nature: { action: nature, place: nature },
    museums: { action: museums, place: museums },
  };
}

export const weekendSchedule = {
  saturday: [
    stop('06:00', 'departure', 'outbound'),
    stop('10:00', 'breakfast', 'breakfast'),
    visit('11:00', 'embankment', 'natureMuseum'),
    stop('13:00', 'lunch', 'volna'),
    visit('14:30', 'park', 'fineArt'),
    stop('17:00', 'checkin', 'hotel'),
    stop('19:00', 'dinner', 'port'),
    stop('22:00', 'night', 'hotel'),
  ],
  sunday: [
    stop('08:30', 'breakfast', 'hotelBreakfast', 'hotelBreakfast'),
    stop('09:30', 'checkout', 'hotel'),
    visit('10:00', 'forest', 'redhill'),
    visit('11:45', 'lookout', 'machinery'),
    stop('13:15', 'lunch', 'druzhba'),
    visit('14:45', 'square', 'history'),
    stop('16:30', 'dinner', 'sundayDinner', 'earlyDinner'),
    stop('17:30', 'return', 'back'),
    stop('21:30', 'arrival', 'home'),
  ],
};

export const weekendFirstVisit = weekendSchedule.saturday.find(event => event.time === '11:00')!;
