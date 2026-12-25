import assert from 'node:assert/strict';
import fs from 'node:fs';
import childProcess from 'node:child_process';
import { Action, Fault, Phase, View, Size } from '../lib/spec.mjs';
import { fromWasm } from '../lib/machine.mjs';
import { alignTraceRows } from '../lib/shared/trace_diff.cjs';
import { typedDifference } from '../lib/shared/state_diff.cjs';

const wasm = new WebAssembly.Module(fs.readFileSync('out/vn.wasm'));
const java = fs.readFileSync('out/jni/java.txt', 'utf8').trim();
const common = JSON.parse(fs.readFileSync('examples/radio.project.json', 'utf8'));
const rules = JSON.parse(fs.readFileSync('examples/rules.json', 'utf8'));
const probe = (id, arg) =>
  childProcess
    .execFileSync('out/tjs-win/vntjs_probe.exe', [], { encoding: 'utf8', input: id + ' ' + arg + '\n' })
    .trim();
for (const { id, from, values } of rules) {
  for (const [index, n] of values.entries()) assert.equal(probe(id, from + index), String(n));
  assert.equal(probe(id, from - 1), 'ERROR 2');
  assert.equal(probe(id, from + values.length), 'ERROR 2');
}
assert.equal(probe('undeclared', 0), 'ERROR 1');
const traces = {},
  report = { cases: [], hostCalls: 0, frames: 0, saves: 0, restores: 0, paired: 0 };
const restoreProbes = [];
function subprocess(exe, args, lines) {
  const text = childProcess.execFileSync(exe, args, {
    encoding: 'utf8',
    input: lines.join('\n') + '\n',
    maxBuffer: 16 * 1024 * 1024
  });
  const rows = text
    .trim()
    .split('\n')
    .map(row => JSON.parse(row));
  assert.equal(rows.length, lines.length);
  return rows;
}
function publicFrame(f) {
  const { pc, source, steps, ...state } = f;
  return state;
}
for (const kind of ['kag', 'bgi']) {
  const file = 'out/' + kind + '.vnb';
  const program = {
    bytes: fs.readFileSync(file),
    sources: JSON.parse(fs.readFileSync(file + '.map.json', 'utf8')).sources
  };
  traces[kind] = [];
  for (let route = 0; route < 4; route++) {
    const m = fromWasm(wasm, program);
    const work = [],
      trace = [],
      history = [];
    let choices = 0,
      saved = 0,
      waits = 0;
    function record(command, bytes = null, log = null) {
      work.push({ command, words: [...m.words], bytes, log });
    }
    const input = (op, value) => {
      const cmd = 'event ' + op + ' ' + value + ' ' + m.frame.token;
      m.event(op, value);
      record(cmd);
    };
    record('status');
    input(Action.START, 97);
    while (m.frame.phase !== 'end') {
      const f = m.frame;
      assert(trace.length < 160);
      if (f.phase === 'text') history.push(f.text);
      trace.push(publicFrame(f));
      if (f.phase === 'host') {
        const result = Number(probe(f.host, f.arg));
        const rule = rules.find(r => r.id === f.host);
        assert.equal(result, rule.values[f.arg - rule.from]);
        report.hostCalls++;
        input(Action.REPLY, result);
        continue;
      }
      if (f.phase === 'timer') {
        waits++;
        for (const d of [17, 95, 133]) {
          if (m.frame.phase !== 'timer' || m.frame.remain <= d) break;
          input(Action.TICK, d);
          trace.push(publicFrame(m.frame));
        }
        input(Action.TICK, m.frame.remain);
        continue;
      }
      const snapshot = Buffer.from(m.save());
      record('save', snapshot);
      saved++;
      // Restore into a second, cold instance and demand a byte-stable second save.
      const clone = fromWasm(wasm, program);
      clone.restore(snapshot);
      assert.deepEqual(clone.history(), m.history());
      assert.equal(clone.frame.text, f.text);
      assert.deepEqual(clone.frame.layers, f.layers);
      assert.deepEqual(clone.frame.variables, f.variables);
      assert.deepEqual(clone.frame.choices, f.choices);
      assert.deepEqual(Buffer.from(clone.save()), snapshot);
      const op = f.phase === 'choice' ? Action.PICK : Action.NEXT;
      const v = op === Action.PICK ? (route >> choices++) & 1 : 0;
      const restored = clone.event(op, v);
      input(op, v);
      assert.deepEqual({ ...restored, token: m.frame.token }, m.frame);
    }
    assert.equal(choices, 2);
    assert.equal(m.frame.depth, 0);
    assert.deepEqual(
      history,
      m.history().map(x => x.text)
    );
    assert.equal(history.at(-1), common.endings[route]);
    record('log', null, [...m.backend.read(true, m.frame.history)]);
    const windows = subprocess(
      'out/win/vnrun.exe',
      [file, '--wire'],
      work.map(r => r.command)
    );
    const jvm = subprocess(
      java,
      ['-Xcheck:jni', '-XX:-UsePerfData', '-Djava.library.path=out/jni', '-cp', 'out/jni', 'BridgeProbe', file],
      work.map(r => r.command)
    );
    const nativeRead = [],
      jniRead = [],
      check = [];
    for (const [i, expected] of work.entries()) {
      for (const actual of [windows[i], jvm[i]]) {
        assert.equal(actual.status, Fault.OK);
        assert.deepEqual(actual.words, expected.words, 'frame ' + i + ' ' + expected.command);
      }
      if (expected.log) {
        assert.deepEqual(windows[i].extra.trim().split(/\s+/).map(Number), expected.log);
        assert.deepEqual(
          jvm[i].extra.split(',').map(v => Number(v) >>> 0),
          expected.log
        );
      }
      if (expected.bytes) {
        const w = Buffer.from(windows[i].extra, 'hex'),
          j = Buffer.from(jvm[i].extra, 'base64');
        assert.deepEqual(w, expected.bytes);
        assert.deepEqual(j, expected.bytes);
        nativeRead.push('load ' + j.toString('hex'));
        jniRead.push('load ' + w.toString('base64'));
        check.push(expected);
      }
    }
    const inspected = subprocess(
      java,
      ['-Xcheck:jni', '-XX:-UsePerfData', '-Djava.library.path=out/jni', '-cp', 'out/jni', 'BridgeProbe', file],
      ['status', ...jniRead.map(x => x.replace('load ', 'validate ')), 'validate AQID']
    );
    for (const row of inspected.slice(1, -1)) {
      assert.equal(row.status, Fault.OK);
      assert.deepEqual(row.words, inspected[0].words);
    }
    assert.equal(inspected.at(-1).status, Fault.SAVE_FORMAT);
    assert.deepEqual(inspected.at(-1).words, inspected[0].words);
    const a = subprocess('out/win/vnrun.exe', [file, '--wire'], nativeRead);
    const b = subprocess(
      java,
      ['-Xcheck:jni', '-XX:-UsePerfData', '-Djava.library.path=out/jni', '-cp', 'out/jni', 'BridgeProbe', file],
      jniRead
    );
    for (let i = 0; i < check.length; i++) {
      const cold = fromWasm(wasm, program);
      cold.restore(check[i].bytes);
      for (const actual of [a[i], b[i]]) {
        assert.equal(actual.status, Fault.OK);
        const expected = [...cold.words];
        expected[View.TOKEN] = i + 2;
        assert.deepEqual(actual.words, expected);
      }
    }
    traces[kind].push(trace);
    report.cases.push({ kind, route, choices, waits, rows: trace.length, saved, end: history.at(-1) });
    report.frames += work.length;
    report.saves += saved;
    report.restores += check.length * 3;
  }
}
assert.equal(report.hostCalls, 8);
for (let i = 0; i < 4; i++) {
  const a = traces.kag[i],
    b = traces.bgi[i];
  const match = alignTraceRows(a, b, f => [f.phase, f.name, f.text, f.remain].join('|'));
  assert.equal(match.unmatched.length, 0);
  for (const [x, y] of match.matched) {
    assert.equal(typedDifference(a[x], b[y]), null, 'first mismatch ' + i + '/' + x);
  }
  report.paired += match.matched.length;
}
fs.writeFileSync('out/replay.json', JSON.stringify(report, null, 2) + '\n');
console.log('Dual frontends / 4 paths / Windows, WebAssembly & desktop JVM + JNI', {
  ...report,
  cases: report.cases.length
});
