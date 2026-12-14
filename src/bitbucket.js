// The only Bitbucket calls this app makes. Reads, plus creating/updating its own comments.
// There is deliberately no merge, approve, decline, push or branch call anywhere in the app.
// The app's scopes back this up: Bitbucket lets read:pullrequest:bitbucket create and edit
// comments, while merge, approve, decline and request-changes need write:pullrequest:bitbucket,
// which this app does not request (see manifest.yml and test/scopes.test.js).
import api, { route } from '@forge/api';

export const MAX_DIFF_CHARS = 2_000_000;
const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };

async function bb(path, options = {}) {
  const res = await api.asApp().requestBitbucket(path, options);
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    throw new Error(`Bitbucket ${options.method || 'GET'} failed: ${res.status} ${body}`);
  }
  return res;
}

export async function getPullRequest(ws, repo, id) {
  const res = await bb(route`/2.0/repositories/${ws}/${repo}/pullrequests/${id}`, { headers: { Accept: 'application/json' } });
  return res.json();
}

export async function getDiff(ws, repo, id) {
  const res = await bb(route`/2.0/repositories/${ws}/${repo}/pullrequests/${id}/diff`, { headers: { Accept: 'text/plain' } });
  const text = await res.text();
  // Very large diffs are cut so a review stays within Forge's memory and time limits.
  return text.length > MAX_DIFF_CHARS ? { text: text.slice(0, MAX_DIFF_CHARS), cut: true } : { text, cut: false };
}

// Our own comments on this PR (Forge app users have type "app_user"), up to 3 pages.
export async function listOwnComments(ws, repo, id) {
  const out = [];
  let page = 1;
  while (page <= 3) {
    const res = await bb(route`/2.0/repositories/${ws}/${repo}/pullrequests/${id}/comments?pagelen=100&page=${page}`, {
      headers: { Accept: 'application/json' },
    });
    const data = await res.json();
    for (const c of data.values ?? []) {
      if (c?.user?.type === 'app_user' && !c.deleted) out.push(c);
    }
    if (!data.next) break;
    page += 1;
  }
  return out;
}

export async function postComment(ws, repo, id, raw, inline) {
  const body = { content: { raw } };
  if (inline) body.inline = { path: inline.path, to: inline.line };
  const res = await bb(route`/2.0/repositories/${ws}/${repo}/pullrequests/${id}/comments`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  });
  return res.json();
}

export async function updateComment(ws, repo, id, commentId, raw) {
  const res = await bb(route`/2.0/repositories/${ws}/${repo}/pullrequests/${id}/comments/${commentId}`, {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify({ content: { raw } }),
  });
  return res.json();
}
