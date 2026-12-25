"""Local build configuration. No download, SDK installation or global PATH edits."""
from pathlib import Path
import os,subprocess,shutil
ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'out'
os.chdir(ROOT)
OUT.mkdir(exist_ok=True)
TOOLS=Path(os.getenv('VN_TOOLS',ROOT/'toolchains'))
def choose(root,pattern):
    files=list(root.glob(pattern))
    return sorted(files)[-1] if files else root/'missing'
SDK=Path(os.getenv('VN_SDK') or os.getenv('ANDROID_HOME') or TOOLS/'sdk')
JDK=Path(os.getenv('VN_JDK') or os.getenv('JAVA_HOME') or choose(TOOLS/'jdk','jdk*'))
NDK=Path(os.getenv('VN_NDK',choose(SDK/'ndk','*')))
LLVM=NDK/'toolchains/llvm/prebuilt/windows-x86_64/bin'
CLANG=LLVM/'clang++.exe'
BT=SDK/'build-tools/36.0.0'
ANDROID=SDK/'platforms/android-36/android.jar'
JAVA=JDK/'bin/java.exe'
JAVAC=JDK/'bin/javac.exe'
def run(*command,**options):
    return subprocess.run(list(map(str,command)),check=True,**options)
def java(*args,**kwargs):
    return run(JAVA,'-XX:-UsePerfData',f'-Djava.io.tmpdir={OUT}',*args,**kwargs)
def jni():
    d=OUT/'jni'
    d.mkdir(exist_ok=True)
    run('g++','-O2','-Wall','-Wextra','-Werror','-std=c++17','-static','-shared','-fno-exceptions','-fno-rtti',
        '-I'+str(JDK/'include'),'-I'+str(JDK/'include/win32'),'-Icore','android/bridge.cpp','core/vn.cpp','-o',d/'vnbridge.dll')
    run(JAVAC,'-J-XX:-UsePerfData','--release','8','-encoding','UTF-8','-d',d,'android/Core.java','tests/BridgeProbe.java')
    (d/'java.txt').write_text(str(JAVA),'utf8')

def wasm():
    """Build both standalone Wasm modules without a Java or Android dependency."""
    compiler = os.getenv('VN_WASM_CXX') or (CLANG if CLANG.is_file() else shutil.which('clang++'))
    if not compiler:
        raise SystemExit('Set VN_WASM_CXX to clang++ with the wasm32 target and wasm-ld, or configure VN_NDK.')
    exports=['vn_frame_version','vn_frame_capacity','vn_frame_buffer','vn_frame_plan','vn_input_end']
    run(compiler,'--target=wasm32-unknown-unknown','-O3','-std=c++17','-nostdlib','-ffreestanding',
        '-fno-exceptions','-fno-rtti','-mbulk-memory','-Wall','-Wextra','-Werror',
        '-Wl,--no-entry,--export-memory,--strip-all,--initial-memory=131072,--max-memory=131072',
        *['-Wl,--export='+symbol for symbol in exports],'core/frame_wasm.cpp','-o',OUT/'frame.wasm')
    run('node','tools/host.mjs','--stamp')
    exports=['vn_size','vn_save_size','vn_open','vn_view','vn_event','vn_history','vn_restore','vn_validate_save','vn_save','vn_error_pc','__heap_base']
    run(compiler,'--target=wasm32-unknown-unknown','-O3','-std=c++17','-nostdlib','-ffreestanding',
        '-fno-exceptions','-fno-rtti','-mbulk-memory','-Wall','-Wextra','-Werror',
        '-Wl,--no-entry,--export-memory,--strip-all,--initial-memory=262144,--max-memory=70254592',
        *['-Wl,--export='+symbol for symbol in exports],'core/vn.cpp','-o',OUT/'vn.wasm')

def native():
    wasm()
    run('cmake','-S','.','-B',OUT/'win','-G','Ninja','-DCMAKE_BUILD_TYPE=Release')
    run('cmake','--build',OUT/'win')
    jni()

if __name__=='__main__':
    wasm()
