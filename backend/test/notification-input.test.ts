import {
  expect,
  it,
} from 'vitest';
import { notificationPageInput } from '../src/notification/notification-input.js';

it('opts in to application records only for the true notification query flag', () => {
  expect(notificationPageInput({})).toMatchObject({ includeApplications: false });
  expect(notificationPageInput({ include_applications: 'false' })).toMatchObject({ includeApplications: false });
  expect(notificationPageInput({ include_applications: 'true' })).toMatchObject({ includeApplications: true });
  expect(() => notificationPageInput({ include_applications: '1' })).toThrow();
  expect(() => notificationPageInput({ include_applications: ['true', 'false'] })).toThrow();
});
