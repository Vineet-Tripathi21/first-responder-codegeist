// Tiny unified-diff parser: which files changed and which new-file lines were added.

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function parseDiff(text, maxFiles = 300) {
  const files = [];
  let cur = null;
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0; // lines still expected in the current hunk (from its @@ header)

  for (const line of (text || '').split(/\r?\n/)) {
    if ((oldLeft > 0 || newLeft > 0) && cur) {
      // Inside a hunk every line is content, even "--- x" (a removed "-- x" line).
      if (line.startsWith('+')) {
        cur.added.set(newLine, line.slice(1));
        newLine += 1;
        newLeft -= 1;
      } else if (line.startsWith('-')) {
        cur.removed.push(line.slice(1));
        oldLeft -= 1;
      } else if (line.startsWith('\\')) {
        // "\ No newline at end of file"
      } else {
        newLine += 1;
        oldLeft -= 1;
        newLeft -= 1;
      }
      continue;
    }
    if (line.startsWith('diff --git ')) {
      if (files.length >= maxFiles) break;
      const m = line.match(/^diff --git a\/(.*?) b\/(.*)$/);
      cur = {
        path: m ? m[2] : '',
        oldPath: m ? m[1] : '',
        status: 'modified', // added | deleted | modified | renamed | binary
        added: new Map(), // new-file line number -> text
        removed: [],
      };
      files.push(cur);
      continue;
    }
    if (!cur) continue;
    if (line.startsWith('new file mode')) cur.status = 'added';
    else if (line.startsWith('deleted file mode')) cur.status = 'deleted';
    else if (line.startsWith('rename to ')) cur.status = 'renamed';
    else if (line.startsWith('Binary files')) cur.status = 'binary';
    else if (line.startsWith('@@')) {
      const m = line.match(HUNK);
      if (m) {
        oldLeft = m[2] !== undefined ? Number(m[2]) : 1;
        newLeft = m[4] !== undefined ? Number(m[4]) : 1;
        newLine = Number(m[3]);
      }
    }
  }
  return files;
}

export const additions = (f) => f.added.size;
export const deletions = (f) => f.removed.length;

// Compact view for the model: per file, the added lines with their new-file numbers.
export function summarize(files, maxChars = 12000) {
  const out = [];
  let used = 0;
  for (const f of files) {
    const header = `### ${f.path} (${f.status}, +${additions(f)} -${deletions(f)})`;
    out.push(header);
    used += header.length;
    for (const [n, text] of f.added) {
      const row = `${String(n).padStart(5)}+ ${text}`;
      if (used + row.length > maxChars) {
        out.push('... (diff truncated)');
        return { text: out.join('\n'), truncated: true };
      }
      out.push(row);
      used += row.length;
    }
    if (f.status === 'deleted') out.push(`      (file deleted, ${deletions(f)} lines removed)`);
  }
  return { text: out.join('\n'), truncated: false };
}
