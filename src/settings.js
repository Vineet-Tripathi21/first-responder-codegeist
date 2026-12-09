// Workspace settings: pure helpers (no I/O) so they can be unit-tested.

export const BLOCK_ON = {
  injection: 'Possible prompt injection only',
  high: 'High risk or possible prompt injection',
  medium: 'Medium risk or higher, or possible prompt injection',
};

export const AI_MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-5'];

export const DEFAULT_SETTINGS = {
  paused: false,
  aiEnabled: true,
  aiModel: 'claude-haiku-5-5',
  dailyAiReviews: 100,
  blockOn: 'high',
  ignorePaths: [],
};

const MAX_IGNORES = 30;

// Accepts anything (stored value or form input) and returns safe, complete settings.
export function normalizeSettings(input = {}) {
  const s = input && typeof input === 'object' ? input : {};
  const daily = Number.parseInt(s.dailyAiReviews, 10);
  const ignores = (Array.isArray(s.ignorePaths) ? s.ignorePaths : String(s.ignorePaths ?? '').split(/\r?\n|,/))
    .map((p) => String(p).trim())
    .filter((p) => p && p.length <= 200)
    .slice(0, MAX_IGNORES);
  return {
    paused: Boolean(s.paused),
    aiEnabled: s.aiEnabled === undefined ? DEFAULT_SETTINGS.aiEnabled : Boolean(s.aiEnabled),
    aiModel: AI_MODELS.includes(s.aiModel) ? s.aiModel : DEFAULT_SETTINGS.aiModel,
    dailyAiReviews: Number.isInteger(daily) ? Math.min(Math.max(daily, 0), 1000) : DEFAULT_SETTINGS.dailyAiReviews,
    blockOn: Object.hasOwn(BLOCK_ON, s.blockOn) ? s.blockOn : DEFAULT_SETTINGS.blockOn,
    ignorePaths: [...new Set(ignores)],
  };
}

// Simple globs: "**" any path, "*" anything except "/", "?" one character.
// A pattern without "/" matches the file name in any folder (like .gitignore).
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      re += '.*';
      i += 1;
      if (glob[i + 1] === '/') i += 1;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  const anchored = glob.includes('/') ? `^${re.replace(/^\//, '')}$` : `(^|/)${re}$`;
  return new RegExp(anchored);
}

export function isIgnored(path, globs = []) {
  return globs.some((g) => globToRegExp(g).test(path));
}
