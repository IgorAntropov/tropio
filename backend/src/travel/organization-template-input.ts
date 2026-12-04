import { BffProblem } from '../http/bff-problem.js';
import {
  date,
  fields,
  requiredText,
  travelUuid,
} from './travel-input.js';

export type OrganizationTemplateInput = {
  title: string;
  description: string | null;
  days: { position: number; description: string | null }[];
};

export type OrganizationDepartureInput = {
  template_revision_id: string;
  start_date: string;
  end_date: string;
  capacity: number;
  price_minor: number;
  currency: 'RUB' | 'EUR' | 'USD';
  sales_start_date: string | null;
  sales_end_date: string | null;
};

function description(value: unknown): string | null {
  return value == null ? null : requiredText(value, 4000);
}

function templateFields({ title, description: summary, days }: Record<string, unknown>): OrganizationTemplateInput {
  if (!Array.isArray(days) || days.length < 1 || days.length > 31) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    title: requiredText(title, 120),
    description: description(summary),
    days: days.map((entry, index) => ({
      position: index + 1,
      description: description(fields(entry, ['description']).description),
    })),
  };
}

export function createOrganizationTemplateInput(value: unknown): OrganizationTemplateInput {
  return templateFields(fields(value, ['title', 'description', 'days']));
}

export function updateOrganizationTemplateInput(value: unknown) {
  const { template_revision_id, ...input } = fields(value, ['template_revision_id', 'title', 'description', 'days']);
  return { template_revision_id: travelUuid(template_revision_id), template: templateFields(input) };
}

export function createOrganizationDepartureInput(value: unknown): OrganizationDepartureInput {
  const input = fields(value, [
    'template_revision_id', 'start_date', 'end_date', 'capacity', 'price_minor', 'currency', 'sales_start_date', 'sales_end_date',
  ]);
  const { capacity, price_minor, currency } = input;
  if (typeof capacity !== 'number' || !Number.isInteger(capacity) || capacity < 1 || capacity > 2147483647) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const price = departurePrice(price_minor, currency);
  const start = date(input.start_date);
  const end = input.end_date === undefined ? start : date(input.end_date);
  const salesStart = date(input.sales_start_date ?? null);
  const salesEnd = date(input.sales_end_date ?? null);
  if (!start || !end || end < start || (salesStart === null) !== (salesEnd === null)
    || (salesStart && salesEnd && (salesEnd < salesStart || salesEnd > start))) {
    throw new BffProblem('INVALID_TRIP_DATES');
  }
  return {
    template_revision_id: travelUuid(input.template_revision_id),
    start_date: start,
    end_date: end,
    capacity,
    ...price,
    sales_start_date: salesStart,
    sales_end_date: salesEnd,
  };
}

function departurePrice(price_minor: unknown, currency: unknown): Pick<OrganizationDepartureInput, 'price_minor' | 'currency'> {
  if (typeof price_minor !== 'number' || !Number.isSafeInteger(price_minor) || price_minor < 0
    || (currency !== 'RUB' && currency !== 'EUR' && currency !== 'USD')) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { price_minor, currency };
}

export function updateOrganizationDeparturePriceInput(value: unknown) {
  const { price_minor, currency, trip_revision_id } = fields(value, ['price_minor', 'currency', 'trip_revision_id']);
  return { ...departurePrice(price_minor, currency), trip_revision_id: travelUuid(trip_revision_id) };
}
