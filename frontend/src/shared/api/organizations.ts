import { identityRequest } from './identity';
import type { components } from './openapi';

type Schemas = components['schemas'];
type Mutation = { csrf: string; key: string; signal: AbortSignal };
export type OrganizationMembershipList = Schemas['MyOrganizationList'];
export type OrganizationTemplateList = Schemas['OrganizationTemplateList'];
export type OrganizationTemplate = Schemas['OrganizationTemplate'];
export type CreateOrganizationTemplate = Schemas['CreateOrganizationTemplateRequest'];
export type UpdateOrganizationTemplate = Schemas['UpdateOrganizationTemplateRequest'];
export type OrganizationDepartureList = Schemas['OrganizationDepartureList'];
export type OrganizationDeparture = Schemas['OrganizationDeparture'];
export type CreateOrganizationDeparture = Schemas['CreateOrganizationDepartureRequest'];

const templatesPath = (organizationId: string) => `/organizations/${encodeURIComponent(organizationId)}/templates`;
const templatePath = (organizationId: string, templateId: string) => `${templatesPath(organizationId)}/${encodeURIComponent(templateId)}`;

export const organizationsApi = {
  memberships: (signal: AbortSignal) => identityRequest<OrganizationMembershipList>('/organizations', { signal }),
  templates: (organizationId: string, signal: AbortSignal) =>
    identityRequest<OrganizationTemplateList>(templatesPath(organizationId), { signal }),
  template: (organizationId: string, templateId: string, signal: AbortSignal) =>
    identityRequest<OrganizationTemplate>(templatePath(organizationId, templateId), { signal }),
  createTemplate: (organizationId: string, body: CreateOrganizationTemplate, mutation: Mutation) =>
    identityRequest<OrganizationTemplate>(templatesPath(organizationId), { ...mutation, method: 'POST', body }),
  updateTemplate: (organizationId: string, templateId: string, body: UpdateOrganizationTemplate, mutation: Mutation) =>
    identityRequest<OrganizationTemplate>(templatePath(organizationId, templateId), { ...mutation, method: 'PATCH', body }),
  departures: (organizationId: string, templateId: string, signal: AbortSignal) =>
    identityRequest<OrganizationDepartureList>(templatePath(organizationId, templateId) + '/departures', { signal }),
  createDeparture: (organizationId: string, templateId: string, body: CreateOrganizationDeparture, mutation: Mutation) =>
    identityRequest<OrganizationDeparture>(templatePath(organizationId, templateId) + '/departures', { ...mutation, method: 'POST', body }),
};
