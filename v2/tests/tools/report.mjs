/** A test report that says only what needs doing: each failure with where and why, then the counts and what was slow. */
import { relative } from 'node:path';

const where = (d) => (d.file ? `${relative(process.cwd(), d.file.startsWith('file:') ? new URL(d.file) : d.file).replaceAll('\\', '/')}:${d.line}` : '');

/** The message, and the first frames of the stack that are in this project. */
function why(error) {
  const e = error?.cause ?? error;
  const text = String(e?.message ?? e).split('\n').slice(0, 14).join('\n    ');
  const frames = String(e?.stack ?? '').split('\n').filter((l) => /\/(src|tests)\//.test(l.replaceAll('\\', '/')) && !l.includes('tests/tools/report')).slice(0, 4).map((l) => l.trim().replace(/file:\/\/\/.*?\/v2\//, ''));
  return [`    ${text}`, ...frames.map((f) => `      ${f}`)].join('\n');
}

export default async function* report(source) {
  let passed = 0, failed = 0, skipped = 0;
  const slow = [], began = Date.now();
  for await (const { type, data } of source) {
    if (type !== 'test:pass' && type !== 'test:fail') continue;
    // a file is reported as a test that holds the others: only its own failure to load says anything
    const holder = /\.(m?js)$/.test(data.name);
    if (data.skip) { skipped++; continue; }
    if (type === 'test:pass') { if (!holder) { passed++; slow.push([data.details.duration_ms, data.name, where(data)]); } continue; }
    if (data.details?.error?.failureType === 'subtestsFailed') continue;
    failed++;
    yield `\nFAIL  ${data.name}\n  ${where(data)}\n${why(data.details.error)}\n`;
  }
  slow.sort((a, b) => b[0] - a[0]);
  yield `\n${passed} passed, ${failed} failed${skipped ? `, ${skipped} skipped` : ''} in ${((Date.now() - began) / 1000).toFixed(0)} s\n`;
  yield `slowest: ${slow.slice(0, 5).map(([ms, name, at]) => `${(ms / 1000).toFixed(1)} s ${name.slice(0, 60)} (${at})`).join('\n         ')}\n`;
}
