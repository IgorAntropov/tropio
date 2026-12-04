import { BffProblem } from '../http/bff-problem.js';
import { fields } from './travel-input.js';

const selectionFields = ['interval_days', 'count', 'excluded_offsets'];

export interface SeriesSelection {
  interval_days: 7 | 14;
  count: number;
  excluded_offsets: number[];
}

function selection({ interval_days, count, excluded_offsets }: Record<string, unknown>): SeriesSelection {
  if ((interval_days !== 7 && interval_days !== 14)
    || typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 12
    || !Array.isArray(excluded_offsets)
    || excluded_offsets.some(offset => !Number.isInteger(offset) || offset < interval_days
      || offset > count * interval_days || offset % interval_days !== 0)
    || new Set(excluded_offsets).size !== excluded_offsets.length) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { interval_days, count, excluded_offsets: excluded_offsets.sort((first, second) => first - second) };
}

export function organizationSeriesSelection(input: unknown) {
  return selection(fields(input, selectionFields));
}

export function organizationSeriesConfirmation(input: unknown) {
  const { preview_token, ...rest } = fields(input, [...selectionFields, 'preview_token']);
  if (typeof preview_token !== 'string' || !/^[0-9a-f]{3}\.[0-9a-f]{64}$/.test(preview_token)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { selection: selection(rest), preview_token };
}
