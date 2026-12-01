import {
  expect,
  it,
} from 'vitest';
import {
  notificationPageInput,
  notificationReadInput,
} from '../src/notification/notification-input.js';

const parseReadAll = (query: unknown) => notificationReadInput(query, false);

it('opts in to application records only for the true notification query flag', () => {
  expect(notificationPageInput({})).toMatchObject({ includeApplications: false });
  expect(notificationPageInput({ include_applications: 'false' })).toMatchObject({ includeApplications: false });
  expect(notificationPageInput({ include_applications: 'true' })).toMatchObject({ includeApplications: true });
  expect(() => notificationPageInput({ include_applications: '1' })).toThrow();
  expect(() => notificationPageInput({ include_applications: ['true', 'false'] })).toThrow();
});

it.each([notificationPageInput, parseReadAll])('opts in to confirmations independently from applications', (parse) => {
  expect(parse({})).toMatchObject({ includeApplications: false, includeConfirmations: false });
  expect(parse({ include_applications: 'true', include_confirmations: 'false' }))
    .toMatchObject({ includeApplications: true, includeConfirmations: false });
  expect(parse({ include_confirmations: 'true' }))
    .toMatchObject({ includeApplications: false, includeConfirmations: true });
  expect(parse({ include_applications: 'true', include_confirmations: 'true' }))
    .toMatchObject({ includeApplications: true, includeConfirmations: true });
  expect(() => parse({ include_confirmations: '1' })).toThrow();
  expect(() => parse({ include_confirmations: ['true', 'false'] })).toThrow();
});

it.each([notificationPageInput, parseReadAll])('opts in to declines independently from previous notification kinds', (parse) => {
  expect(parse({})).toMatchObject({ includeDeclines: false });
  expect(parse({ include_applications: 'true', include_confirmations: 'true', include_declines: 'false' }))
    .toMatchObject({ includeApplications: true, includeConfirmations: true, includeDeclines: false });
  expect(parse({ include_declines: 'true' }))
    .toMatchObject({ includeApplications: false, includeConfirmations: false, includeDeclines: true });
  expect(() => parse({ include_declines: '1' })).toThrow();
  expect(() => parse({ include_declines: ['true', 'false'] })).toThrow();
});

it.each([notificationPageInput, parseReadAll])('opts in to removals independently from previous notification kinds', (parse) => {
  expect(parse({})).toMatchObject({ includeRemovals: false });
  expect(parse({
    include_applications: 'true',
    include_confirmations: 'true',
    include_declines: 'true',
    include_removals: 'false',
  }))
    .toMatchObject({
      includeApplications: true,
      includeConfirmations: true,
      includeDeclines: true,
      includeRemovals: false,
    });
  expect(parse({ include_removals: 'true' }))
    .toMatchObject({
      includeApplications: false,
      includeConfirmations: false,
      includeDeclines: false,
      includeRemovals: true,
    });
  expect(() => parse({ include_removals: '1' })).toThrow();
  expect(() => parse({ include_removals: ['true', 'false'] })).toThrow();
});
