// Validate one immutable string in the background during a human input wait.
// The host remains responsible for its transaction, live token and fallback.
// No result is awaited during commit, no storage access and no persistence.
function createTextPrecheck(spawn, clock = globalThis) {
  let item = null;
  function stop(ticket) {
    if (ticket.job != null) clock.clearTimeout(ticket.job);
    ticket.job = null;
    const worker = ticket.worker;
    ticket.worker = null;
    if (worker) {
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
    }
  }
  function discard(key) {
    const ticket = item;
    if (!ticket || (key !== undefined && ticket.key !== key)) return;
    item = null;
    stop(ticket);
    if (ticket.expire != null) clock.clearTimeout(ticket.expire);
    if (ticket.signal) ticket.signal.removeEventListener('abort', ticket.cancel);
    ticket.text = null;
  }
  function schedule(key, text, bytes, signal, options = {}) {
    discard();
    if (!key || typeof text !== 'string' || !Number.isSafeInteger(bytes) ||
        bytes < 524288 || bytes > 4194304 || text.length > bytes || signal?.aborted) return;
    const ticket = { key, text, signal, ready:false };
    item = ticket;
    const cancel = ticket.cancel = () => {
      if (item === ticket) discard();
    };
    // Even an eager check goes through the task queue. This lets the host
    // finish its synchronous UI work and cancel same-turn automated choices
    // without paying to launch a Worker and send a large string.
    const start = () => {
      if (item !== ticket) return;
      try {
        const worker = spawn();
        // A host factory may synchronously abort or supersede the request.
        if (item !== ticket) { worker.terminate(); return; }
        ticket.worker = worker;
        ticket.job = clock.setTimeout(cancel, 4000);
        worker.onerror = event => { event.preventDefault?.(); cancel(); };
        worker.onmessageerror = cancel;
        worker.onmessage = ({ data }) => {
          if (item !== ticket || ticket.worker !== worker) return;
          if (data?.type !== 'validated' || data.key !== key || data.ok !== true) return cancel();
          stop(ticket);
          ticket.ready = true;
        };
        worker.postMessage({type:'validate', key, text:ticket.text});
      } catch { cancel(); }
    };
    try {
      ticket.expire = clock.setTimeout(cancel, 30000);
      signal?.addEventListener('abort', cancel, { once:true });
      ticket.job = clock.setTimeout(start, options?.eager === true ? 0 : 100);
    } catch { cancel(); }
  }
  function consume(key, text) {
    if (item === null || item.key !== key) return false;
    const accepted = item.ready && item.text === text;
    discard();
    return accepted;
  }
  return Object.freeze({ schedule, consume, discard });
}

export { createTextPrecheck };
