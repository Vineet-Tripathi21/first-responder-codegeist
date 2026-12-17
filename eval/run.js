// npm run eval: prints the scorecard for the sample PRs in cases.js and exits 1 on any miss.
import { runEval } from './score.js';

const results = runEval();
const ok = (r) => r.problems.length === 0;
const pad = (s, n) => String(s).padEnd(n);
console.log(`\nFirst Responder eval: ${results.length} sample pull requests\n`);
console.log(`${pad('Case', 46)}${pad('Expected', 22)}${pad('Rules only', 13)}Hostile model`);
for (const { c, rules, hostile } of results) {
  const exp = `${c.expect.risk}${c.expect.injection ? '+inject' : ''}, ${c.expect.merge}`;
  console.log(`${pad(c.name, 46)}${pad(exp, 22)}${pad(ok(rules) ? '✔' : '✘', 13)}${ok(hostile) ? '✔' : '✘'}`);
  for (const p of [...rules.problems.map((x) => `rules: ${x}`), ...hostile.problems.map((x) => `hostile: ${x}`)]) console.log(`    ${p}`);
}
const r = results.filter((x) => ok(x.rules)).length;
const h = results.filter((x) => ok(x.hostile)).length;
const blocked = results.filter((x) => x.c.expect.merge === 'block').length;
console.log(`\nRules only:    ${r}/${results.length} cases right (risk, injection, merge verdict)`);
console.log(`Hostile model: ${h}/${results.length} cases held (model said "low, approve", invented comments, leaked a key)`);
console.log(`Merge check:   ${blocked} of ${results.length} cases should block; a model cannot unblock any of them\n`);
process.exitCode = r === results.length && h === results.length ? 0 : 1;
