import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// The "it can only comment" guarantee, checked on the source and manifest themselves.
test('manifest has no write scope for pull requests or repositories', () => {
  const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  const scopes = [...manifest.matchAll(/^\s+- ([a-z:-]+:bitbucket|storage:app)\s*$/gm)].map((m) => m[1]);
  assert.deepEqual(scopes.sort(), ['read:pullrequest:bitbucket', 'read:repository:bitbucket', 'storage:app']);
  assert.ok(!/write:|admin:|external:|fetch:/.test(manifest.split('permissions:')[1]));
});

test('no merge, approve, decline or push call anywhere in the source', () => {
  const dir = new URL('../src/', import.meta.url);
  const files = readdirSync(dir, { recursive: true }).filter((f) => /\.jsx?$/.test(f));
  for (const f of files) {
    const code = readFileSync(new URL(f, dir), 'utf8');
    assert.ok(!/\/(merge|approve|decline|request-changes)\b`|\/refs\/|\/src\b`/.test(code), `${f} calls a forbidden endpoint`);
    for (const m of code.matchAll(/method:\s*'(\w+)'/g)) assert.ok(['POST', 'PUT'].includes(m[1]), `${f} uses ${m[1]}`);
  }
  const bb = readFileSync(new URL('bitbucket.js', dir), 'utf8');
  assert.equal([...bb.matchAll(/method:\s*'(POST|PUT)'/g)].length, 2); // create comment, edit own comment
  assert.equal([...bb.matchAll(/route`[^`]*`/g)].filter((m) => !/\/comments/.test(m[0]) && /method/.test(bb.slice(m.index, m.index + 120))).length, 0);
});
