export function stripSurroundingQuotes(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

const CREDENTIALS_URI_PATTERN =
  /^(postgres(?:ql)?:\/\/)([^:@\s/]+):(.+)@((?:\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(?::\d+)?(?:\/[^?\s#]*)?(?:\?[^\s#]*)?)$/;

function encodePasswordPreservingPercentEncoding(rawPassword: string): string {
  return rawPassword
    .split(/(%[0-9A-Fa-f]{2})/)
    .map((segment, index) => (index % 2 === 1 ? segment : encodeURIComponent(segment)))
    .join('');
}

export function normalizePostgresUrl(value: string): string | null {
  const credMatch = CREDENTIALS_URI_PATTERN.exec(value);
  if (credMatch) {
    const [, scheme, username, rawPassword, hostAndRest] = credMatch;
    const encodedPassword = encodePasswordPreservingPercentEncoding(rawPassword);
    const candidate = `${scheme}${username}:${encodedPassword}@${hostAndRest}`;
    try {
      const reparsed = new URL(candidate);
      const validProtocol = reparsed.protocol === 'postgresql:' || reparsed.protocol === 'postgres:';
      return validProtocol && reparsed.hostname.length > 0 ? candidate : null;
    } catch {
      return null;
    }
  }

  try {
    const parsed = new URL(value);
    const validProtocol = parsed.protocol === 'postgresql:' || parsed.protocol === 'postgres:';
    if (validProtocol && parsed.hostname.length > 0) {
      return value;
    }
    return null;
  } catch {
    return null;
  }
}

export function extractPostgresPort(normalizedUrl: string): string {
  const parsed = new URL(normalizedUrl);
  return parsed.port || '5432';
}
