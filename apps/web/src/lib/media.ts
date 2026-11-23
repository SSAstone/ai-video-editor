export function resolveMediaUrl(url?: string | null): string {
  if (!url) return '';
  if (
    url.startsWith('blob:') ||
    url.startsWith('data:')
  ) {
    return url;
  }

  // If it's a storage path (either relative or with host like http://localhost:4000/storage/...)
  // convert it to a relative `/storage/...` path so the Next.js rewrite proxies it to the API.
  // This guarantees same-origin loading in the browser, eliminating CORS & port mismatch issues.
  if (url.includes('/storage/')) {
    const storagePath = url.substring(url.indexOf('/storage/'));
    return storagePath;
  }

  if (url.startsWith('http://') || url.startsWith('https://')) {
    return url;
  }

  const cleanPath = url.startsWith('/') ? url : `/${url}`;
  return `/storage${cleanPath}`;
}


