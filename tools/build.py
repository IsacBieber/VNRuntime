"""Orchestrate first-party builds, isolated tests and the supplied samples."""
import argparse
import json
import time
from pathlib import Path

from paths import OUT, run, native, wasm

SAMPLES = [('radio','app'), ('postcard','postcard'), ('lantern','lantern')]


def assemble(full=False, paint=False, validate=False, ui=False):
    steps = []
    def step(label, callback, *args, **kwargs):
        print('\n>>>', label, flush=True)
        start = time.monotonic()
        result = callback(*args, **kwargs)
        steps.append({'step':label, 'seconds':round(time.monotonic()-start, 3)})
        return result

    def js(script, *args):
        step(' '.join([script,*map(str,args)]), run, 'node', script, *args)

    js('tools/contract.mjs', '--check')
    if full:
        import android
        import build_rules
        step('C++ CLI, WebAssembly and desktop JNI', native)
        step('trusted TJS2 and JNI boundary', build_rules.desktop)
    else:
        step('WebAssembly core and frame planner', wasm)
    import tone
    step('Build the optional RGBA8 SIMD module', tone.build)
    js('tools/examples.mjs')
    if paint or any(not (OUT/'media'/(name+'.png')).is_file() for name in ('dusk','night','dawn','beamsea','beambay','boat')):
        js('tools/paint.mjs')
    elif any(not (OUT/'media'/(name+'.png')).is_file() for name in ('festival','gold','small','pair')):
        js('tools/paint.mjs','--sky-only')
    js('tools/stories.mjs')
    for sample,dest in SAMPLES:
        project=Path('examples')/(sample+'.project.json')
        if full:
            step('APK '+sample,android.build,project,OUT/dest,check_rules=False)
        else:
            js('tools/pack.mjs',project,'out/'+dest,'--android')
    if validate:
        for check in ('bgi-blocks', 'tone', 'precheck'):
            js('tests/' + check + '.mjs')
        js('tests/bgi-bench.mjs', '--self-test')
        js('tests/regions.mjs', *(['--native'] if full else []))
        js('tests/motion.mjs', *(['--native'] if full else []))
        for test in ['edge','portable','timeline','resources','macros','alpha']:
            js('tests/'+test+'.mjs')
        if full:
            js('tests/bake.mjs')
            result = step('TJS2 cache benchmark', run, OUT/'tjs-win/vntjs_bench.exe', capture_output=True)
            (OUT/'rules-bench.json').write_text(json.dumps(json.loads(result.stdout),indent=2)+'\n','utf8')
            js('tests/replay.mjs')
            js('tests/chapters.mjs')
            js('tests/bench.mjs')
    if ui:
        for test in ['paint','sprites','layout','media','recovery','browser','lantern']:
            js('tests/'+test+'.mjs')
        if full:
            js('tests/packaged.mjs')
            js('tests/packaged.mjs','--postcard')
            js('tests/packaged.mjs','--lantern')
            js('tests/transfer-ui.mjs')
        else:
            js('tests/transfer-ui.mjs','--web-only')
    report=dict(full=full,validate=validate,ui=ui,steps=steps)
    target=OUT/('build-full.json' if full else 'build-web.json')
    target.write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n','utf8')
    print('Verified build steps:',len(steps),flush=True)
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--full',action='store_true',help='Build core, native shell, trusted rules and all APKs on Windows')
    parser.add_argument('--paint',action='store_true',help='Regenerate illustrations from local canvas code')
    parser.add_argument('--test',action='store_true',help='Run logic, format and native regression checks')
    parser.add_argument('--ui',action='store_true',help='Also run isolated muted Chromium UI tests')
    parser.add_argument('--core-only', action='store_true', help='Build Wasm and compile the two radio scripts, without a browser')
    cli=parser.parse_args()
    if cli.core_only:
        if cli.full or cli.paint or cli.test or cli.ui:
            parser.error('--core-only cannot be combined with full application or test options')
        run('node','tools/contract.mjs','--check')
        wasm()
        run('node','tools/stories.mjs')
    else:
        assemble(cli.full,cli.paint,cli.test or cli.ui,cli.ui)
