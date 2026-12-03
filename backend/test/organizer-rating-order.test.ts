import {
  describe,
  expect,
  it,
} from 'vitest';
import { organizerRatingRanks } from '../src/profile/organizer-rating-order.js';

describe('organizer rating order', () => {
  it('uses the weight of the evidence and keeps exact ties for the directory to resolve', () => {
    const ratings = new Map([
      ['one', { total: 5, count: 1 }],
      ['many', { total: 94, count: 20 }],
      ['even', { total: 4, count: 1 }],
      ['also-even', { total: 40, count: 10 }],
    ]);

    expect([...organizerRatingRanks(ratings)]).toEqual([
      ['many', 1],
      ['one', 2],
      ['even', 3],
      ['also-even', 3],
    ]);
  });

  it('orders close scores before rounding for display', () => {
    expect([...organizerRatingRanks(new Map([
      ['lower', { total: 468, count: 100 }],
      ['higher', { total: 471, count: 100 }],
    ]))]).toEqual([['higher', 1], ['lower', 2]]);
  });
});
