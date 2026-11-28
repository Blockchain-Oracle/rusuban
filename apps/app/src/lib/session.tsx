import { Redirect, router } from 'expo-router';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { Platform, View } from 'react-native';
import { type Agent, ApiError, api, normaliseAgentUrl, onSignInGone } from './api';
import { forgetCache } from './query';
import { secure } from './storage';

/**
 * Who this device is to the agent: an agent URL and a device token from a
 * 6-digit pairing code. Viewer mode has an agent URL and no token (it only reads /public).
 */

const KEY_URL = 'rusuban.agentUrl';
const KEY_TOKEN = 'rusuban.token';
/** The device's role, kept so a watch-only device opens straight into the live view. */
const KEY_ROLE = 'rusuban.role';

export interface DeviceView {
  id: string;
  name: string;
  platform: string;
  role: 'owner' | 'viewer';
}

type Status = 'loading' | 'unpaired' | 'paired';

interface SessionValue {
  status: Status;
  agent: Agent | null;
  device: DeviceView | null;
  /** 'viewer' devices only read the agent's public view; every owner screen is closed to them. */
  role: DeviceView['role'] | null;
  pair: (input: { url: string; code: string; name: string }) => Promise<void>;
  /** A device token the Cloud hub handed over (Try it now, or sign in with email). */
  adopt: (input: { url: string; token: string }) => Promise<void>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [agent, setAgent] = useState<Agent | null>(null);
  const [device, setDevice] = useState<DeviceView | null>(null);
  const [role, setRole] = useState<DeviceView['role'] | null>(null);

  const signOut = useCallback(async () => {
    await forgetCache();
    await Promise.all([secure.remove(KEY_URL), secure.remove(KEY_TOKEN), secure.remove(KEY_ROLE)]);
    setAgent(null);
    setDevice(null);
    setRole(null);
    setStatus('unpaired');
  }, []);

  // Any request that meets a revoked device or a deleted Cloud agent signs this device out,
  // not only the check on opening (a second device learns it the moment it asks anything).
  useEffect(
    () =>
      onSignInGone((url, why) => {
        if (agent?.url !== url) return;
        void signOut().then(() =>
          why === 'deleted'
            ? router.replace({ pathname: '/welcome', params: { gone: '1' } })
            : undefined,
        );
      }),
    [agent?.url, signOut],
  );

  useEffect(() => {
    void (async () => {
      const [url, token, savedRole] = await Promise.all([
        secure.get(KEY_URL),
        secure.get(KEY_TOKEN),
        secure.get(KEY_ROLE),
      ]);
      if (!url || !token) return setStatus('unpaired');
      const saved = { url, token };
      setAgent(saved);
      if (savedRole === 'viewer' || savedRole === 'owner') setRole(savedRole);
      setStatus('paired');
      try {
        const me = await api<{ device: DeviceView }>(saved, '/api/whoami');
        setDevice(me.device);
        setRole(me.device.role);
        await secure.set(KEY_ROLE, me.device.role);
      } catch (err) {
        // Revoked or unknown token: back to pairing. Offline or asleep: keep the cached session.
        // Revoked, or the Cloud agent was deleted (410 "deleted"): this device signs out too.
        if (
          err instanceof ApiError &&
          (err.status === 401 || (err.status === 410 && err.code === 'deleted'))
        )
          await signOut();
      }
    })();
  }, [signOut]);

  const pair = useCallback(async (input: { url: string; code: string; name: string }) => {
    const url = normaliseAgentUrl(input.url);
    if (!url) throw new ApiError(400, 'bad_url');
    await forgetCache();
    const res = await api<{ token: string; device: DeviceView }>({ url, token: null }, '/pair', {
      body: {
        code: input.code,
        name: input.name,
        platform: Platform.OS === 'web' ? 'web' : Platform.OS,
      },
    });
    await Promise.all([
      secure.set(KEY_URL, url),
      secure.set(KEY_TOKEN, res.token),
      secure.set(KEY_ROLE, res.device.role),
    ]);
    setAgent({ url, token: res.token });
    setDevice(res.device);
    setRole(res.device.role);
    setStatus('paired');
  }, []);

  const adopt = useCallback(async (input: { url: string; token: string }) => {
    const url = normaliseAgentUrl(input.url);
    if (!url) throw new ApiError(400, 'bad_url');
    const saved = { url, token: input.token };
    const me = await api<{ device: DeviceView }>(saved, '/api/whoami');
    await forgetCache();
    await Promise.all([
      secure.set(KEY_URL, url),
      secure.set(KEY_TOKEN, input.token),
      secure.set(KEY_ROLE, me.device.role),
    ]);
    setAgent(saved);
    setDevice(me.device);
    setRole(me.device.role);
    setStatus('paired');
  }, []);

  const value = useMemo(
    () => ({ status, agent, device, role, pair, adopt, signOut }),
    [status, agent, device, role, pair, adopt, signOut],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession outside SessionProvider');
  return value;
}

/**
 * Renders its screen only once the saved session has loaded and is paired; a cold deep link
 * (push tap, reload) would otherwise run before the token is read.
 */
export function RequirePaired({ children }: { children: ReactNode }) {
  const { status, role } = useSession();
  if (status === 'loading') return <View className="flex-1 bg-canvas" />;
  if (status === 'unpaired') return <Redirect href="/welcome" />;
  if (role === 'viewer') return <Redirect href="/viewer" />;
  return <>{children}</>;
}

/** The paired agent; screens under (tabs) only render when paired. */
export function useAgent(): Agent {
  const { agent } = useSession();
  if (!agent) throw new Error('not paired');
  return agent;
}
