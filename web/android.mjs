import { base64, unbase64, EngineError } from '../lib/machine.mjs';
import { Fault, Size, keyOf } from '../lib/spec.mjs';

// The phone opens its own read-only asset using a numeric index.
// No file path, JavaScript source, or caller-supplied native pointer crosses this interface.
export class AndroidBackend {
  constructor(api, id) {
    this.api = api;
    this.status = api.activate(id);
    this.saveBytes = api.saveBytes();
  }
  pc() {
    return this.api.errorPC() >>> 0;
  }
  send(op, arg, token) {
    return this.api.step(op, arg, token | 0);
  }
  read(history, count) {
    const n = history ? count * 4 : Size.VIEW;
    if (!n) return new Uint32Array(0);
    const CSV = history ? this.api.history() : this.api.view();
    const array = CSV.split(',');
    if (array.length !== n) throw new EngineError('FORMAT', 'bridge', this.pc());
    return Uint32Array.from(array, Number);
  }
  save() {
    return unbase64(this.captureText());
  }
  // Keep the packed string across WebView/JNI instead of decoding it in JS
  // only to encode it immediately again for localStorage or for Java.
  captureText() {
    const data = this.api.capture();
    if (!data) throw new EngineError(keyOf(Fault, Fault.UNSAFE), 'bridge', this.pc());
    return data;
  }
  validateText(value) {
    return this.api.validate(value);
  }
  installText(value) {
    return this.api.install(value);
  }
  validate(bytes) {
    return bytes.length === this.saveBytes ? this.api.validate(base64(bytes)) : Fault.SAVE_FORMAT;
  }
  restore(bytes) {
    return bytes.length === this.saveBytes ? this.api.install(base64(bytes)) : Fault.SAVE_FORMAT;
  }
}
