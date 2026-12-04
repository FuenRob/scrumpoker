import assert from 'node:assert/strict';
import {
  FixedWindowRateLimiter,
  buildContentSecurityPolicy,
  getClientIp,
  getEffectiveHost,
  isOriginAllowed,
  parseAllowedOrigins,
} from '../../server/security.ts';

console.log('--- Testing Server Security Helpers ---');

// 1. parseAllowedOrigins filters malformed & unsafe schemes
const parsed = parseAllowedOrigins(
  'https://poker.example.com/, http://localhost:5173, javascript:alert(1), not-a-url',
);
assert.equal(parsed.size, 2);
assert.ok(parsed.has('https://poker.example.com'));
assert.ok(parsed.has('http://localhost:5173'));
console.log('✓ parseAllowedOrigins sanitizes and normalizes origins');

// 2. isOriginAllowed in production without ALLOWED_ORIGINS: strict same-origin only
const emptyOrigins = new Set();
assert.equal(
  isOriginAllowed('https://poker.example.com', {
    allowedOrigins: emptyOrigins,
    requestHost: 'poker.example.com',
    isProduction: true,
  }),
  true,
);
assert.equal(
  isOriginAllowed('https://evil.example', {
    allowedOrigins: emptyOrigins,
    requestHost: 'poker.example.com',
    isProduction: true,
  }),
  false,
);
assert.equal(
  isOriginAllowed('http://localhost:5173', {
    allowedOrigins: emptyOrigins,
    requestHost: 'poker.example.com',
    isProduction: true,
  }),
  false,
);
assert.equal(
  isOriginAllowed(undefined, {
    allowedOrigins: emptyOrigins,
    requestHost: 'poker.example.com',
    isProduction: true,
  }),
  true,
);
console.log('✓ Production same-origin policy rejects cross-origin handshakes');

// 3. isOriginAllowed in development allows localhost/LAN but rejects external evil origins
assert.equal(
  isOriginAllowed('http://localhost:5173', {
    allowedOrigins: emptyOrigins,
    requestHost: 'localhost:3001',
    isProduction: false,
  }),
  true,
);
assert.equal(
  isOriginAllowed('http://192.168.1.50:5173', {
    allowedOrigins: emptyOrigins,
    requestHost: '192.168.1.50:3001',
    isProduction: false,
  }),
  true,
);
assert.equal(
  isOriginAllowed('https://evil.example', {
    allowedOrigins: emptyOrigins,
    requestHost: 'localhost:3001',
    isProduction: false,
  }),
  false,
);
console.log('✓ Development origin policy permits LAN/localhost and blocks external origins');

// 4. Explicit ALLOWED_ORIGINS allowlist overrides defaults
assert.equal(
  isOriginAllowed('https://poker.example.com', {
    allowedOrigins: parsed,
    requestHost: 'api.example.com',
    isProduction: true,
  }),
  true,
);
assert.equal(
  isOriginAllowed('https://other.example.com', {
    allowedOrigins: parsed,
    requestHost: 'other.example.com',
    isProduction: true,
  }),
  false,
);
console.log('✓ Explicit ALLOWED_ORIGINS allowlist enforced strictly');

// 5. getClientIp prevents X-Forwarded-For spoofing
const untrustedReq = {
  headers: { 'x-forwarded-for': '1.2.3.4' },
  socket: { remoteAddress: '203.0.113.10' },
};
assert.equal(getClientIp(untrustedReq), '203.0.113.10');

const nginxReqWithSpoof = {
  headers: { 'x-forwarded-for': '1.2.3.4, 198.51.100.42' },
  socket: { remoteAddress: '127.0.0.1' },
};
assert.equal(getClientIp(nginxReqWithSpoof), '198.51.100.42');
assert.equal(getClientIp(nginxReqWithSpoof, 'false'), '127.0.0.1');

const forwardedHostReq = {
  headers: { host: '127.0.0.1:3001', 'x-forwarded-host': 'poker.example.com' },
  socket: { remoteAddress: '127.0.0.1' },
};
assert.equal(getEffectiveHost(forwardedHostReq), 'poker.example.com');
assert.equal(getEffectiveHost(forwardedHostReq, 'false'), '127.0.0.1:3001');
console.log('✓ Trusted proxy IP and host resolution blocks header spoofing');

// 6. FixedWindowRateLimiter enforces cap, resets after window, and prunes stale entries
const limiter = new FixedWindowRateLimiter(1000, 2);
assert.equal(limiter.isLimited('ip-1', 100), false);
assert.equal(limiter.isLimited('ip-1', 200), false);
assert.equal(limiter.isLimited('ip-1', 300), true);
assert.equal(limiter.isLimited('ip-1', 1100), false);
limiter.prune(2500);
assert.equal(limiter.size, 0);
console.log('✓ FixedWindowRateLimiter enforces limits and prunes expired keys');

// 7. CSP forbids unsafe-inline scripts and framing
const csp = buildContentSecurityPolicy(parsed);
assert.ok(csp.includes("script-src 'self'"));
assert.ok(!csp.includes("script-src 'self' 'unsafe-inline'"));
assert.ok(csp.includes("frame-ancestors 'none'"));
console.log('✓ CSP policy enforces script-src self and frame-ancestors none');

console.log('--- ALL SERVER SECURITY TESTS PASSED! ---');
