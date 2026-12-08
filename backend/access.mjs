import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const cookieName = '__Host-journal-session';
const lifetime = 12 * 60 * 60;
const windowSeconds = 15 * 60;
const maxAttempts = 5;
const digest = value => createHash('sha256').update(value).digest();

export function validPin(pin) {
  return typeof pin === 'string' && pin.length >= 8 && pin.length <= 256 && pin.trim().length >= 8;
}

function readCookie(request) {
  return request.headers.get('cookie')?.split(';')
    .map(value => value.trim()).find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
}

function sessionCookie(value = '', maxAge = value ? lifetime : 0) {
  return `${cookieName}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict${maxAge === null ? '' : `; Max-Age=${maxAge}`}`;
}

export function createAccess(pin, store, secret = randomBytes(32)) {
  const expected = digest(pin);
  const signingKey = createHmac('sha256', secret).update('journal-session-signing:' + pin).digest();
  const sign = token => createHmac('sha256', signingKey).update(token).digest();
  const fingerprint = token => digest(token).toString('hex');

  return {
    async unlock(input, remember = true) {
      const match = validPin(input) && timingSafeEqual(digest(input), expected);
      const nonce = match ? randomBytes(32).toString('base64url') : null;
      const token = nonce ? nonce + '.' + sign(nonce).toString('base64url') : null;
      const result = await store.issue(match, token ? fingerprint(token) : null);
      return result.status === 'unlocked' ? { ...result, cookie: sessionCookie(token, remember ? lifetime : null) } : result;
    },
    async verify(request) {
      const token = readCookie(request);
      if (!token || !/^[\w-]{43}\.[\w-]{43}$/.test(token)) return null;
      const [nonce, signature] = token.split('.');
      if (!timingSafeEqual(Buffer.from(signature, 'base64url'), sign(nonce))) return null;
      const hash = fingerprint(token);
      const expiresAt = await store.check(hash);
      return Number.isSafeInteger(expiresAt) && expiresAt > Date.now() ? { hash, expiresAt } : null;
    },
    async lock(session) {
      await store.lock(session.hash);
      return sessionCookie();
    },
    persistence(request, session, remember) {
      return sessionCookie(readCookie(request), remember ? Math.max(0, Math.floor((session.expiresAt - Date.now()) / 1000)) : null);
    },
  };
}

export function createLocalAccessStore() {
  const sessions = new Map();
  let end = 0;
  let failures = 0;
  return {
    async issue(match, hash) {
      const now = Date.now();
      if (end <= now) { end = now + windowSeconds * 1000; failures = 0; }
      if (failures >= maxAttempts) return { status: 'limited', retryAfter: Math.ceil((end - now) / 1000) };
      if (!match) { failures++; return { status: 'invalid' }; }
      for (const [old, expires] of sessions) if (expires <= now) sessions.delete(old);
      const expiresAt = now + lifetime * 1000;
      sessions.set(hash, expiresAt);
      failures = 0;
      end = 0;
      return { status: 'unlocked', expiresAt };
    },
    async check(hash) {
      const expiresAt = sessions.get(hash);
      return expiresAt > Date.now() ? expiresAt : null;
    },
    async lock(hash) { sessions.delete(hash); },
  };
}
