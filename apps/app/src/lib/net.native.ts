import { fetch as expoFetch } from 'expo/fetch';

/** expo/fetch streams response bodies on iOS and Android (needed for chat and the live feed). */
export const streamingFetch = expoFetch as unknown as typeof fetch;
