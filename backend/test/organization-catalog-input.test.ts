import {
  expect,
  it,
} from 'vitest';
import { catalogInput } from '../src/publication/publication-input.js';

const organization = '2e9620d4-8e15-5343-8ef6-e9170bc23dc6';
const other = '9fcc85a1-bbd7-56a8-917e-67c7e696b8e3';
const departure = '03e4ac46-4c28-507b-aea3-383a9ae3a785';

it('filters by organization and binds the cursor to that organization', () => {
  const query = catalogInput({ organization_id: organization, limit: '1' });
  expect(query.filters.organizationId).toBe(organization);
  const position = { id: departure, distance: 0 };
  const cursor = query.encode(position);
  expect(catalogInput({ organization_id: organization, cursor }).after).toEqual(position);
  expect(() => catalogInput({ organization_id: other, cursor })).toThrow('INVALID_REQUEST');
  expect(() => catalogInput({ cursor })).toThrow('INVALID_REQUEST');
});
