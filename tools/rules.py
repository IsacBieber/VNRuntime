"""Generate a static allowlist for reviewed, trusted build-time modules only."""
import json,sys,re
from pathlib import Path
def generate(file,target):
    rules=json.loads(file.read_text("utf8"))
    if not 1<=len(rules)<=64:raise ValueError('rule count')
    out=[]
    if len({r["id"] for r in rules})!=len(rules):raise ValueError("duplicate rule")
    for r in rules:
        name,values,base=r["id"],r["values"],r["from"]
        if not re.fullmatch('[a-zA-Z][a-zA-Z0-9_]*',name):raise ValueError('bad rule identifier')
        if not re.fullmatch('[a-zA-Z0-9_-]+[.]tjs',r["module"]):raise ValueError('bad module name')
        if type(base)!=int or not -2**31<=base<=base+len(values)-1<2**31:raise ValueError('bad domain')
        if type(values)!=list or len(values)>1024 or not all(type(v)==int and -2**31<=v<2**31 for v in values):raise ValueError('bad reference output')
        source=(file.parent/r["module"]).read_text("utf-8-sig")
        if '\0' in source or ')VNTR"' in source or len(source)>65536:raise ValueError('bad module')
        out.append('{"'+name+'",uR"VNTR('+source+')VNTR",'+str(base)+',{'+','.join(map(str,values))+'}}')
    code='// Trusted code embedded at build time. No runtime source import.\nconst Rule entries[] = {\n'+',\n'.join(out)+'\n};\n'
    if not target.is_file() or target.read_text('utf8')!=code:target.write_text(code,'utf8',newline='\n')
if __name__=='__main__':generate(Path(sys.argv[1]),Path(sys.argv[2]))
