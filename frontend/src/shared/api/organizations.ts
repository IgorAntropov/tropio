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
export type UpdateOrganizationDeparturePrice = Schemas['UpdateOrganizationDeparturePrice'];
export type DepartureSeriesSelection = Schemas['DepartureSeriesSelection'];
export type DepartureSeriesPreview = Schemas['DepartureSeriesPreview'];
export type DepartureSeriesConfirmation = Schemas['DepartureSeriesConfirmation'];
export type DepartureSeriesResult = Schemas['DepartureSeriesResult'];
export type DepartureChangeRequest = Schemas['DepartureCancellationRequest'] | Schemas['DepartureRescheduleRequest'];
export type DepartureChangePreview = Schemas['DepartureCancellationPreview'] | Schemas['DepartureReschedulePreview'];
export type DepartureChangeResult = Schemas['DepartureCancellationResult'] | Schemas['DepartureRescheduleSucceeded'];
export type DepartureChangeStatus = Schemas['DepartureReschedulePending'] | Schemas['DepartureRescheduleSucceeded'] | Schemas['DepartureRescheduleFailed'];

const templatesPath = (organizationId: string) => `/organizations/${encodeURIComponent(organizationId)}/templates`;
const templatePath = (organizationId: string, templateId: string) => `${templatesPath(organizationId)}/${encodeURIComponent(templateId)}`;
const departurePath = ({ organization_id, template_id, id }: OrganizationDeparture) =>
  `${templatePath(organization_id, template_id)}/departures/${encodeURIComponent(id)}`;
const seriesPath = (source: OrganizationDeparture) => departurePath(source) + '/series';
const changesPath = (source: OrganizationDeparture) => departurePath(source) + '/changes';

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
  updateDeparturePrice: (departure: OrganizationDeparture, body: UpdateOrganizationDeparturePrice, mutation: Mutation) =>
    identityRequest<OrganizationDeparture>(departurePath(departure), { ...mutation, method: 'PATCH', body }),
  previewSeries: (source: OrganizationDeparture, body: DepartureSeriesSelection, options: Omit<Mutation, 'key'>) =>
    identityRequest<DepartureSeriesPreview>(seriesPath(source) + '/preview', { ...options, method: 'POST', body }),
  confirmSeries: (source: OrganizationDeparture, body: DepartureSeriesConfirmation, mutation: Mutation) =>
    identityRequest<DepartureSeriesResult>(seriesPath(source), { ...mutation, method: 'POST', body }),
  seriesResult: (source: OrganizationDeparture, key: string, signal: AbortSignal) =>
    identityRequest<DepartureSeriesResult>(`${seriesPath(source)}/${encodeURIComponent(key)}`, { signal }),
  previewChange: (source: OrganizationDeparture, body: DepartureChangeRequest, options: Omit<Mutation, 'key'>) =>
    identityRequest<DepartureChangePreview>(changesPath(source) + '/preview', { ...options, method: 'POST', body }),
  confirmChange: (source: OrganizationDeparture, token: string, mutation: Mutation) =>
    identityRequest<Schemas['DepartureCancellationResult'] | Schemas['DepartureReschedulePending']>(changesPath(source), {
      ...mutation,
      method: 'POST',
      body: { preview_token: token },
      acceptedJson: true,
    }),
  changeStatus: (source: OrganizationDeparture, operation: string, signal: AbortSignal) =>
    identityRequest<DepartureChangeStatus>(`${changesPath(source)}/${encodeURIComponent(operation)}`, { signal }),
};
