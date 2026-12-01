export function getSupportHref(value: string): string | undefined {
  if (!/^https?:\/\//i.test(value) || /\s/.test(value)) return;
  try {
    const url = new URL(value);
    if (!url.username && !url.password) return url.href;
  } catch {
    // Legacy guidance can be plain text.
  }
}
