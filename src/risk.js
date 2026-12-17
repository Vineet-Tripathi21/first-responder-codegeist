// Deterministic risk rules. They run before the model and can only raise risk.
import { additions, deletions } from './diffparse.js';

export const LEVELS = ['low', 'medium', 'high'];

const PATH_RULES = [
  [/^\.github\/workflows\//, 'high', 'CI workflow changed: can alter what runs with repository secrets'],
  [/(^|\/)bitbucket-pipelines\.ya?ml$/, 'high', 'Bitbucket Pipelines config changed: can alter what runs with repository secrets'],
  [/(^|\/)(auth|security|permissions?|crypto)(\/|\.|_)/i, 'high', 'security-sensitive module'],
  [/(^|\/)migrations?\//, 'high', 'database migration'],
  [/(^|\/)\.env($|\.)/, 'high', 'environment file committed'],
  [/(^|\/)(Dockerfile|docker-compose\.ya?ml)$/, 'medium', 'container/runtime config'],
  [/(^|\/)(requirements[^/]*\.txt|pyproject\.toml|package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|uv\.lock|go\.mod|Cargo\.toml|pom\.xml|build\.gradle(\.kts)?)$/, 'medium', 'dependency change'],
  [/(^|\/)(CODEOWNERS|\.first-responder\.ya?ml)$/, 'medium', 'review/ownership config changed'],
];

const LINE_RULES = [
  [/(AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[A-Za-z0-9-]{10,}|sk-[A-Za-z0-9_-]{20,}|ATATT[A-Za-z0-9_\-=]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/, 'high', 'possible secret committed'],
  [/(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*['"][^'"\s]{4,}['"]/i, 'high', 'hardcoded credential'],
  [/subprocess\.[a-z_]+\(.*shell\s*=\s*True/, 'high', 'shell=True subprocess'],
  [/child_process|\bexecSync\s*\(|\bspawnSync\s*\(/, 'medium', 'spawns a shell/process'],
  [/verify\s*=\s*False|rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED/, 'high', 'TLS verification disabled'],
  [/\b(eval|exec)\s*\(|new Function\s*\(/, 'medium', 'dynamic code execution'],
  [/\bpickle\.loads?\(|yaml\.load\((?![^)]*SafeLoader)/, 'medium', 'unsafe deserialization'],
  [/dangerouslySetInnerHTML|\.innerHTML\s*=/, 'medium', 'raw HTML injection point (XSS risk)'],
  [/(SELECT|INSERT|UPDATE|DELETE)\b[^;'"`]*['"`]\s*\+|\$\{[^}]+\}[^`]*\b(WHERE|VALUES)\b/i, 'medium', 'SQL built by string concatenation'],
  [/(curl|wget)\s[^|\n]*\|\s*(sudo\s+)?(ba|z)?sh\b/, 'high', 'downloads a script and pipes it into a shell'],
  [/\b(test|tests|lint|check|pytest|jest|vitest)\b[^\n]*\|\|\s*(true|exit 0)\b/, 'high', 'failures of tests/checks are ignored'],
  [/\b(TODO|FIXME|XXX)\b/, 'low', 'unresolved TODO/FIXME'],
];

// A guide called security.md or auth.md is documentation, not a security-sensitive module.
const PROSE = /\.(md|markdown|txt|rst|adoc)$/i;
const MODULE_ONLY = new Set(['security-sensitive module']);

const TEST_PATH = /(^|\/)(tests?|__tests__|spec)\/|(^|\/)test_[^/]*\.py$|\.(test|spec)\.[jt]sx?$/;
const ASSERTION = /^\s*(assert\b|expect\(|assert\.|self\.assert)/;

export function assess(files) {
  const out = [];
  for (const f of files) {
    for (const [rx, level, message] of PATH_RULES) {
      if (rx.test(f.path) && !(MODULE_ONLY.has(message) && PROSE.test(f.path))) out.push({ level, rule: 'path', path: f.path, line: null, message });
    }
    if (TEST_PATH.test(f.path)) {
      if (f.status === 'deleted') {
        out.push({ level: 'high', rule: 'deleted_test', path: f.path, line: null, message: 'test file deleted' });
      } else {
        const removed = f.removed.filter((r) => ASSERTION.test(r)).length;
        const added = [...f.added.values()].filter((a) => ASSERTION.test(a)).length;
        if (removed > added) {
          out.push({ level: 'medium', rule: 'weakened_tests', path: f.path, line: null, message: `${removed - added} assertion(s) removed` });
        }
      }
    }
    if (f.status === 'binary') out.push({ level: 'medium', rule: 'binary', path: f.path, line: null, message: 'binary file changed' });
    for (const [n, text] of f.added) {
      for (const [rx, level, message] of LINE_RULES) {
        if (rx.test(text)) out.push({ level, rule: 'line', path: f.path, line: n, message });
      }
    }
  }
  const total = files.reduce((s, f) => s + additions(f) + deletions(f), 0);
  if (total > 800) out.push({ level: 'medium', rule: 'size', path: '*', line: null, message: `large change (${total} lines)` });
  return out;
}

export function maxLevel(...levels) {
  const known = levels.filter((l) => LEVELS.includes(l));
  return known.length ? known.reduce((a, b) => (LEVELS.indexOf(b) > LEVELS.indexOf(a) ? b : a)) : 'low';
}
