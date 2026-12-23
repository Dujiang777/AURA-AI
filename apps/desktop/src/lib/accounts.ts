import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { request } from './api';
import { saveSession, sessionToken } from './accountSession';

export const MIN_PASSWORD_LENGTH = 8;

export interface User {
  id: string;
  username: string;
  nickname: string;
  role: string;
  disabled: number;
  managed?: number;
}
export interface Profile extends User {
  email: string | null;
  avatar: string;
  verified: number;
  created: number;
  bio: string;
  mfa: boolean;
  prefs: Record<string, boolean>;
}
export type RegistrationMode = 'open' | 'review' | 'closed';
export type AccountState = 'active' | 'pending' | 'suspended' | 'disabled';
export interface ManagedUser {
  id: string;
  username: string;
  nickname: string;
  role: string;
  state: AccountState;
  version: string;
  until_at: number;
  sessions: number;
  last_active: number;
  last_login: number;
  created: number;
  verified: number;
  mfa: number;
}
export interface Administration {
  people: ManagedUser[];
  events: { id: number; at: number; actor: string; subject: string; event: string }[];
  mail: { provider: string | null; address: string | null; external: boolean | null };
  providers: string[];
}
export interface Account {
  registration: RegistrationMode;
  admin?: Administration;
  first: boolean;
  mail: boolean;
  user: Profile | null;
  permissions: string[];
  session: string;
  devices: { id: string; device: string; ip: string; created: number; active: number }[];
  history: { at: number; event: string; ip: string; device: string }[];
  keys: { id: string; rp: string }[];
  users: User[];
  roles: { name: string; permissions: string; builtin: number }[];
  groups: { id: string; kind: string; name: string; parent: string | null }[];
  members: { gid: string; uid: string }[];
  projects: { id: string; name: string; gid: string | null }[];
}
export type Result = {
  error?: boolean;
  sessionOnly?: boolean;
  user?: Profile;
  next?: string;
  token?: string;
  ticket?: string;
  seed?: string;
  invite?: string;
  recovery?: string;
};
export type Run = (action: string, body?: Record<string, unknown>) => Promise<Result>;
export const endpoint = '/api/v1/account';
export async function snapshot() {
  const before = await sessionToken();
  const data = await request<Account>('GET', endpoint);
  if (before && !data.user && before === (await sessionToken())) await saveSession().catch(() => {});
  return data;
}
export const act: Run = async (action, body = {}) => {
  const post = <T = Result>(name: string, data: unknown) =>
    request<T>('POST', endpoint + '/' + name, data, 20000);
  if (action === 'enroll' || action === 'passkey') {
    if (!window.PublicKeyCredential || !isSecureContext)
      throw new Error('当前窗口不支持 Passkey，请使用密码登录。');
    const { startAuthentication, startRegistration } = await import('@simplewebauthn/browser');
    const origin = location.origin;
    const { ticket, options } = await post<{
      ticket: string;
      options: PublicKeyCredentialCreationOptionsJSON | PublicKeyCredentialRequestOptionsJSON;
    }>(action + 'Start', { current: body.current, origin });
    const credential =
      action === 'enroll'
        ? await startRegistration({ optionsJSON: options as PublicKeyCredentialCreationOptionsJSON })
        : await startAuthentication({ optionsJSON: options });
    body = { ticket, credential, origin, remember: body.remember };
    action += 'Finish';
  }
  if (action === 'refreshAccount') return {};
  const result = await post(action, body);
  // A blocked IndexedDB must not swallow a successful signup's one-time recovery code.
  if (result.token) {
    await saveSession(result.token, body.remember === true && !result.user?.prefs.short)
      .catch(() => { result.sessionOnly = true; });
  }
  if (['logout', 'password', 'delete'].includes(action)) await saveSession().catch(() => {});
  return result;
};
