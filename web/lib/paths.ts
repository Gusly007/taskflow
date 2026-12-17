// Helpers for the "where to go next" paths carried in forms (?next=/tasks?scope=mine).

// Request header set by proxy.ts: the path of the page being rendered (or whose Server Action runs),
// read by lib/api-client.ts to send the user back there after /session-expired.
export const CURRENT_PATH_HEADER = 'x-taskflow-path';

// Only same-site paths ("/tasks?scope=mine"), never "//evil.com", "/\evil.com" or "/<tab>/evil.com"
// (browsers read all three as another site) or "https://...": an open redirect would let a crafted
// link send users to a phishing page right after they log in or save a form.
// The path is parsed the way a browser parses it, and kept only if it stays on this site.
const PARSE_BASE = 'http://localhost'; // any origin works: only "did the origin change" matters
export const safePath = (value: unknown, fallback: string): string => {
  if (typeof value !== 'string' || !value.startsWith('/')) return fallback;
  try {
    const url = new URL(value, PARSE_BASE);
    return url.origin === PARSE_BASE ? `${url.pathname}${url.search}${url.hash}` : fallback;
  } catch {
    return fallback;
  }
};

// withSearchParam('/tasks?scope=mine', 'created', '12') -> '/tasks?scope=mine&created=12'
export const withSearchParam = (path: string, key: string, value: string): string => {
  const url = new URL(path, 'http://localhost'); // the base is only there to parse a relative path
  url.searchParams.set(key, value);
  return `${url.pathname}${url.search}`;
};
