"""Build optional TJS2 module from a separate, read-only Kirikiri Z tree."""
from paths import OUT,SDK,NDK,TOOLS,JDK,JAVAC,LLVM,run,java
from pathlib import Path
import json,os,re,sys,hashlib

KRKR=Path(os.getenv('VN_KRKR_CORE',TOOLS/'kiri-sdk/krkrz_dev/src/core')).resolve()
BUILDS={'arm64-v8a':'tjs-arm','x86_64':'tjs-x86','win':'tjs-win'}

DEFAULT=Path('examples/rules.json').resolve()
def library(abi,rules=DEFAULT):
    rules=Path(rules).resolve()
    suffix='' if rules==DEFAULT else '-'+hashlib.sha256(str(rules).encode()).hexdigest()[:12]
    d=OUT/(BUILDS[abi]+suffix)
    cmake=SDK/'cmake/3.31.6/bin/cmake.exe' if abi!='win' else 'cmake'
    args=['-G','Ninja','-DCMAKE_BUILD_TYPE=Release','-DVN_TJS=ON',f'-DKRKR_CORE={KRKR}',f'-DPython3_EXECUTABLE={sys.executable}',f'-DVN_RULES={rules}']
    if abi=='win':
        args+=['-DCMAKE_CXX_FLAGS_RELEASE=-O2 -DNDEBUG',f'-DVN_JDK={JDK}']
        targets=['vntjs_probe','vnrun','vnrule_jni','vntjs_bench','vntjs_table']
    else:
        args+=[f'-DCMAKE_TOOLCHAIN_FILE={NDK}/build/cmake/android.toolchain.cmake',
               f'-DANDROID_ABI={abi}','-DANDROID_PLATFORM=android-26','-DCMAKE_CXX_FLAGS_RELEASE=-Oz -DNDEBUG']
        targets=['vnrules']
    run(cmake,'-S','.','-B',d,*args)
    run(cmake,'--build',d,'--target',*targets,'-j4')
    if abi!='win':
        file=d/'libvnrules.so'
        symbols=run(LLVM/'llvm-readelf.exe','--dyn-syms','--wide',file,capture_output=True).stdout.decode()
        assert set(re.findall(r'Java_local_vnruntime_host_Rules_(\w+)',symbols))=={'lookup'}
        segments=run(LLVM/'llvm-readelf.exe','-lW',file,capture_output=True).stdout.decode()
        loads=[int(row.split()[-1],16) for row in segments.splitlines() if row.strip().startswith('LOAD ')]
        assert loads and min(loads)>=16384
        return file
    return d

def desktop(contract=DEFAULT):
    d=library('win',contract)
    run(JAVAC,'-J-XX:-UsePerfData','--release','8','-encoding','UTF-8','-d',d,'android/Rules.java','tests/RuleProbe.java')
    run(JAVAC,'-J-XX:-UsePerfData','--release','17','-encoding','UTF-8','-d',d,'-classpath',
        str(OUT/'jni')+os.pathsep+str(d),'android/Core.java','android/Media.java','android/Documents.java','tests/PackagedHost.java')
    rules=json.loads(Path(contract).read_text('utf8'))
    args,expected=[],[]
    bad=2**32
    for i,r in enumerate(rules):
        base=r['from']
        for k in range(-1,len(r['values'])+1):
            if not -2**31<=base+k<2**31:continue
            args.append(f'{i} {base+k}')
            expected.append(r['values'][k] if 0<=k<len(r['values']) else bad)
    args+=['-1 0',f'{len(rules)} 0']
    expected+=[bad,bad]
    # Exercise exactly the same rule JNI as the Android build, including errors and repeat calls.
    data=java('-Xcheck:jni',f'-Djava.library.path={d}','-cp',d,'local.vnruntime.host.RuleProbe',
              input=('\n'.join(args*10)+'\n').encode(),capture_output=True)
    assert list(map(int,data.stdout.split()))==expected*10, data.stderr
    print('TJS2 desktop JVM JNI checks:',len(expected)*10)
    return d

if __name__=='__main__':
    desktop()
    if '--android' in sys.argv:
        for abi in ('arm64-v8a','x86_64'):library(abi)
