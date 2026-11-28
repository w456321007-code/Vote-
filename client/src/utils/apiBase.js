export function isStaticMode() {
  if (typeof window === 'undefined') return false;
  return window.location.hostname.endsWith('.github.io');
}
