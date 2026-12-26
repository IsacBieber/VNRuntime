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
  function begin(key, signal) {
    const ticket = {key, signal, ready:false, text:null};
    item = ticket;
    ticket.cancel = () => { if (item === ticket) discard(); };
    try { signal?.addEventListener('abort', ticket.cancel, { once:true }); }
    catch { ticket.cancel(); }
    return ticket;
  }
  function attach(ticket) {
    if (ticket !== item) return;
    const worker = spawn();
    // A host factory may synchronously abort or supersede the request.
    if (ticket !== item) { worker.terminate(); return; }
    ticket.worker = worker;
    worker.onerror = event => { event.preventDefault?.(); ticket.cancel(); };
    worker.onmessageerror = ticket.cancel;
    return worker;
  }
  // Start one empty Worker while the host freezes a large snapshot. No data
  // is sent before a matching eager schedule, even if storage is blocked.
  function prepare(key, signal) {
    discard();
    if (!key || signal?.aborted) return;
    const ticket = begin(key, signal);
    try {
      if (attach(ticket)) ticket.job = clock.setTimeout(ticket.cancel, 4000);
    } catch { ticket.cancel(); }
  }
  function schedule(key, text, bytes, signal, options = {}) {
    if (!key || typeof text !== 'string' || !Number.isSafeInteger(bytes) ||
        bytes < 524288 || bytes > 4194304 || text.length > bytes || signal?.aborted) return discard();
    const eager = options?.eager === true;
    const prepared = eager && item?.key === key && item.signal === signal &&
      item.text === null && item.worker != null;
    if (!prepared) discard();
    const ticket = prepared ? item : begin(key, signal);
    if (ticket !== item) return;
    ticket.text = text;
    const cancel = ticket.cancel;
    const start = () => {
      if (item !== ticket) return;
      try {
        const worker = ticket.worker || attach(ticket);
        if (!worker) return;
        ticket.job = clock.setTimeout(cancel, 4000);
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
      if (prepared) {
        clock.clearTimeout(ticket.job);
        start();
      } else {
        // Without explicit warm-up, same-turn cancellation still avoids
        // starting a Worker or sending the string.
        ticket.job = clock.setTimeout(start, eager ? 0 : 100);
      }
    } catch { cancel(); }
  }
  function consume(key, text) {
    if (item === null || item.key !== key) return false;
    const accepted = item.ready && item.text === text;
    discard();
    return accepted;
  }
  return Object.freeze({ prepare, schedule, consume, discard });
}

export { createTextPrecheck };
