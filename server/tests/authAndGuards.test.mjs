import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyTelegramInitData, verifyMaxInitData } from '../src/auth/platformVerify.mjs';
import { signSessionToken, verifySessionToken } from '../src/auth/session.mjs';

function buildSignedInitData(botToken, userObj, authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams();
  params.set('auth_date', String(authDate));
  params.set('query_id', 'AAHdF6IQAAAAAN0XohDhrOrc');
  params.set('user', JSON.stringify(userObj));

  const sorted = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(sorted).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

describe('Telegram & MAX initData verification and HMAC session tokens', () => {
  it('verifies valid Telegram initData and rejects tampered hash', () => {
    const token = '123456:TEST_TG_TOKEN';
    const raw = buildSignedInitData(token, { id: 901234, first_name: 'Клим', username: 'klim' });
    const parsed = verifyTelegramInitData(raw, token);
    assert.equal(parsed.platformUserId, '901234');
    assert.equal(parsed.firstName, 'Клим');
    assert.equal(parsed.username, 'klim');

    const tampered = raw.replace('901234', '901235');
    assert.throws(() => verifyTelegramInitData(tampered, token), /Invalid initData signature/i);
  });

  it('verifies valid MAX initData and rejects expired auth_date', () => {
    const token = 'MAX_SECRET_TOKEN';
    const raw = buildSignedInitData(token, { id: 554433, first_name: 'Мария', username: 'maria' });
    const parsed = verifyMaxInitData(raw, token);
    assert.equal(parsed.platformUserId, '554433');
    assert.equal(parsed.firstName, 'Мария');

    const encodedOnce = encodeURIComponent(raw);
    const parsedEncoded = verifyMaxInitData(encodedOnce, token);
    assert.equal(parsedEncoded.platformUserId, '554433');
    assert.equal(parsedEncoded.firstName, 'Мария');

    const stale = buildSignedInitData(token, { id: 554433, first_name: 'Мария' }, 1000);
    assert.throws(() => verifyMaxInitData(stale, token), /expired/i);
  });

  it('signs and verifies server session tokens and rejects tampered payloads', () => {
    const secret = 'super-secret-key';
    const token = signSessionToken({ userId: 7, platform: 'telegram', platformUserId: '99' }, secret);
    const payload = verifySessionToken(token, secret);
    assert.equal(payload.userId, 7);
    assert.equal(payload.platform, 'telegram');
    assert.equal(payload.platformUserId, '99');

    const [encodedBody, sig] = token.split('.');
    const forgedBody = Buffer.from(JSON.stringify({ userId: 1, platform: 'telegram', platformUserId: '1', exp: payload.exp })).toString('base64url');
    assert.throws(() => verifySessionToken(`${forgedBody}.${sig}`, secret), /Invalid session/i);
    assert.throws(() => verifySessionToken(`${encodedBody}.bad_sig`, secret), /Invalid session/i);
  });
});
