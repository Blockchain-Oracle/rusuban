/**
 * Web storage for the pairing (agent URL + device token). Same-origin only; the web app runs under
 * a strict CSP and renders outside text as plain text (PLAN §2.8.12).
 */
export const secure = {
  async get(key: string): Promise<string | null> {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  async set(key: string, value: string): Promise<void> {
    globalThis.localStorage?.setItem(key, value);
  },
  async remove(key: string): Promise<void> {
    globalThis.localStorage?.removeItem(key);
  },
};
