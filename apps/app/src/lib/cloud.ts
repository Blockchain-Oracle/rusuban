import { useMutation, useQuery } from '@tanstack/react-query';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { type Agent, api } from './api';
import { useSession } from './session';

/**
 * Rusuban Cloud: the hub that starts a visitor's own agent (Try it now), signs anyone in by email
 * to the agent that is theirs, and lets a trial be kept. Its address comes from app.json
 * `extra.cloudUrl`.
 */
export const CLOUD_URL = (Constants.expoConfig?.extra?.cloudUrl as string | undefined) ?? '';
const hub: Agent = { url: CLOUD_URL, token: null };

export const devicePlatform = (): 'ios' | 'android' | 'web' =>
  Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web';
export const deviceName = () =>
  Platform.OS === 'web' ? 'Web browser' : (Device.deviceName ?? Device.modelName ?? 'My phone');

export interface WorkspaceInfo {
  id: string;
  kind: 'trial' | 'kept';
  endsAt: number | null;
  ended: boolean;
  tryInbox: string | null;
  tryCode: string;
  email: string | null;
  /** Deleted from Settings: being deleted, or gone (its apps at Composio too). */
  deleting?: boolean;
  deleted?: boolean;
}

export const startTrial = () =>
  api<WorkspaceInfo & { agentUrl: string; token: string }>(hub, '/try', {
    body: {
      name: deviceName(),
      platform: devicePlatform(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC',
    },
    signal: AbortSignal.timeout(60_000),
  });

export const loginStart = (email: string) =>
  api<{ sent: boolean; to: string }>(hub, '/login/start', { body: { email } });

export const loginVerify = (email: string, code: string) =>
  api<{ agentUrl: string; token: string }>(hub, '/login/verify', {
    body: { email, code, name: deviceName(), platform: devicePlatform() },
    signal: AbortSignal.timeout(45_000),
  });

/** A Cloud workspace's id, from its address (`<hub>/w/<id>`); null for an agent on its own Sprite. */
export const workspaceIdOf = (agent: Agent | null) =>
  agent?.url.match(/\/w\/([a-z0-9]{4,40})$/)?.[1] ?? null;

/** Trial or kept, when it ends, its try-inbox address and code. Null for your own agent. */
export function useWorkspace() {
  const { agent } = useSession();
  const id = workspaceIdOf(agent);
  return useQuery({
    queryKey: ['workspace', agent?.url],
    enabled: Boolean(agent && id),
    refetchInterval: 5 * 60_000,
    queryFn: () => api<WorkspaceInfo>({ url: agent?.url ?? '', token: null }, '/_hub'),
  });
}

export function useKeep() {
  const { agent } = useSession();
  const id = workspaceIdOf(agent);
  const owner: Agent = { url: CLOUD_URL, token: agent?.token ?? null };
  return {
    start: useMutation({
      mutationFn: (email: string) =>
        api<{ sent: boolean; to: string }>(owner, '/keep/start', { body: { id, email } }),
    }),
    verify: useMutation({
      mutationFn: (v: { email: string; code: string }) =>
        api<WorkspaceInfo & { kept: boolean }>(owner, '/keep/verify', {
          body: { id, ...v },
          signal: AbortSignal.timeout(45_000),
        }),
    }),
  };
}

/** "19 h left", "40 min left". */
export function timeLeft(endsAt: number, now = Date.now()): string {
  const ms = Math.max(0, endsAt - now);
  const h = Math.floor(ms / 3_600_000);
  return h >= 1 ? `${h} h left` : `${Math.max(1, Math.round(ms / 60_000))} min left`;
}
