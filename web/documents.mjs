import { base64, unbase64 } from '../lib/machine.mjs';

const MAX_BYTES = 16384;
function decode(data) {
  if (!data.byteLength || data.byteLength > MAX_BYTES) throw Error('存档文件大小无效');
  return new TextDecoder('utf-8', { fatal: true }).decode(data);
}

export function documents(api) {
  let request = null,
    serial = 0;
  function native(outgoing) {
    if (request) throw Error('文件选择器正在使用');
    return new Promise((resolve, reject) => {
      const ticket = ++serial;
      request = { ticket, resolve, reject, save: outgoing !== null };
      try {
        api.document(ticket, outgoing === null ? '' : base64(new TextEncoder().encode(outgoing)));
      } catch (e) {
        request = null;
        reject(e);
      }
    });
  }
  if (api)
    window.vnDocument = (ticket, status, blob) => {
      if (!request || ticket !== request.ticket) return;
      const call = request;
      request = null;
      try {
        if (status === 1) {
          call.resolve(null);
          return;
        }
        if (status !== 0) throw Error('未能读写这个文件');
        call.resolve(call.save ? true : decode(unbase64(blob)));
      } catch (e) {
        call.reject(e);
      }
    };
  function pick() {
    if (api) return native(null);
    const input = document.getElementById('fileInput');
    return new Promise((resolve, reject) => {
      input.value = '';
      input.oncancel = () => resolve(null);
      input.onchange = async () => {
        try {
          const file = input.files[0];
          if (!file) return resolve(null);
          if (file.size > MAX_BYTES) throw Error('文件超过 16 KiB');
          resolve(decode(await file.arrayBuffer()));
        } catch (e) {
          reject(e);
        }
      };
      try {
        if (input.showPicker) input.showPicker();
        else input.click();
      } catch (e) {
        reject(e);
      }
    });
  }
  async function download(name, record) {
    if (api) return native(record);
    const url = URL.createObjectURL(new Blob([record], { type: 'application/octet-stream' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name + '.vnsave';
    try {
      a.click();
      return true;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
  }
  return { pick, download };
}
