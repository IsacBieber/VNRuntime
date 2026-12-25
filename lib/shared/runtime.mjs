// Pure ES module. The host supplies a trusted adapter, never a path from a manifest.
export const VERSION = 1;
const optional = { newGame: 'input', advance: 'input', choose: 'input', checkpoint: 'checkpoint', continue: 'restore' };
const operations = new Set(['open', 'status', 'pause', 'resume', 'exit', 'discardExit', ...Object.keys(optional)]);
const phases = new Set(['title', 'text', 'choice', 'busy', 'end']);
const identifiers = ['gameId', 'edition', 'adapter', 'engine', 'story', 'saveFormat'];
const validId = s => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(s);

export function check(condition, code) {
  if (!condition) throw Object.assign(new Error(code), { code });
}

function features(list) {
  check(Array.isArray(list) && list.every(x => typeof x === 'string' && Object.hasOwn(optional, x))
    && new Set(list).size === list.length, 'BAD_CAPABILITIES');
  return list;
}

export function scopeOf(game) {
  check(game?.v === VERSION, 'VERSION');
  check(identifiers.every(k => validId(game[k])), 'BAD_MANIFEST');
  return ['vn', VERSION, ...identifiers.map(k => game[k])].join(':');
}

// Planning and runtime use precisely the same capability checks.
export function negotiate(game, descriptor) {
  const scope = scopeOf(game);
  check(descriptor?.v === VERSION, 'VERSION');
  check(game.adapter === descriptor.id && game.engine === descriptor.engine, 'WRONG_ADAPTER');
  const available = features(descriptor.provides);
  const required = features(game.requires);
  const missing = required.filter(k => !available.includes(k));
  return { scope, missing, compatible: !missing.length, provides: [...available] };
}

function validate(frame, hasChoiceInput) {
  check(phases.has(frame?.phase), 'BAD_FRAME');
  const { phase, choices = [] } = frame;
  check(Array.isArray(choices) && choices.every(validId) && new Set(choices).size === choices.length
    && (phase === 'choice' ? (!hasChoiceInput || choices.length > 0) : !choices.length), 'BAD_FRAME');
  return { phase, choices: [...choices] };
}

export function createSession(game, adapter) {
  const plan = negotiate(game, adapter?.descriptor);
  check(plan.compatible, 'MISSING_CAPABILITY');
  check(adapter.scope === plan.scope, 'WRONG_SCOPE');
  for (const method of ['open', 'frame', 'setActive', 'close', ...plan.provides.map(k => optional[k])]) {
    check(typeof adapter[method] === 'function', 'BAD_ADAPTER');
  }
  const provides = cap => plan.provides.includes(cap);
  let state = 'cold', last = 0, running = false, declinedExit = null;
  const frame = () => validate(adapter.frame(), provides('choose'));

  async function save(reason, view) {
    if (view.phase === 'title' || view.phase === 'end') return 'idle';
    if (view.phase === 'busy') return 'unsafe';
    if (!provides('checkpoint')) return 'unsupported';
    const result = await adapter.checkpoint(reason);
    check(result === 'saved' || result === 'unsafe', 'BAD_CHECKPOINT');
    return result;
  }

  async function execute({ op, id, choice, confirm }) {
    if (op === 'open') {
      check(state === 'cold', 'BAD_STATE');
      await adapter.open();
      check(frame().phase === 'title', 'EXPECTED_TITLE');
      state = 'active';
      return { provides: [...plan.provides] };
    }
    check(state === 'active' || state === 'paused', 'BAD_STATE');
    if (op === 'status') return {};
    if (op === 'discardExit') {
      check(declinedExit !== null && confirm === declinedExit, 'CONFIRM_REQUIRED');
      declinedExit = null;
      await adapter.close();
      state = 'closed';
      return { checkpoint: 'discarded' };
    }
    declinedExit = null;
    if (op === 'resume') {
      check(state === 'paused', 'BAD_STATE');
      adapter.setActive(true);
      state = 'active';
      return {};
    }
    check(state === 'active', 'BAD_STATE');
    if (Object.hasOwn(optional, op)) check(provides(op), 'UNSUPPORTED');
    const view = frame();
    switch (op) {
      case 'newGame':
        check(view.phase === 'title', 'BAD_STATE');
        await adapter.input({ op });
        break;
      case 'advance':
        check(view.phase === 'text', 'BAD_STATE');
        await adapter.input({ op });
        break;
      case 'choose':
        check(view.phase === 'choice' && view.choices.includes(choice), 'BAD_CHOICE');
        await adapter.input({ op, choice });
        break;
      case 'continue':
        check(view.phase === 'title', 'BAD_STATE');
        await adapter.restore();
        check(frame().phase !== 'title', 'RESTORE_FAILED');
        break;
      case 'checkpoint':
        return { checkpoint: await save(op, view) };
      case 'pause': {
        // Freeze the position first, then suspend immediately even on write failure.
        const write = save(op, view);
        try {
          adapter.setActive(false);
          state = 'paused';
        } catch (error) {
          await write.catch(() => {});
          throw error;
        }
        return { checkpoint: await write };
      }
      case 'exit': {
        let checkpoint;
        try {
          checkpoint = await save(op, view);
          check(checkpoint === 'saved' || checkpoint === 'idle', 'NOT_SAVED');
        } catch (error) {
          declinedExit = id;
          throw error;
        }
        await adapter.close();
        state = 'closed';
        return { checkpoint };
      }
      default: check(false, 'BAD_REQUEST');
    }
    return {};
  }

  // IDs increase for the lifetime of this session. Never queue a double tap behind a save.
  async function send(message) {
    const { v, id, op, choice, confirm } = message ?? {};
    const valid = Number.isSafeInteger(id) && id > 0;
    const reply = fields => ({ v: VERSION, id: valid ? id : null, state, ...fields });
    const fail = error => reply({ ok: false, error });
    if (v !== VERSION) return fail('VERSION');
    if (!valid || !operations.has(op)) return fail('BAD_REQUEST');
    if (id <= last) return fail('STALE');
    last = id;
    if (running) return fail('BUSY');
    running = true;
    try {
      const result = await execute({ op, id, choice, confirm });
      return reply({ ok: true, ...result, frame: state === 'closed' ? null : frame() });
    } catch (error) {
      const code = error?.code;
      return reply({ ok: false, error: typeof code === 'string' && /^[A-Z_]{1,48}$/.test(code) ? code : 'ADAPTER_ERROR',
        ...(declinedExit === id ? { confirm: id } : {}) });
    } finally {
      running = false;
    }
  }
  return Object.freeze({ send });
}
