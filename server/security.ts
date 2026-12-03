import type http from 'http';

const LOCAL_DEV_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

export function isLoopbackIp(ip?: string): boolean {
  if (!ip) return false;
  const normalized = ip.trim().toLowerCase();
  return (
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '::ffff:127.0.0.1'
  );
}

export function isPrivateDevHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    LOCAL_DEV_HOSTNAMES.has(lower) ||
    lower.startsWith('192.168.') ||
    lower.startsWith('10.') ||
    lower.endsWith('.local')
  );
}

export function parseAllowedOrigins(raw?: string): Set<string> {
  const origins = new Set<string>();
  if (!raw) return origins;

  for (const entry of raw.split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        origins.add(parsed.origin.toLowerCase());
      }
    } catch {
      // Ignore malformed origin entries
    }
  }
  return origins;
}

export function shouldTrustProxy(
  remoteAddress: string | undefined,
  trustProxyEnv: string | undefined
): boolean {
  if (trustProxyEnv === 'true' || trustProxyEnv === '1') return true;
  if (trustProxyEnv === 'false' || trustProxyEnv === '0') return false;
  return isLoopbackIp(remoteAddress);
}

export function getClientIp(
  req: Pick<http.IncomingMessage, 'headers' | 'socket'>,
  trustProxyEnv?: string
): string {
  const remoteAddress = req.socket?.remoteAddress || 'unknown';
  if (!shouldTrustProxy(remoteAddress, trustProxyEnv)) {
    return remoteAddress;
  }

  const forwardedFor = req.headers['x-forwarded-for'];
  if (typeof forwardedFor === 'string' && forwardedFor.trim()) {
    const parts = forwardedFor
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    // Right-most entry is appended by the trusted reverse proxy and cannot be spoofed by the client
    if (parts.length > 0) {
      return parts[parts.length - 1];
    }
  }

  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }

  return remoteAddress;
}

export function getEffectiveHost(
  req: Pick<http.IncomingMessage, 'headers' | 'socket'>,
  trustProxyEnv?: string
): string | undefined {
  const remoteAddress = req.socket?.remoteAddress;
  if (shouldTrustProxy(remoteAddress, trustProxyEnv)) {
    const forwardedHost = req.headers['x-forwarded-host'];
    if (typeof forwardedHost === 'string' && forwardedHost.trim()) {
      return forwardedHost.split(',')[0].trim().toLowerCase();
    }
  }
  const host = req.headers.host;
  return typeof host === 'string' && host.trim() ? host.trim().toLowerCase() : undefined;
}

export function isOriginAllowed(
  originHeader: string | undefined,
  options: {
    allowedOrigins: Set<string>;
    requestHost?: string;
    isProduction: boolean;
  }
): boolean {
  // Non-browser requests (health checks, server-to-server, Node Socket.IO clients) send no Origin
  if (!originHeader) return true;

  let parsed: URL;
  try {
    parsed = new URL(originHeader);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const normalizedOrigin = parsed.origin.toLowerCase();

  if (options.allowedOrigins.size > 0) {
    return options.allowedOrigins.has(normalizedOrigin);
  }

  // Same-origin requests are always permitted
  if (options.requestHost && parsed.host.toLowerCase() === options.requestHost.toLowerCase()) {
    return true;
  }

  // In local development, allow Vite dev server / LAN origins
  if (!options.isProduction && isPrivateDevHostname(parsed.hostname)) {
    return true;
  }

  return false;
}

export function buildContentSecurityPolicy(allowedOrigins: Set<string>): string {
  const connectSources = ["'self'", 'ws:', 'wss:'];
  for (const origin of allowedOrigins) {
    connectSources.push(origin);
  }

  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data:",
    `connect-src ${connectSources.join(' ')}`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

export class FixedWindowRateLimiter {
  private entries = new Map<string, { count: number; resetAt: number }>();
  private windowMs: number;
  private maxCount: number;

  constructor(windowMs: number, maxCount: number) {
    this.windowMs = windowMs;
    this.maxCount = maxCount;
  }

  public isLimited(key: string, now = Date.now()): boolean {
    const entry = this.entries.get(key);
    if (!entry || now >= entry.resetAt) {
      this.entries.set(key, { count: 1, resetAt: now + this.windowMs });
      return false;
    }
    entry.count += 1;
    return entry.count > this.maxCount;
  }

  public delete(key: string): void {
    this.entries.delete(key);
  }

  public prune(now = Date.now()): void {
    for (const [key, entry] of this.entries.entries()) {
      if (now >= entry.resetAt) {
        this.entries.delete(key);
      }
    }
  }

  public get size(): number {
    return this.entries.size;
  }
}
