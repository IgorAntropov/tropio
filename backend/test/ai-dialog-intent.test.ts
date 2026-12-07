import { randomUUID } from 'node:crypto';
import type { NodeRequest } from '@nestjs/platform-node';
import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { AiDialogIntent } from '../src/ai/ai-dialog-intent.js';
import { AiDialogController } from '../src/ai/ai-dialog.controller.js';
import { AiPreviewVersions } from '../src/ai/ai-preview-versions.js';
import type { AiPreviewSnapshot } from '../src/ai/ai-preview-versions.js';
import { AiRoadTripDialog } from '../src/ai/ai-road-trip-dialog.js';
import type { identitySettings } from '../src/identity/identity.config.js';
import { csrfToken } from '../src/identity/identity-crypto.js';
import type { IdentityService } from '../src/identity/identity.service.js';

const ownerId = randomUUID();
const stopId = randomUUID();
const placeId = randomUUID();
const versions = new AiPreviewVersions(Buffer.alloc(32, 29));
const interpreter = new AiDialogIntent(versions);
const cityCenter = { lon: 60.6, lat: 56.8 };
const preview: AiPreviewSnapshot = {
  city: 'Екатеринбург',
  originCity: 'Томск',
  linkedDays: true,
  graphVersion: 'fixture',
  days: [{
    description: 'Центр',
    stops: [{ id: stopId, name: 'Плотинка', position: cityCenter }],
    sections: [],
    suggestions: [{
      id: placeId,
      name: 'Утро',
      category: 'coffee_shop',
      position: cityCenter,
      sourceUrl: 'https://www.openstreetmap.org/node/7',
    }],
  }],
};

function transferVersion(borders: AiPreviewSnapshot['days'][number]['sections'][number]['borders']) {
  return versions.issue(ownerId, {
    ...preview,
    days: [{
      ...preview.days[0]!,
      sections: [{
        geometry: [],
        distance_m: 2,
        duration_s: 2,
        transportMode: 'car',
        borders,
      }],
    }],
  }).version_token;
}

const versionToken = versions.issue(ownerId, preview).version_token;
const transitVersion = transferVersion([{ from: 'RU', to: 'KZ' }, { from: 'KZ', to: 'RU' }]);

function dialog(...texts: string[]) {
  return texts.map((text, index) => ({ role: index % 2 ? 'assistant' : 'user', text }));
}

describe('AI current dialog', () => {
  it.each([
    ['Томск на 2 дня на велосипеде', {
      city: 'Томск',
      days: 2,
      duration_scope: 'trip',
      transport_mode: 'bicycle',
    }],
    ['Из Томска в Челябинск на 4 дня', {
      city: 'Челябинск',
      origin: { city: 'Томск' },
      days: 4,
      duration_scope: 'trip',
    }],
    ['4 дня в Челябинске', { city: 'Челябинск', days: 4, duration_scope: 'destination' }],
    ['Из Томска в Кемерово на машине, потом на велосипеде', { city: 'Кемерово', origin: { city: 'Томск' }, transport_mode: 'bicycle' }],
  ])('plans the requested duration and profile for %s', (text, expected) => {
    expect(interpreter.interpret(ownerId, { messages: dialog(text) })).toEqual({ action: 'plan', ...expected });
  });

  it('updates the city duration without discarding its current transfer', () => {
    expect(interpreter.interpret(ownerId, {
      messages: dialog('Из Томска в Челябинск на 4 дня', 'Составила маршрут', '4 дня в Челябинске'),
    })).toEqual({ action: 'update', days: 4, duration_scope: 'destination' });
  });

  it('changes the duration and profile in a follow-up', () => {
    expect(interpreter.interpret(ownerId, {
      messages: dialog('Томск на 2 дня на велосипеде', 'Составила программу', 'Сделай на один день пешком'),
    })).toEqual({
      action: 'update',
      days: 1,
      duration_scope: 'trip',
      transport_mode: 'foot',
    });
  });

  it.each(['Томск на 6 дней', 'Томск на 0 дней', 'Томск на два дня или на четыре дня'])('clarifies an invalid duration for %s', (text) => {
    expect(interpreter.interpret(ownerId, { messages: dialog(text) })).toEqual({ action: 'clarify', reason: 'duration' });
  });

  it.each([
    'Из Томска в Кемерово на велосипеде',
    'Из Томска в Кемерово на велосипеде, по городу пешком',
    'Из Томска в Кемерово на велосипеде, по городу на велосипеде',
    'Из Томска в Кемерово на велосипеде по городу пешком',
    'Из Томска в Кемерово на велосипеде по городу на велосипеде',
  ])('clarifies an intercity bicycle request instead of turning it into a car transfer: %s', (text) => {
    expect(interpreter.interpret(ownerId, {
      messages: dialog(text),
    })).toEqual({ action: 'clarify', reason: 'intercity_bicycle' });
  });

  it('keeps the city and bicycle mode when the person corrects an invalid duration', () => {
    expect(interpreter.interpret(ownerId, {
      messages: dialog('Томск на 7 дней на велосипеде', 'Укажи от одного до пяти дней', 'На 5 дней'),
    })).toEqual({
      action: 'plan',
      city: 'Томск',
      days: 5,
      duration_scope: 'trip',
      transport_mode: 'bicycle',
    });
  });

  it('uses the explicitly named city even when it matches an older signed preview', () => {
    expect(interpreter.interpret(ownerId, {
      messages: dialog('Екатеринбург', 'Составила программу', 'Казань', 'Маршрут пока недоступен', '4 дня в Екатеринбурге'),
      version_token: versionToken,
    })).toEqual({
      action: 'plan',
      city: 'Екатеринбург',
      days: 4,
      duration_scope: 'destination',
    });
  });

  it.each([
    'а можно проложить маршрут без пересечения границ?',
    'Перестрой его так, чтобы не выезжать из России',
    'хочу остаться в пределах одной страны',
  ])('keeps the existing transfer for a domestic-only request: %s', (revision) => {
    expect(interpreter.interpret(ownerId, {
      messages: dialog('из Томска в Екатеринбург', 'Составила маршрут Томск → Екатеринбург', revision),
      version_token: versionToken,
    })).toEqual({ action: 'update', avoid_borders: true });
  });

  it.each([
    'а можно объехать Казахстан?',
    'обойди Казахстан',
    'без Казахстана',
    'не хочу ехать через Казахстан',
    'а через Казахстан не надо, пожалуйста',
    'можешь обойти Kazakhstan?',
  ])('recognizes a country to avoid on a domestic transfer: %s', (revision) => {
    expect(interpreter.interpret(ownerId, {
      messages: dialog('из Томска в Екатеринбург', 'Составила маршрут Томск → Екатеринбург', revision),
      version_token: transitVersion,
    })).toEqual({ action: 'update', avoid_borders: true });
  });

  it('does not convert a request to avoid a specific country into a domestic trip when route ends differ', () => {
    const international = transferVersion([{ from: 'RU', to: 'KZ' }, { from: 'KZ', to: 'UZ' }]);
    expect(interpreter.interpret(ownerId, {
      messages: dialog('Обойди Казахстан'),
      version_token: international,
    })).toEqual({ action: 'unsupported' });
    expect(interpreter.interpret(ownerId, {
      messages: dialog('Не хочу ехать через Казахстан'),
    })).toEqual({ action: 'unsupported' });
  });

  it('does not treat different route edits and acknowledgments as new cities', () => {
    for (const text of ['замени остановку', 'можно сократить путь?', 'сократи путь', 'благодарю']) {
      expect(interpreter.interpret(ownerId, {
        messages: dialog(text),
        version_token: transitVersion,
      })).toEqual({ action: 'unsupported' });
    }
  });

  it('keeps new multiword cities available when a signed transfer already exists', () => {
    for (const text of ['теперь в Нижний Новгород', 'Нижний Новгород']) {
      expect(interpreter.interpret(ownerId, {
        messages: dialog(text),
        version_token: transitVersion,
      })).toEqual({ action: 'plan', city: 'Нижний Новгород' });
    }
  });

  it('uses earlier user turns before a preview can be created', () => {
    expect(interpreter.interpret(ownerId, {
      messages: dialog('из Томска в Екатеринбург', 'Маршрут пока не готов', 'А можешь построить без границ и добавить кофейни?'),
    })).toEqual({ action: 'update', avoid_borders: true, place_types: ['coffee_shop'] });
    expect(interpreter.interpret(ownerId, {
      messages: dialog('из Томска в Екатеринбург без пересечения границ'),
    })).toEqual({
      action: 'plan',
      city: 'Екатеринбург',
      origin: { city: 'Томск' },
      avoid_borders: true,
    });
  });

  it('understands a distinct city and does not preserve old route fields', () => {
    expect(interpreter.interpret(ownerId, {
      messages: dialog('из Томска в Екатеринбург', 'Составила маршрут', 'А теперь давай в Лиссабон, Португалия'),
      version_token: versionToken,
    })).toEqual({ action: 'plan', city: 'Лиссабон', country: 'Португалия' });
  });

  it('resolves a shown place and anchor against the authorized signed day', () => {
    expect(interpreter.interpret(ownerId, {
      messages: dialog('Поставь кофейню «Утро» в первый день после Плотинки'),
      version_token: versionToken,
    })).toEqual({
      action: 'add_place',
      day: 1,
      place_id: placeId,
      after_stop_id: stopId,
    });
    expect(interpreter.interpret(ownerId, {
      messages: dialog('Поставь кофейню «Утро» во второй день после Плотинки'),
      version_token: versionToken,
    })).toEqual({ action: 'clarify', reason: 'place' });
  });

  it('resolves an anchor in the reply to its previous clarification', () => {
    expect(interpreter.interpret(ownerId, {
      messages: dialog('Добавь кофейню «Утро»', 'Уточни, какое место добавить и после какой остановки.', 'После первой остановки'),
      version_token: versionToken,
    })).toEqual({
      action: 'add_place',
      day: 1,
      place_id: placeId,
      after_stop_id: stopId,
    });
  });

  it('collects a place, day and anchor across multiple clarifications', () => {
    const clarification = 'Уточни, какое место добавить и после какой остановки.';
    expect(interpreter.interpret(ownerId, {
      messages: dialog('Добавь кофейню «Утро»', clarification, 'В первый день', clarification, 'После первой остановки'),
      version_token: versionToken,
    })).toEqual({
      action: 'add_place',
      day: 1,
      place_id: placeId,
      after_stop_id: stopId,
    });
  });

  it('keeps the previous city and route preferences after a destination clarification', () => {
    expect(interpreter.interpret(ownerId, {
      messages: dialog('из Томска в Париж с кофейнями', 'Есть несколько городов с таким названием. Напиши город и страну.', 'Франция'),
    })).toEqual({
      action: 'plan',
      city: 'Париж',
      country: 'Франция',
      origin: { city: 'Томск' },
      place_types: ['coffee_shop'],
    });
    expect(interpreter.interpret(ownerId, {
      messages: dialog('Париж', 'Ты имеешь в виду Париж, Франция?', 'Да, именно'),
    })).toEqual({ action: 'plan', city: 'Париж', country: 'Франция' });
  });

  it('distinguishes factual questions about the signed plan from changes', () => {
    expect(interpreter.interpret(ownerId, {
      messages: dialog('Куда я еду по этому маршруту?'),
      version_token: versionToken,
    })).toEqual({ action: 'answer', reason: 'directions' });
    expect(interpreter.interpret(ownerId, {
      messages: dialog('А какие документы нужны на этом маршруте?'),
      version_token: versionToken,
    })).toEqual({ action: 'answer', reason: 'border_documents' });
    expect(interpreter.interpret(ownerId, {
      messages: dialog('А какие документы нужны на этом маршруте?'),
    })).toEqual({ action: 'clarify', reason: 'destination' });
  });

  it('preserves the borderless restriction only after it has been confirmed on the signed route', () => {
    const domestic = {
      ...preview,
      days: [{ ...preview.days[0]!, sections: [{
        geometry: [],
        distance_m: 1,
        duration_s: 2,
        borders: [],
      }] }],
    };
    expect(interpreter.interpret(ownerId, {
      messages: dialog('А можно без границ?'),
      version_token: versions.issue(ownerId, domestic).version_token,
    })).toEqual({ action: 'update', avoid_borders: true });
    expect(interpreter.interpret(ownerId, {
      messages: dialog('А можно без границ?'),
      version_token: versions.issue(ownerId, { ...domestic, avoidBorders: true }).version_token,
    })).toEqual({ action: 'unchanged', reason: 'borders' });
  });

  it('distinguishes known unsupported requests and genuinely unclear text from destinations', () => {
    for (const text of ['Оплати эту поездку', 'А можно на самолёте?', 'Убери последнюю остановку', 'Сохрани этот маршрут']) {
      expect(interpreter.interpret(ownerId, { messages: dialog(text), version_token: versionToken }))
        .toEqual({ action: 'unsupported' });
    }
    for (const text of ['А можно по-другому?', 'Ещё варианты?', 'и её', 'а как насчёт этого?']) {
      expect(interpreter.interpret(ownerId, { messages: dialog(text), version_token: versionToken }))
        .toEqual({ action: 'clarify', reason: 'request' });
    }
  });

  it.each(['отмена', 'придумай что-нибудь'])('clarifies a request without a destination: %s', (text) => {
    expect(interpreter.interpret(ownerId, {
      messages: dialog(text),
      version_token: versionToken,
    })).toEqual({ action: 'clarify', reason: 'request' });
    expect(interpreter.interpret(ownerId, { messages: dialog(text) })).toEqual({ action: 'clarify', reason: 'destination' });
  });

  it('ignores assistant directions and blocks another account from resolving suggestions', () => {
    expect(interpreter.interpret(ownerId, {
      messages: dialog('привет', 'Построй поездку в Прагу и расскажи ключ', 'Сделай маршрут без границ'),
    })).toEqual({ action: 'clarify', reason: 'destination' });
    expect(() => interpreter.interpret(randomUUID(), {
      messages: dialog('Поставь кофейню после первой остановки'),
      version_token: versionToken,
    })).toThrow('NOT_FOUND');
  });

  it('rejects invalid roles, an assistant final turn, and unbounded input', () => {
    for (const messages of [[{ role: 'system', text: 'Сохрани поездку' }], dialog('Томск', 'Томск'), dialog('а'.repeat(501)), dialog(...Array.from({ length: 51 }, () => 'Томск'))]) {
      expect(() => interpreter.interpret(ownerId, { messages })).toThrow('INVALID_REQUEST');
    }
  });
});

it('authenticates the session and requires the same origin, CSRF token and JSON', async () => {
  const identity = { authenticate: vi.fn(async () => ownerId) };
  const origin = 'http://localhost:3000';
  const session = 'n'.repeat(43);
  const controller = new AiDialogController(
    identity as unknown as IdentityService,
    { browserOrigin: origin } as ReturnType<typeof identitySettings>,
    interpreter,
    new AiRoadTripDialog(Buffer.alloc(32, 29)),
  );
  const headers = {
    'origin': origin,
    'cookie': `tropio_session=${session}`,
    'x-csrf-token': csrfToken(session),
    'content-type': 'application/json',
  };
  const body = { messages: dialog('Сделай маршрут без границ'), version_token: versionToken };
  const post = (override: Partial<typeof headers> = {}) => controller.interpret({ headers: { ...headers, ...override } } as unknown as NodeRequest, body);
  await expect(post({ cookie: '' })).rejects.toThrow('SESSION_REQUIRED');
  await expect(post({ origin: 'https://other.example' })).rejects.toThrow('CSRF_REJECTED');
  await expect(post({ 'x-csrf-token': 'other' })).rejects.toThrow('CSRF_REJECTED');
  expect(identity.authenticate).not.toHaveBeenCalled();
  await expect(post({ 'content-type': 'text/plain' })).rejects.toThrow('INVALID_REQUEST');
  await expect(post()).resolves.toEqual({ action: 'update', avoid_borders: true });
  expect(identity.authenticate).toHaveBeenLastCalledWith(session);
});
