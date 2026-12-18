import type {
  DepartureChangeRequest,
  OrganizationDeparture,
} from '@fsd/shared/api';

export type DepartureChangeAction = DepartureChangeRequest['action'];

export type ChangeAttempt = {
  action: DepartureChangeAction;
  key: string;
  token: string;
  operation?: string;
};

const prefix = 'organization-departure-change:';

function storageKey(viewer: string, departure: OrganizationDeparture) {
  return `${prefix}${viewer}:${departure.organization_id}:${departure.template_id}:${departure.id}`;
}

export function readChangeAttempt(viewer: string, departure: OrganizationDeparture): ChangeAttempt | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey(viewer, departure)) ?? 'null') as Partial<ChangeAttempt> | null;
    if ((saved?.action === 'cancel' || saved?.action === 'reschedule') && typeof saved.key === 'string'
      && typeof saved.token === 'string' && (saved.operation === undefined || typeof saved.operation === 'string')) {
      return {
        action: saved.action,
        key: saved.key,
        token: saved.token,
        operation: saved.operation,
      };
    }
  }
  catch {
    return undefined;
  }
}

export function storeChangeAttempt(viewer: string, departure: OrganizationDeparture, attempt?: ChangeAttempt) {
  try {
    const key = storageKey(viewer, departure);
    if (attempt) {
      sessionStorage.setItem(key, JSON.stringify(attempt));
    }
    else {
      sessionStorage.removeItem(key);
    }
  }
  catch {
    return;
  }
}

export function clearChangeAttempts(viewer: string, organization?: string, template?: string) {
  try {
    const scope = prefix + [viewer, organization, template].filter(Boolean).join(':') + ':';
    for (const key of Object.keys(sessionStorage).filter(key => key.startsWith(scope))) {
      sessionStorage.removeItem(key);
    }
  }
  catch {
    return;
  }
}
