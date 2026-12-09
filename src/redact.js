// Anything secret-shaped is replaced before it is posted to Bitbucket or logged.
const SECRET_PATTERNS =
  /(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9_-]{20,}|gsk_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|ATATT[A-Za-z0-9_\-=]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$))/g;

export function redact(text) {
  return text ? String(text).replace(SECRET_PATTERNS, '[REDACTED]') : text;
}

export function containsSecret(text) {
  return new RegExp(SECRET_PATTERNS.source).test(String(text ?? ''));
}
