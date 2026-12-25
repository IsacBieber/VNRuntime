import { createSession, scopeOf, check } from './shared/runtime.mjs';
import { progress } from './shared/progress.mjs';
import { Action } from './spec.mjs';

export const stable = f => f.phase === 'text' || f.phase === 'choice';
export function manifest(id, edition, adapter, digest) {
  return {
    v: 1,
    gameId: id,
    edition,
    adapter,
    story: digest,
    engine: 'vncore1',
    saveFormat: 'snap1',
    requires: ['newGame', 'advance', 'choose', 'checkpoint', 'continue']
  };
}

// Two generations per named slot. The active value is changed by exactly one
// storage write, only after the last intact generation has been preserved.
export function player(vm, game, storage, { seed = 42, now = () => Date.now() } = {}) {
  const scope = scopeOf(game),
    bytes = vm.backend.saveBytes;
  let active = false,
    closed = false,
    running = false,
    recovered = false,
    last = 0;
  const location = k => {
    check(/^(resume|quick|incoming|[1-9][0-9]?)$/.test(k), 'BAD_SLOT');
    return scope + ':' + k;
  };
  // Successful validations are tied to the exact immutable serialized string
  // and this one instance. A changed byte or a different program is a miss.
  const known = new Map();
  const inspect = (raw, deep = true) => {
    if (typeof raw !== 'string' || raw.length > bytes * 3 + 2048) return null;
    if (known.has(raw)) return known.get(raw);
    let record;
    try {
      record = JSON.parse(raw);
      const v = record.value;
      if (
        record.v !== 1 ||
        record.scope !== scope ||
        v?.v !== 1 ||
        typeof v.raw !== 'string' ||
        typeof v.caption !== 'string' ||
        !Number.isSafeInteger(v.time) ||
        v.time < 0 ||
        v.time > 8640000000000000
      )
        return null;
      if (deep) {
        if (vm.validateText(v.raw) !== 0) return null;
        if (known.size >= 16) known.delete(known.keys().next().value);
        known.set(raw, v);
      }
      return v;
    } catch {
      return null;
    }
  };
  function info(key) {
    const k = location(key);
    try {
      const raw = storage.getItem(k),
        latest = inspect(raw);
      if (latest) return { caption: latest.caption, time: latest.time, backup: false };
      const old = inspect(storage.getItem(k + ':prev'));
      if (old) return { caption: old.caption, time: old.time, backup: true };
      return raw === null ? null : { error: 'BAD_SNAPSHOT' };
    } catch {
      return { error: 'NO_STORAGE' };
    }
  }
  function commit(k, record) {
    const current = storage.getItem(k);
    check(inspect(record), 'BAD_SNAPSHOT');
    if (current === record) return;
    if (inspect(current)) storage.setItem(k + ':prev', current);
    storage.setItem(k, record);
  }
  function capture() {
    const f = vm.frame;
    if (!stable(f)) return null;
    return { v: 1, time: now(), caption: (f.text || f.choices[0] || '').slice(0, 100), raw: vm.captureText() };
  }
  function exportCurrent() {
    check(active && !closed && !running, 'INACTIVE');
    const value = capture();
    check(value, 'UNSAFE');
    const record = JSON.stringify({ v: 1, scope, value });
    check(inspect(record), 'BAD_SNAPSHOT');
    return record;
  }
  function preview(record) {
    check(typeof record === 'string' && record.length <= bytes * 3 + 2048, 'BAD_SNAPSHOT');
    let header;
    try {
      header = JSON.parse(record);
    } catch {
      check(false, 'BAD_SNAPSHOT');
    }
    check(header?.v === 1 && header.scope === scope, 'INCOMPATIBLE_SAVE');
    const value = inspect(record);
    check(value, 'BAD_SNAPSHOT');
    return { time: value.time, caption: vm.describeText(value.raw) };
  }
  function channel(key, previous = false) {
    const k = location(key);
    return progress(
      game,
      {
        get: () => storage.getItem(previous ? k + ':prev' : k),
        put: (_, record) => commit(k, record)
      },
      {
        capture,
        install(value) {
          check(
            value.v === 1 && typeof value.raw === 'string' && value.raw.length <= bytes * 2,
            'BAD_SNAPSHOT'
          );
          vm.installText(value.raw);
        }
      }
    );
  }
  async function restore(key) {
    const k = location(key);
    const raw = storage.getItem(k);
    // install performs a full validation and returns the original fault code.
    if (inspect(raw, false)) {
      try {
        await channel(key).restore();
        return;
      } catch (e) {
        if (!inspect(storage.getItem(k + ':prev'))) throw e;
      }
    }
    if (inspect(storage.getItem(k + ':prev'))) {
      await channel(key, true).restore();
      recovered = true;
      return;
    }
    check(raw != null, 'NO_SAVE');
    check(false, 'BAD_SNAPSHOT');
  }
  const adapter = {
    descriptor: { v: 1, id: game.adapter, engine: game.engine, provides: [...game.requires] },
    scope,
    open() {
      active = true;
    },
    setActive(v) {
      active = v;
    },
    close() {
      active = false;
      closed = true;
    },
    frame() {
      const f = vm.frame;
      return {
        phase: ['timer', 'host'].includes(f.phase) ? 'busy' : f.phase,
        choices: f.choices.map((_, i) => 'o' + i)
      };
    },
    input({ op, choice }) {
      if (op === 'newGame') vm.event(Action.START, seed);
      else if (op === 'advance') vm.event(Action.NEXT);
      else vm.event(Action.PICK, Number(choice.slice(1)));
    },
    checkpoint(reason) {
      return channel('resume').checkpoint(reason);
    },
    restore() {
      return restore('resume');
    }
  };
  const session = createSession(game, adapter);
  async function dispatch(op, value = 0, expected = vm.frame.token) {
    check(!closed, 'CLOSED');
    check(!running, 'BUSY');
    check(expected === vm.frame.token, 'STALE');
    running = true;
    recovered = false;
    try {
      const f = vm.frame;
      if (op === 'import') {
        check(active, 'INACTIVE');
        check(stable(f) || f.phase === 'title' || f.phase === 'end', 'UNSAFE');
        const trusted = preview(value),
          raw = inspect(value).raw;
        // Never accept a destination slot or preview text supplied by the file.
        const record = JSON.stringify({ v: 1, scope, value: { v: 1, ...trusted, raw } });
        try {
          commit(location('incoming'), record);
        } catch {
          check(false, 'WRITE_FAILED');
        }
        vm.installText(raw);
      } else if (op === 'save' || op === 'load') {
        check(active, 'INACTIVE');
        if (op === 'save') {
          check(stable(f), 'UNSAFE');
          check(value !== 'incoming', 'BAD_SLOT');
          check((await channel(value).checkpoint('explicit')) === 'saved', 'NOT_SAVED');
        } else {
          check(stable(f) || f.phase === 'title' || f.phase === 'end', 'UNSAFE');
          await restore(value);
        }
      } else if (['tick', 'skip', 'reply'].includes(op)) {
        check(active, 'INACTIVE');
        vm.event({ tick: Action.TICK, skip: Action.SKIP, reply: Action.REPLY }[op], value, expected);
      } else {
        const result = await session.send({ v: 1, id: ++last, op, choice: 'o' + value, confirm: value });
        if (!result.ok)
          throw Object.assign(new Error(result.error), { code: result.error, confirm: result.confirm });
      }
      return { frame: vm.frame, recovered };
    } finally {
      running = false;
    }
  }
  return {
    dispatch,
    info,
    preview,
    exportCurrent,
    history: () => vm.history(),
    scope,
    get active() {
      return active;
    },
    get frame() {
      return vm.frame;
    },
    get busy() {
      return running;
    }
  };
}
