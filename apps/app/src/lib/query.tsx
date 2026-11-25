import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import * as Network from 'expo-network';
import { type ReactNode, useEffect } from 'react';
import { AppState, Platform } from 'react-native';

/**
 * TanStack Query for every resource (PLAN §2.6). Home and Approvals persist for 24 h so the app
 * paints yesterday's numbers instantly while the Sprite wakes; the live feed patches the cache.
 */

const PERSIST_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const PERSISTED = new Set(['home', 'approvals', 'conversations']);

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, gcTime: PERSIST_MAX_AGE_MS, retry: 1 },
  },
});

const persister = createAsyncStoragePersister({ storage: AsyncStorage, key: 'rusuban.cache' });

// React Native: online and focus come from expo-network and AppState (TanStack RN guide).
if (Platform.OS !== 'web') {
  onlineManager.setEventListener((setOnline) => {
    const sub = Network.addNetworkStateListener((state) => setOnline(Boolean(state.isConnected)));
    return () => sub.remove();
  });
}

export function QueryProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = AppState.addEventListener('change', (s) => focusManager.setFocused(s === 'active'));
    return () => sub.remove();
  }, []);
  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister,
        maxAge: PERSIST_MAX_AGE_MS,
        dehydrateOptions: {
          shouldDehydrateQuery: (q) =>
            q.state.status === 'success' && PERSISTED.has(String(q.queryKey[0])),
        },
      }}
    >
      {children}
    </PersistQueryClientProvider>
  );
}
