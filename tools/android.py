"""Build a standalone APK from a trusted VNRuntime project. No adb or network calls."""
import argparse,hashlib,json,os,re,secrets,shutil,tempfile,zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import build_rules
from paths import ROOT,OUT,JDK,JAVAC,BT,ANDROID,LLVM,CLANG,run,java

ABIS={'arm64-v8a':'aarch64-linux-android26','x86_64':'x86_64-linux-android26'}
DEFAULT=Path('examples/radio.project.json').resolve()
def shared(abi,temp):
    d=Path(temp)/'android'/abi
    d.mkdir(parents=True,exist_ok=True)
    lib=d/'libvnbridge.so'
    run(CLANG,'--target='+ABIS[abi],'-std=c++17','-Oz','-fPIC','-shared','-nostdlib++','-Wall','-Wextra','-Werror',
        '-fvisibility=hidden','-fno-exceptions','-fno-rtti','-ffunction-sections','-fdata-sections',
        '-Wl,--gc-sections,-z,defs,-z,relro,-z,now,-z,max-page-size=16384,--strip-all,-soname,libvnbridge.so',
        '-Icore','core/vn.cpp','android/bridge.cpp','-o',lib)
    syms=run(LLVM/'llvm-readelf.exe','--dyn-syms','--wide',lib,capture_output=True).stdout.decode()
    exports=set(re.findall(r'Java_local_vnruntime_host_Core_(\w+)',syms))
    assert exports=={'create','release','status','error','advance','words','recordSize','transfer'},exports
    segs=run(LLVM/'llvm-readelf.exe','-lW',lib,capture_output=True).stdout.decode()
    loads=[int(x.split()[-1],16) for x in segs.splitlines() if x.strip().startswith('LOAD ')]
    assert loads and min(loads)>=16384
    return lib

def signing(app_id):
    home=Path(os.getenv('VN_KEYDIR',Path(os.environ['LOCALAPPDATA'])/'VNRuntime'/(app_id+'-signing')))
    home.mkdir(parents=True,exist_ok=True)
    ks=home/(app_id+'.p12')
    password=home/'local.secret'
    if ks.exists()!=password.exists():raise RuntimeError('Incomplete local signing key. No existing key replaced.')
    env=os.environ.copy()
    env['VN_PASSWORD']=password.read_text('ascii').strip() if password.exists() else secrets.token_urlsafe(38)
    if not ks.exists():
        with tempfile.TemporaryDirectory(dir=home) as tmp:
            key=Path(tmp)/(app_id+'.p12')
            run(JDK/'bin/keytool.exe','-J-XX:-UsePerfData','-genkeypair','-storetype','PKCS12',
                '-keystore',key,'-alias',app_id,'-keyalg','RSA','-keysize','3072','-validity','10000',
                '-dname',f'CN=VNRuntime {app_id} Local','-storepass:env','VN_PASSWORD','-keypass:env','VN_PASSWORD',
                '-noprompt',env=env,capture_output=True)
            with password.open('x',encoding='ascii') as fp:fp.write(env['VN_PASSWORD'])
            key.rename(ks)
    return ks,env

def build(project=DEFAULT,app=None,inline=True,check_rules=True):
    project=Path(project).resolve()
    manifest=json.loads(project.read_text('utf8'))
    app_id=manifest['id']
    if not re.fullmatch('[a-z][a-z0-9_]{0,62}',app_id):
        raise ValueError('Android project id must match [a-z][a-z0-9_]{0,62}')
    package='local.vnruntime.'+app_id
    android=manifest.get('android',{})
    version=android.get('version','0.1.0')
    code=android.get('code',1)
    if not re.fullmatch(r'\d+[.]\d+[.]\d+',version) or type(code)!=int or not 1<=code<=2100000000:
        raise ValueError('Specify android.version as x.y.z and a positive android.code')
    app=Path(app or OUT/('app' if project==DEFAULT else app_id)).resolve()
    name='VNRuntime-'+app_id[0].upper()+app_id[1:]+'-'+version+'.apk'
    check_path=OUT/('android-check.json' if project==DEFAULT else 'android-'+app_id+'.json')
    rules=project.parent/manifest['rules'] if manifest.get('rules') else None
    if rules and check_rules:build_rules.desktop(rules)
    run('node','tools/pack.mjs',project,app,'--android',*([] if inline else ['--split']))
    with tempfile.TemporaryDirectory(dir=OUT,prefix='apk-') as tmp, ThreadPoolExecutor(2) as pool:
        futures={abi:pool.submit(shared,abi,tmp) for abi in ABIS}
        d=Path(tmp);classes=d/'classes';classes.mkdir()
        # Application identity, label and icon belong to the project. Java
        # package and JNI symbols stay stable across all productions.
        ns='http://schemas.android.com/apk/res/android'
        ET.register_namespace('android',ns)
        attr='{'+ns+'}'
        xml=ET.parse('android/AndroidManifest.xml')
        root=xml.getroot()
        root.set('package',package)
        root.set(attr+'versionName',version);root.set(attr+'versionCode',str(code))
        root.find('application').set(attr+'label',manifest['title'])
        xml.write(d/'AndroidManifest.xml',encoding='utf-8',xml_declaration=True)
        drawable=d/'res/drawable'
        drawable.mkdir(parents=True)
        icon=project.parent/android['icon'] if android.get('icon') else ROOT/'android/res/drawable/radio.xml'
        shutil.copyfile(icon,drawable/'radio.xml')
        run(BT/'aapt2.exe','compile','--dir',d/'res','-o',d/'res.zip')
        raw=d/'base.apk'
        run(BT/'aapt2.exe','link','-I',ANDROID,'-o',raw,'--manifest',d/'AndroidManifest.xml',d/'res.zip')
        run(JAVAC,'-J-XX:-UsePerfData','--release','8','-classpath',ANDROID,'-encoding','UTF-8',
            '-d',classes,'android/MainActivity.java','android/Core.java','android/Rules.java','android/Media.java','android/Documents.java','android/Picker.java')
        java('-cp',BT/'lib/d8.jar','com.android.tools.r8.D8','--release','--min-api','26',
            '--lib',ANDROID,'--output',d,*sorted(classes.rglob('*.class')))
        libs={k:f.result() for k,f in futures.items()}
        files={'classes.dex':d/'classes.dex','assets/index.html':app/'android.html'}
        for i in range(len(manifest['programs'])):files[f'assets/story{i}.vnb']=app/f'story{i}.vnb'
        for row in json.loads((app/'media.json').read_text('utf8')):
            member_name=row['path']
            assert re.fullmatch(r'media/[a-f0-9]{64}[.](png|jpe?g|webp|wav|ogg|mp3)',member_name)
            member=app/member_name
            assert member.stat().st_size==row['size'] and hashlib.sha256(member.read_bytes()).hexdigest()==row['sha']==member_name[6:70]
            files['assets/'+member_name]=member
        if rules:files['assets/notices/krkrz.txt']=build_rules.KRKR/'LICENSE'
        for abi,lib in libs.items():
            files[f'lib/{abi}/libvnbridge.so']=lib
            if rules:files[f'lib/{abi}/libvnrules.so']=build_rules.library(abi,rules)
        with zipfile.ZipFile(raw,'a') as z:
            for entry,f in files.items():
                z.write(f,entry,zipfile.ZIP_STORED if entry.endswith('.so') or entry.startswith('assets/media/') else zipfile.ZIP_DEFLATED)
        aligned=d/'aligned.apk';signed=d/'signed.apk'
        run(BT/'zipalign.exe','-P','16','-f','4',raw,aligned)
        key,env=signing(app_id)
        signer=BT/'lib/apksigner.jar'
        java('-jar',signer,'sign','--ks',key,'--ks-pass','env:VN_PASSWORD','--key-pass','env:VN_PASSWORD',
             '--ks-key-alias',app_id,'--out',signed,aligned,env=env)
        verified=java('-jar',signer,'verify','--verbose','--print-certs',signed,capture_output=True).stdout.decode()
        match=re.search(r'certificate SHA-256 digest: ([0-9a-f]+)',verified)
        assert match and 'Verified using v2 scheme (APK Signature Scheme v2): true' in verified
        run(BT/'zipalign.exe','-c','-P','16','4',signed)
        label=run(BT/'aapt.exe','dump','badging',signed,capture_output=True).stdout.decode()
        assert ("name='"+package+"'") in label and manifest['title'] in label and 'uses-permission:' not in label
        assert 'local.vnruntime.host.MainActivity' in label
        with zipfile.ZipFile(signed) as z:
            assert z.testzip() is None and len(set(z.namelist()))==len(z.namelist())
            for n,f in files.items():assert z.read(n)==f.read_bytes()
            assert all(n in files or n.startswith(('META-INF/','res/')) or n in {'resources.arsc','AndroidManifest.xml'} for n in z.namelist())
        result=dict(package=package,version=version,code=code,filename=name,rules=bool(rules),abis=list(libs),signer=match[1],
            sha256=hashlib.sha256(signed.read_bytes()).hexdigest(),size=signed.stat().st_size,
            entries={n:hashlib.sha256(f.read_bytes()).hexdigest() for n,f in files.items()},
            checked=['crc','signature','no permissions','ELF and zip align 16 KiB','JNI exports','asset bytes'],installed=False)
        signed.replace(OUT/name)
        check_path.write_text(json.dumps(result,indent=2)+'\n','utf8')
        print('verified',name,result['size'],result['sha256'])
        return result
if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('project',nargs='?',type=Path,default=DEFAULT)
    parser.add_argument('--split',action='store_true',help='Also produce the split web preview instead of inlining media')
    cli=parser.parse_args()
    build(cli.project,inline=not cli.split)
