import { requireOptionalNativeModule } from 'expo';
import type { Agent } from './api';
import { AttachError, type Attached, MAX_BYTES, upload } from './files.shared';

export { ATTACH_ERROR, AttachError, type Attached } from './files.shared';

/**
 * Attaching a file in chat on a phone: the system document picker (Files on iOS), then the same
 * upload. Builds made before the picker was added don't have it, so the option is hidden there.
 */

export const canAttach = () => Boolean(requireOptionalNativeModule('ExpoDocumentPicker'));

const TYPES = ['application/pdf', 'text/plain', 'text/markdown', 'text/csv', 'application/json'];

export async function pickAndUpload(agent: Agent, onStart?: () => void): Promise<Attached | null> {
  if (!canAttach()) return null;
  const picker = require('expo-document-picker') as typeof import('expo-document-picker');
  const r = await picker.getDocumentAsync({ type: TYPES, copyToCacheDirectory: true });
  const f = r.canceled ? null : r.assets[0];
  if (!f) return null;
  if (f.size && f.size > MAX_BYTES) throw new AttachError('too_large');
  onStart?.();
  const form = new FormData();
  // React Native's FormData takes a file as { uri, name, type }.
  form.append('file', {
    uri: f.uri,
    name: f.name,
    type: f.mimeType ?? 'application/octet-stream',
  } as unknown as Blob);
  return upload(agent, form);
}

/** A PDF chosen for a Papers folder (the system document picker, PDFs only). */
export async function pickPdf(): Promise<{
  uri: string;
  name: string;
  mimeType?: string;
} | null> {
  if (!canAttach()) return null;
  const picker = require('expo-document-picker') as typeof import('expo-document-picker');
  const r = await picker.getDocumentAsync({
    type: ['application/pdf'],
    copyToCacheDirectory: true,
  });
  const f = r.canceled ? null : r.assets[0];
  if (!f) return null;
  if (f.size && f.size > MAX_BYTES) throw new AttachError('too_large');
  return { uri: f.uri, name: f.name, mimeType: f.mimeType ?? 'application/pdf' };
}
