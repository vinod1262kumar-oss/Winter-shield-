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

function encodePasswordPreservingPercentEncoding(rawPassword: string): string {
  return rawPassword
    .split(/(%[0-9A-Fa-f]{2})/)
    .map((segment, index) => (index % 2 === 1 ? segment : encodeURIComponent(segment)))
    .join('');
}

export function normalizePostgresUrl(value: string): string | null {
  const trimmed = stripSurroundingQuotes(value);
  if (!trimmed) {
    return null;
  }

  let scheme = '';
  if (trimmed.startsWith('postgresql://')) {
    scheme = 'postgresql://';
  } else if (trimmed.startsWith('postgres://')) {
    scheme = 'postgres://';
  } else {
    return null;
  }

  const rest = trimmed.slice(scheme.length);
  const firstQueryIndex = rest.indexOf('?');
  const authorityPart = firstQueryIndex !== -1 ? rest.slice(0, firstQueryIndex) : rest;
  const queryPart = firstQueryIndex !== -1 ? rest.slice(firstQueryIndex) : '';

  const atIndex = authorityPart.lastIndexOf('@');
  if (atIndex === -1) {
    try {
      const reparsed = new URL(trimmed);
      return reparsed.hostname.length > 0 ? trimmed : null;
    } catch {
      return null;
    }
  }

  const userPass = authorityPart.slice(0, atIndex);
  const hostAndPath = authorityPart.slice(atIndex + 1);

  const colonIndex = userPass.indexOf(':');
  let username = userPass;
  let rawPassword = '';
  if (colonIndex !== -1) {
    username = userPass.slice(0, colonIndex);
    rawPassword = userPass.slice(colonIndex + 1);
  }

  const encodedPassword = encodePasswordPreservingPercentEncoding(rawPassword);
  const candidate = `${scheme}${username}${rawPassword !== '' ? `:${encodedPassword}` : ''}@${hostAndPath}${queryPart}`;

  try {
    const reparsed = new URL(candidate);
    const validProtocol = reparsed.protocol === 'postgresql:' || reparsed.protocol === 'postgres:';
    return validProtocol && reparsed.hostname.length > 0 ? candidate : null;
  } catch {
    return null;
  }
}

export function extractPostgresPort(normalizedUrl: string): string {
  const parsed = new URL(normalizedUrl);
  return parsed.port || '5432';
}
