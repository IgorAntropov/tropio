export const organizationsPath = '/trips/organizations';

export function organizationDeparturesPath(organizationId: string, templateId: string) {
  return `${organizationsPath}/${organizationId}/templates/${templateId}`;
}
