// Offline checks for the header-only native host and its isolated Wasm ABI.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const hash=(file)=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const headers=['vn_frame.h','vn_input.h'];
const stamp=path.join(root,'out/host.json');
function describe() {
  const src=path.join(root,'core');
  const bytes=fs.readFileSync(path.join(root,'out/frame.wasm'));
  const module=new WebAssembly.Module(bytes);
  const api=new WebAssembly.Instance(module,{}).exports;
  if(WebAssembly.Module.imports(module).length || api.vn_frame_version()!==1 ||
     api.vn_frame_capacity()!==16 || api.vn_frame_plan(1,1,0,0)!==0 ||
     api.vn_input_end(0,42,0,42)!==0 || api.vn_input_end(1,74,49,74)!==2)
    throw Error('Unsupported host ABI');
  return { abi:1, headers:Object.fromEntries(headers.map(name=>[name,hash(path.join(src,name))])),
    binding:hash(path.join(src,'frame_wasm.cpp')), wasm:hash(path.join(root,'out/frame.wasm')),
    bytes:bytes.length,capacity:api.vn_frame_capacity(),profiles:['css','scene'] };
}
export function checkHost(nativeDir) {
  const version=describe();
  const recorded=JSON.parse(fs.readFileSync(stamp,'utf8'));
  if(JSON.stringify(recorded)!==JSON.stringify(version))
    throw Error('Host source or frame.wasm has changed. Rebuild with tools/build.py --full.');
  if(nativeDir) for(const [name,digest] of Object.entries(version.headers))
    if(hash(path.join(nativeDir,name))!==digest) throw Error('Different native host file '+name);
  return version;
}
if(process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const args=process.argv.slice(2);
  if(args[0]==='--stamp' && args.length===1) {
    fs.writeFileSync(stamp,JSON.stringify(describe(),null,2)+'\n');
  } else if(args.length===0 || (args.length===2 && args[0]==='--check-native')) {
    const meta=checkHost(args[1]);
    console.log('Verified host ABI',meta.abi,'bytes',meta.bytes,'native headers',!!args[1]);
  } else throw Error('Usage: node tools/host.mjs [--check-native <native header directory>]');
}
