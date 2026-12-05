/**
 * Host glob matching.
 *
 * `*` matches zero or more hostname characters (including dots), so
 * `*.example.com` matches `a.example.com` and `a.b.example.com` but not
 * `example.com` (the literal dot is still required), and `pup*.domain.com`
 * matches both `pup.domain.com` and `pup-test.domain.com`. `{one,two}` matches either alternative, so
 * `{www,api}.example.com` matches `www.example.com` or `api.example.com`
 * (alternatives may contain `*`; groups cannot be nested). Matching is
 * case-insensitive and ignores port. Everything else is matched literally
 * (dots are escaped).
 *
 * A pattern may carry a path after the host: `*.example.com/testpage`. The
 * path is a case-sensitive-agnostic prefix match with an implied trailing
 * wildcard (`/testpage`, `/testpage/x`, `/testpage2`), and `*` inside the
 * path matches any characters (including `/`). A bare host matches every path.
 */

const WILDCARD = '[a-z0-9._-]*';
const PATH_WILDCARD = '.*';

function escapeLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
}

function wildcardsToRegex(s: string, wildcard = WILDCARD): string {
  return s.split('*').map(escapeLiteral).join(wildcard);
}

/** Splits `host/path` into its parts; the path keeps its leading slash. */
export function splitPattern(pattern: string): { host: string; path: string } {
  const glob = pattern.trim();
  // A `/` inside a {…} group would belong to the host part, but validation
  // rejects that, so the first slash always starts the path.
  const i = glob.indexOf('/');
  return i === -1 ? { host: glob, path: '' } : { host: glob.slice(0, i), path: glob.slice(i) };
}

/**
 * Regex source (no anchors) for the path part of a pattern, or '' when the
 * pattern has no path. The result matches a prefix: callers must not append
 * an end anchor.
 */
export function globToPathRegexSource(pattern: string): string {
  const { path } = splitPattern(pattern);
  // A lone "/" is the root path; with the implied wildcard it matches everything.
  return path === '' || path === '/' ? '' : wildcardsToRegex(path.toLowerCase(), PATH_WILDCARD);
}

/**
 * Converts a host glob to a regex *source* fragment (no anchors). Brace
 * groups become non-capturing alternations, so the result is safe to embed
 * in a larger expression. Unbalanced or nested braces are treated literally;
 * `validateHostPattern` rejects them before they reach this point.
 */
export function globToHostRegexSource(pattern: string): string {
  const glob = splitPattern(pattern).host.toLowerCase();
  let out = '';
  let i = 0;
  while (i < glob.length) {
    const open = glob.indexOf('{', i);
    const close = open === -1 ? -1 : glob.indexOf('}', open);
    const nested = open !== -1 && close !== -1 && glob.slice(open + 1, close).includes('{');
    if (open === -1 || close === -1 || nested) {
      out += wildcardsToRegex(glob.slice(i));
      break;
    }
    out += wildcardsToRegex(glob.slice(i, open));
    const alternatives = glob.slice(open + 1, close).split(',');
    out += `(?:${alternatives.map((a) => wildcardsToRegex(a)).join('|')})`;
    i = close + 1;
  }
  return out;
}

/** Compiled, anchored, case-insensitive regex that tests a bare hostname. */
export function globToHostRegex(pattern: string): RegExp {
  return new RegExp(`^${globToHostRegexSource(pattern)}$`, 'i');
}

/** Extracts the lowercase hostname (no port) from a URL or bare host[:port]. */
export function hostOf(urlOrHost: string): string {
  const m = /^(?:[a-z][a-z0-9+.-]*:\/\/)?([^/:?#]+)/i.exec(urlOrHost.trim());
  return (m?.[1] ?? '').toLowerCase();
}

export function matchesHost(pattern: string, urlOrHost: string): boolean {
  return globToHostRegex(pattern).test(hostOf(urlOrHost));
}

/** Extracts the path (no query/fragment) from a URL; '' for a bare host. */
export function pathOf(urlOrHost: string): string {
  const m = /^(?:[a-z][a-z0-9+.-]*:\/\/)?[^/?#]*(\/[^?#]*)?/i.exec(urlOrHost.trim());
  return m?.[1] ?? '';
}

/**
 * True when `url` matches the full pattern: host glob, plus the path prefix
 * if the pattern has one. Mirrors the DNR regex built in background/rules.
 */
export function matchesUrl(pattern: string, url: string): boolean {
  if (!matchesHost(pattern, url)) return false;
  const pathSource = globToPathRegexSource(pattern);
  if (!pathSource) return true;
  return new RegExp(`^${pathSource}`, 'i').test(pathOf(url) || '/');
}
