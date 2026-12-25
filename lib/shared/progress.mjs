import { check, scopeOf, VERSION } from './runtime.mjs';

// Optional single resume slot. The engine owns the JSON snapshot and validates it before installation.
export function progress(game, store, engine) {
  const scope = scopeOf(game);
  check(typeof store?.get === 'function' && typeof store?.put === 'function', 'BAD_STORE');
  return {
    scope,
    async checkpoint(reason) {
      const value = engine.capture(reason);
      if (value === null) return 'unsafe';
      check(value && typeof value === 'object' && typeof value.then !== 'function', 'BAD_SNAPSHOT');
      // Serialize before the first await so late changes cannot leak into this position.
      const record = JSON.stringify({ v: VERSION, scope, value }, (_, item) => {
        check(item === null || typeof item === 'string' || typeof item === 'boolean' ||
          Number.isFinite(item) || Array.isArray(item) ||
          (typeof item === 'object' && Object.getPrototypeOf(item) === Object.prototype), 'BAD_SNAPSHOT');
        return item;
      });
      try { await store.put(scope, record); }
      catch { check(false, 'WRITE_FAILED'); }
      return 'saved';
    },
    async restore() {
      const raw = await store.get(scope);
      check(raw != null, 'NO_SAVE');
      let record;
      try { record = JSON.parse(raw); }
      catch { check(false, 'BAD_SNAPSHOT'); }
      check(record?.v === VERSION && record.scope === scope, 'INCOMPATIBLE_SAVE');
      check(record.value && typeof record.value === 'object', 'BAD_SNAPSHOT');
      await engine.install(record.value);
    },
  };
}

export function webStorage(storage) {
  return {
    get: key => storage.getItem(key),
    put: (key, value) => storage.setItem(key, value),
  };
}
