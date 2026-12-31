// Isolated test runner for the from-scratch domain modules.
// Run with: npm test
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const files = readdirSync('tests')
  .filter((name) => /^rebuild.*\.check\.mjs$/.test(name))
  .sort();

if (files.length === 0) {
  console.error('No rebuild checks were discovered.');
  process.exit(1);
}

let failed = 0;
for (const file of files) {
  const path = \`tests/\${file}\`;
  const result = spawnSync(process.execPath, ['--experimental-strip-types', path], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output = \`\${result.stdout ?? ''}\${result.stderr ?? ''}\`.trim();
  if (result.status === 0) {
    console.log(\`PASS \${path}\`);
    if (output) console.log(output);
  } else {
    failed += 1;
    console.error(\`FAIL \${path}\`);
    if (output) console.error(output);
  }
}

console.log(\`\\n\${files.length - failed}/\${files.length} rebuild checks passed.\`);
process.exit(failed === 0 ? 0 : 1);
