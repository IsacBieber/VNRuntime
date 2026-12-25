import { Action } from './spec.mjs';
import { EngineError } from './machine.mjs';

const i32 = x => Number.isInteger(x) && x >= -2147483648 && x <= 2147483647;

// Only finite, pure rules can be used without the original interpreter.
// The Web player receives numbers and identifiers, never TJS or JS source.
export function checkedRules(data) {
  const seen = new Set();
  if (!Array.isArray(data) || data.length > 64) throw Error('Invalid rule list');
  return Object.freeze(
    data.map(({ id, from, values }) => {
      if (
        typeof id !== 'string' ||
        !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(id) ||
        seen.has(id) ||
        !i32(from) ||
        !Array.isArray(values) ||
        !values.length ||
        values.length > 1024 ||
        !i32(from + values.length - 1) ||
        !values.every(i32)
      )
        throw Error('Invalid rule ' + id);
      seen.add(id);
      return Object.freeze({ id, from, values: Object.freeze([...values]) });
    })
  );
}

// An effectful or asynchronous host must drive the raw REPLY/CANCEL_HOST API.
// In this adapter each input is a single transaction, even across chained calls.
export function withRules(machine, entries, invoke) {
  const rules = checkedRules(entries);
  if (!rules.length) return machine;
  const ids = new Map(rules.map((r, i) => [r.id, i]));
  return {
    get frame() {
      return machine.frame;
    },
    get backend() {
      return machine.backend;
    },
    get namespace() {
      return machine.namespace;
    },
    save() {
      return machine.save();
    },
    captureText() {
      return machine.captureText();
    },
    validateText(value) {
      return machine.validateText(value);
    },
    installText(value) {
      return machine.installText(value);
    },
    describeText(value) {
      return machine.describeText(value);
    },
    restore(data) {
      return machine.restore(data);
    },
    history() {
      return machine.history();
    },
    event(...args) {
      let f = machine.event(...args),
        budget = 32;
      try {
        while (f.phase === 'host') {
          if (!budget--) throw new EngineError('HOST_LIMIT', f.source, f.pc);
          const index = ids.get(f.host),
            rule = rules[index],
            n = f.arg - (rule?.from ?? 0);
          if (!rule || n < 0 || n >= rule.values.length) throw new EngineError('HOST_RANGE', f.source, f.pc);
          const expected = rule.values[n],
            actual = invoke ? invoke(index, f.arg) : expected;
          if (actual !== expected) throw new EngineError('HOST_RESULT', f.source, f.pc);
          f = machine.event(Action.REPLY, actual, f.token);
        }
        return f;
      } catch (e) {
        if (machine.frame.phase === 'host') machine.event(Action.CANCEL_HOST);
        throw e;
      }
    }
  };
}
