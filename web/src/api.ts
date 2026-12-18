import type { Holiday, LookupResult, Prop, PropInput, XModel } from '../../shared/types';
import type { StrandOption } from '../../shared/pixels';

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(data?.error ?? `Request failed (HTTP ${res.status}).`, res.status);
  return data as T;
}

export interface Me { id: string; username: string; role: 'admin' | 'editor'; hasPassword: boolean; sso: boolean }
export interface AuthStatus { user: Me | null; needsSetup: boolean; sso: { label: string } | null }
export interface State { holidays: Holiday[]; props: Prop[]; strands: StrandOption[] }
export interface UpdateStatus {
  current: string;
  latest: { version: string; name: string; notes: string; url: string; publishedAt: string } | null;
  updateAvailable: boolean;
  mode: 'native' | 'docker' | 'manual';
  checkedAt: string | null;
  error: string | null;
  applying: string | null;
  packaging: boolean;
}

async function fileToBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

export const api = {
  status: () => call<AuthStatus>('GET', '/auth/status'),
  setup: (username: string, password: string) => call<{ user: Me }>('POST', '/auth/setup', { username, password }),
  login: (username: string, password: string) => call<{ user: Me }>('POST', '/auth/login', { username, password }),
  logout: () => call('POST', '/auth/logout'),
  changePassword: (current: string, next: string) => call('POST', '/auth/password', { current, next }),
  users: () => call<Me[]>('GET', '/auth/users'),
  addUser: (username: string, password: string, role: 'admin' | 'editor') => call<Me>('POST', '/auth/users', { username, password, role }),
  removeUser: (id: string) => call('DELETE', `/auth/users/${encodeURIComponent(id)}`),

  state: () => call<State>('GET', '/state'),
  saveHolidays: (list: Holiday[]) => call<Holiday[]>('PUT', '/holidays', list),
  createProp: (p: PropInput) => call<Prop>('POST', '/props', p),
  updateProp: (id: string, p: PropInput) => call<Prop>('PUT', `/props/${encodeURIComponent(id)}`, p),
  setBought: (id: string, bought: boolean) => call<Prop>('PATCH', `/props/${encodeURIComponent(id)}/bought`, { bought }),
  deleteProp: (id: string) => call('DELETE', `/props/${encodeURIComponent(id)}`),
  recheck: (id: string) => call<Prop>('POST', `/props/${encodeURIComponent(id)}/recheck`),
  saveStrands: (list: StrandOption[]) => call<StrandOption[]>('PUT', '/strands', list),
  lookup: (url: string) => call<LookupResult>('POST', '/lookup', { url }),
  fetchModel: (url: string, name: string) => call<XModel[]>('POST', '/xmodel/fetch', { url, name }),
  parseXModel: async (file: File) => call<XModel[]>('POST', '/xmodel/parse', { fileName: file.name, data: await fileToBase64(file) }),

  updateStatus: () => call<UpdateStatus>('GET', '/update'),
  checkUpdate: () => call<UpdateStatus>('POST', '/update/check'),
  applyUpdate: () => call<{ version: string; restarting: boolean }>('POST', '/update/apply'),
};
