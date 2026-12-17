// Files: photos and scans in the private "company-files" bucket.
// Photos are shrunk on the device first (phone photos are 3–8 MB; 2000 px JPEG is plenty for a report).
// Every file gets a SHA-256 fingerprint, stored with its record, so it can be checked later.
import { createContext, useContext, useEffect, useState } from 'react';
import { supabase } from './supabase';

export const BUCKET = 'company-files';
export const MAX_BYTES = 25 * 1024 * 1024;
const MAX_SIDE = 2000;

export interface Prepared { bytes: ArrayBuffer; mime: string; name: string; sha256: string; size: number }
export interface Attachment {
  id: string; company_id: string; worksheet_id: string | null; row_id: string | null; record_table: string | null; record_id: string | null;
  path: string; file_name: string; mime: string; size_bytes: number; sha256: string; caption: string | null; in_report: boolean;
  created_at: string; voided_at: string | null; uploader?: { full_name: string } | null;
}

export async function sha256Hex(buf: ArrayBuffer) {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Shrink large photos to 2000 px JPEG; other files (PDF) pass through. */
export async function prepareFile(file: File): Promise<Prepared> {
  let bytes = await file.arrayBuffer();
  let mime = file.type || 'application/octet-stream';
  let name = file.name;
  if (/^image\/(jpeg|png|webp)$/.test(mime)) {
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      if (scale < 1 || file.size > 1_500_000) {
        const c = document.createElement('canvas');
        c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
        c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
        const blob: Blob = await new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('Could not read the photo'))), 'image/jpeg', 0.85));
        bytes = await blob.arrayBuffer(); mime = 'image/jpeg'; name = name.replace(/\.[^.]+$/, '') + '.jpg';
      }
      bmp.close();
    } catch { /* keep the original */ }
  }
  if (bytes.byteLength > MAX_BYTES) throw new Error(`${file.name} is larger than 25 MB.`);
  return { bytes, mime, name, sha256: await sha256Hex(bytes), size: bytes.byteLength };
}

const ext = (mime: string, name: string) => ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf', 'image/heic': 'heic' } as Record<string, string>)[mime]
  ?? (name.split('.').pop() || 'bin').toLowerCase();

/** Upload a prepared file under <company>/<area>/<id>/<uuid>.<ext>. Returns the storage path. */
export async function uploadFile(companyId: string, area: string, ownerId: string, p: Prepared) {
  const path = `${companyId}/${area}/${ownerId}/${crypto.randomUUID()}.${ext(p.mime, p.name)}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, p.bytes, { contentType: p.mime, upsert: false });
  if (error) throw new Error(error.message);
  return path;
}

/** Upload + record in one go. `target` is either a worksheet (optionally a row) or a record. */
export async function attach(companyId: string, file: File,
  target: { worksheet_id: string; row_id?: string | null; caption?: string | null; in_report?: boolean } | { record_table: string; record_id: string }) {
  const p = await prepareFile(file);
  const owner = 'worksheet_id' in target ? target.worksheet_id : target.record_id;
  const area = 'worksheet_id' in target ? 'ws' : target.record_table;
  const path = await uploadFile(companyId, area, owner, p);
  const { error } = await supabase.from('attachments').insert({ company_id: companyId, path, file_name: p.name, mime: p.mime, size_bytes: p.size, sha256: p.sha256, ...target });
  if (error) throw new Error(error.message);
}

// Signed-in downloads, cached as object URLs for the session.
const urlCache = new Map<string, Promise<string>>();
export function fileUrl(path: string) {
  if (!urlCache.has(path)) {
    urlCache.set(path, supabase.storage.from(BUCKET).download(path).then(({ data, error }) => {
      if (error || !data) { urlCache.delete(path); throw new Error(error?.message ?? 'Could not load the file'); }
      return URL.createObjectURL(data);
    }));
  }
  return urlCache.get(path)!;
}

/** Lets a page load files another way (the client's shared-link view has no sign-in). */
export const FileFetcher = createContext<((path: string) => Promise<string>) | null>(null);

export function useFileUrl(path: string | null | undefined) {
  const fetcher = useContext(FileFetcher) ?? fileUrl;
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true; setUrl(null); setFailed(false);
    if (path) fetcher(path).then((u) => live && setUrl(u)).catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [path, fetcher]);
  return { url, failed };
}

export async function openFile(path: string, name: string) {
  const u = await fileUrl(path);
  const a = document.createElement('a'); a.href = u; a.download = name; a.target = '_blank'; a.rel = 'noopener'; a.click();
}

export const fmtSize = (b: number) => (b > 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
