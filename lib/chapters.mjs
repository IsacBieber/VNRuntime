import { Builder, identifier, problem } from './ir.mjs';
import { Op } from './spec.mjs';
import { lowerBGI } from './bgi.mjs';
import { lowerKAG } from './kag.mjs';

// Extensibility is a compiler capability supplied by trusted application code.
// Scene data may name a frontend but cannot import a module or run JS.
export function compileChapters({ entry, chapters }, config, extensions = new Map()) {
  const registry = new Map([
    ['kag', lowerKAG],
    ['bgi', lowerBGI]
  ]);
  for (const [id, fn] of extensions) {
    identifier(id, 'adapter');
    if (registry.has(id) || typeof fn !== 'function') problem(id, '无效或重复的编译器');
    registry.set(id, fn);
  }
  if (!Array.isArray(chapters) || !chapters.length || chapters.length > 4096)
    problem('chapters', '章节数量需要在 1 至 4096 之间');
  const ids = new Map();
  for (const ch of chapters) {
    const id = identifier(ch?.id, 'chapter');
    if (ids.has(id)) problem(id, '重复章节');
    if (!registry.has(ch.language)) problem(id, '未注册的脚本语言 ' + String(ch.language));
    ids.set(id, ch);
  }
  if (!ids.has(entry)) problem('entry', '找不到入口章节 ' + String(entry));
  // Give manifests with different ordering the same compiled fingerprint.
  const order = [entry, ...[...ids.keys()].filter(id => id !== entry).sort()];
  const b = new Builder(config.namespace, config);
  const mapping = [];
  for (const id of order) {
    const ch = ids.get(id),
      begin = b.code.length;
    b.chapter = id;
    b.mark(id, b.address(id, ''));
    registry.get(ch.language)(b, ch.source, id);
    if (begin === b.code.length) problem(id, '章节为空');
    // Prevent accidental fall-through into the next, independent file.
    if (b.code.at(-1)[0] !== Op.END || b.lastLabel === b.code.length) b.emit(id, Op.END);
    mapping.push({ id, language: ch.language, begin, end: b.code.length });
  }
  return { ...b.finish(), chapters: mapping };
}
