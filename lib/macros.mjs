import { problem } from './ir.mjs';

// Static, chapter-local KAG macros. Expansion substitutes parsed attribute
// values, never script text. A parameter cannot inject tags or new attributes.
const key = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
export function* expandKAG(tokens, builtins) {
  const macros = new Map();
  let open = null,
    started = false,
    remaining = 65536,
    characters = 8 * 1024 * 1024;
  const chain = new Set();
  function* emit(token) {
    const { type, at, a } = token;
    const macro = macros.get(type);
    if (!macro) {
      yield token;
      return;
    }
    if (chain.has(type) || chain.size >= 16) problem(at, '宏递归或嵌套过深 ' + type);
    for (const k of Object.keys(a)) if (!macro.keys.has(k)) problem(at, '宏 ' + type + ' 未声明参数 ' + k);
    chain.add(type);
    for (const original of macro.body) {
      const where = at + ' → ' + original.at;
      if (--remaining < 0) problem(at, '宏展开数量超限');
      const args = Object.create(null);
      characters -= where.length + (original.value?.length ?? 0);
      for (const [name, item] of original.args) {
        let val = item;
        if (typeof item !== 'string') {
          val = a[item.key] ?? item.fallback;
          if (val === undefined) problem(where, '宏缺少参数 ' + item.key);
        }
        characters -= name.length + val.length;
        args[name] = val;
      }
      if (characters < 0) problem(at, '宏展开内容超限');
      yield* emit({ type: original.type, at: where, value: original.value, a: args });
    }
    chain.delete(type);
  }
  for (const t of tokens) {
    if (t.type === 'macro') {
      const name = t.a.name?.toLowerCase();
      if (
        started ||
        open ||
        !name ||
        !key.test(name) ||
        Object.keys(t.a).length !== 1 ||
        Object.hasOwn(builtins, name) ||
        ['macro', 'endmacro'].includes(name) ||
        macros.has(name)
      )
        problem(t.at, '宏须在章首定义，名称不得重复或覆盖内置标签');
      open = { name, at: t.at, body: [], keys: new Set() };
    } else if (t.type === 'endmacro') {
      if (!open || Object.keys(t.a).length || !open.body.length) problem(t.at, '宏为空或没有配对的定义');
      macros.set(open.name, open);
      open = null;
    } else if (open) {
      if (t.type === '*') problem(t.at, '静态宏中不能定义跳转标签');
      const args = Object.entries(t.a || {}).map(([k, v]) => {
        if (!v.startsWith('%')) return [k, v];
        if (v.startsWith('%%')) return [k, v.slice(1)];
        const split = v.indexOf('|');
        const name = v.slice(1, split < 0 ? undefined : split).toLowerCase();
        if (!key.test(name)) problem(t.at, '宏参数格式应为 %参数 或 %参数|默认值');
        open.keys.add(name);
        return [k, { key: name, fallback: split < 0 ? undefined : v.slice(split + 1) }];
      });
      open.body.push({ type: t.type, at: t.at, value: t.value, args });
    } else {
      started = true;
      yield* emit(t);
    }
  }
  if (open) problem(open.at, '宏缺少 endmacro');
}
