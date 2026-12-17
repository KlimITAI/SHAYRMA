const SENSITIVE_PATTERNS = [
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /bot\d+:[A-Za-z0-9_-]{20,}/g,
  /f9LHodD[A-Za-z0-9_-]{20,}/g,
  /(https?:\/\/[^/\s]+)\/api\/webhooks\/(telegram|max)\/[^/\s?#]+/gi,
  /(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+(@)/gi,
  /((?:ADMIN_PASSCODE|SESSION_SECRET|TELEGRAM_BOT_TOKEN|MAX_BOT_TOKEN|BOT_WEBHOOK_SECRET|TELEGRAM_WEBHOOK_SECRET|MAX_WEBHOOK_SECRET|passcode|token|secret)\s*[=:]\s*["']?)[^\s"',}]+/gi,
];

/**
 * Redacts tokens, passcodes, webhook secrets, and DB credentials from logs and error snapshots.
 */
export function scrubSecrets(input, extraSecrets = []) {
  let text =
    input instanceof Error
      ? `${input.message}${input.stack ? `\n${input.stack}` : ''}`
      : typeof input === 'string'
        ? input
        : JSON.stringify(input ?? '');

  for (const secret of extraSecrets) {
    const clean = String(secret || '').trim();
    if (clean.length >= 6) {
      text = text.split(clean).join('[REDACTED]');
    }
  }

  text = text.replace(SENSITIVE_PATTERNS[0], 'Bearer [REDACTED]');
  text = text.replace(SENSITIVE_PATTERNS[1], 'bot[REDACTED]');
  text = text.replace(SENSITIVE_PATTERNS[2], '[REDACTED_MAX_TOKEN]');
  text = text.replace(SENSITIVE_PATTERNS[3], '$1/api/webhooks/$2/[REDACTED]');
  text = text.replace(SENSITIVE_PATTERNS[4], '$1[REDACTED]$2');
  text = text.replace(SENSITIVE_PATTERNS[5], '$1[REDACTED]');
  return text;
}

export function extractConfiguredSecrets(config = {}) {
  return [
    config.telegramBotToken,
    config.maxBotToken,
    config.sessionSecret,
    config.adminPasscode,
    config.botWebhookSecret,
    config.telegramWebhookSecret,
    config.maxWebhookSecret,
  ].filter((v) => typeof v === 'string' && v.length >= 6);
}
