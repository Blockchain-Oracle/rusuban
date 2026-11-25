import * as SecureStore from 'expo-secure-store';

/** Device token in the iOS Keychain / Android Keystore (PLAN §2.6). */
export const secure = {
  get: (key: string) => SecureStore.getItemAsync(key),
  set: (key: string, value: string) => SecureStore.setItemAsync(key, value),
  remove: (key: string) => SecureStore.deleteItemAsync(key),
};
