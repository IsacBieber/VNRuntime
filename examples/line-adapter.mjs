// Example of a trusted third-party compiler plugin. There is no change to
// vncore, the save format, the Android bridge or the renderer. TSV rows are
// speaker<TAB>body. This tiny language is for dialogue, without expressions.
import { Op } from '../lib/spec.mjs';
import { problem } from '../lib/ir.mjs';

export function lowerLines(builder, text, file) {
  for (const [i, row] of text.split(/\r?\n/).entries()) {
    if (!row || row.startsWith('#')) continue;
    const fields = row.split('\t'),
      at = file + ':' + (i + 1);
    if (fields.length !== 2) problem(at, '一行需要姓名和台词两列');
    builder.say(at, fields[0], fields[1]);
  }
  builder.emit(file, Op.RETURN);
}
