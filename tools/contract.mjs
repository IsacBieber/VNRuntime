import { schema } from '../lib/spec.mjs';
import fs from 'node:fs';
const header = new URL('../core/contract.h', import.meta.url);
const text =
  '// Generated from lib/spec.mjs. Run node tools/contract.mjs.\n#pragma once\n' +
  Object.entries(schema)
    .map(
      ([group, d]) =>
        'namespace ' +
        group +
        ' {\n' +
        Object.entries(d)
          .map(([k, v]) => 'constexpr unsigned ' + k + ' = ' + v + 'u;')
          .join('\n') +
        '\n}\n'
    )
    .join('');
if (process.argv.includes('--check')) {
  if (fs.readFileSync(header, 'utf8').replaceAll('\r\n', '\n') !== text) throw Error('ABI header differs');
} else fs.writeFileSync(header, text);
