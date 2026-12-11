import { MediaType } from './media';

/** Upload allow-list: extension -> media type + accepted client-declared MIME types. */
export const ALLOWED_UPLOADS: Readonly<Record<string, { type: MediaType; mimes: readonly string[] }>> = {
  mp4: { type: MediaType.VIDEO, mimes: ['video/mp4'] },
  mov: { type: MediaType.VIDEO, mimes: ['video/quicktime'] },
  webm: { type: MediaType.VIDEO, mimes: ['video/webm'] },
  jpg: { type: MediaType.IMAGE, mimes: ['image/jpeg'] },
  jpeg: { type: MediaType.IMAGE, mimes: ['image/jpeg'] },
  png: { type: MediaType.IMAGE, mimes: ['image/png'] },
  mp3: { type: MediaType.AUDIO, mimes: ['audio/mpeg', 'audio/mp3'] },
  wav: { type: MediaType.AUDIO, mimes: ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'] },
  aac: { type: MediaType.AUDIO, mimes: ['audio/aac', 'audio/x-aac', 'audio/aacp'] },
};

export type UploadValidation =
  | { ok: true; ext: string; type: MediaType }
  | { ok: false; reason: string };

/** Validates a client-supplied filename + MIME type against the allow-list. */
export function validateUpload(originalName: string, mimeType: string): UploadValidation {
  const dot = originalName.lastIndexOf('.');
  const ext = dot >= 0 ? originalName.slice(dot + 1).toLowerCase() : '';
  const entry = Object.prototype.hasOwnProperty.call(ALLOWED_UPLOADS, ext) ? ALLOWED_UPLOADS[ext] : undefined;
  if (!entry) {
    return { ok: false, reason: `File extension ".${ext}" is not allowed. Allowed: ${Object.keys(ALLOWED_UPLOADS).join(', ')}` };
  }
  if (!entry.mimes.includes(mimeType.toLowerCase())) {
    return { ok: false, reason: `MIME type "${mimeType}" does not match the ".${ext}" extension` };
  }
  return { ok: true, ext, type: entry.type };
}

/** Strips path components and unsafe characters from a client filename (display only; never used as a storage path). */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .trim();
  const limited = cleaned.length > 200 ? cleaned.slice(-200) : cleaned;
  return limited || 'untitled';
}
