"""Prepare private translation units for an exact, local TJS2 revision.

No upstream file is edited. AUTO keeps the original engine on unrecognized
inputs, ON is strict and OFF lets the caller force the original implementation.
"""

import hashlib
from pathlib import Path
import sys

UNITS = ("tjsObject.cpp", "tjsNative.cpp", "tjsInterCodeExec.cpp", "tjsInterCodeGen.cpp")
# SHA256 after removing a UTF-8 BOM and normalizing line endings.
CHECKED = {
    "tjs.cpp": "ac0ad49f662fc0456cf185fbf01bd737ce996941c9e036136eb1425182883a3b",
    "tjs.h": "f497b12d45e422c76de86cb5e462086a129752d1e4d482521ad23ae1b00bf1a6",
    "tjsInterCodeGen.cpp": "7a185a4e9ca96f1c9c462f70cad2947ae6b67bbbeca5ee2e3e7c2eac235d0338",
    "tjsScriptBlock.cpp": "4f9a1225e6c5447d82a5f877a7a4a66015a050c2340127948379f33885237bc9",
    "tjsScriptBlock.h": "55e6ee5648c940043d243f59b003c5422521e1687fb902f5a50241b032e0ca6c",
    "tjsInterCodeExec.h": "25364871d5f6697d703bffb6978247fe938cd3e9dcceb1305021723962dd30b7",
    "tjsScriptCache.cpp": "6705ec0422ccda252fbe8fe21854b9f7174d1f3291023d2dcb67d1c1a4228c25",
    "tjsArray.cpp": "24f7641accca531ce5e0fde55588e377ac7075dddbc921a4e21c3ed1f44050b5",
    "tjsArray.h": "826dbc0d232397ea42919af64883547a1a04cd1451d8bece0878eadc9b7d34d2",
    "tjsDictionary.h": "aba6b1adad94312a2e67eb375641a28fb44f523cde0773853a01829ad10adf28",
    "tjsDictionary.cpp": "c14fe73050c3005b5696aeb8eb6e45f1f24afd768a4d4161ec596a0020d77448",
    "tjsHashSearch.h": "3a7419b98bf99702f6d7a2277e7793d543ef143ff22ad7de3916856378e4db6e",
    "tjsInterCodeExec.cpp": "7fb113148a6214040b11609c1560f40fdc21d6899c6129e70eedf5729fccd156",
    "tjsInterCodeGen.h": "fc43889aa79b42a0e0a26b1d4f460b979d918d51ff2ef29f686bd7bfc8db1b0f",
    "tjsInterface.h": "781ecd0c338fa6fd8d1962786794b15b91fafb66147191bd10783e29a48dd782",
    "tjsNative.cpp": "3150113001dbdbd07d4b5c7573f7c559ec8f5a363f9ab959bb83486258d2bbfc",
    "tjsNative.h": "83bdf44e9b7c346f3c1c0c4f3ad37b39cbec5027ec590f1987cf0303094cd1e9",
    "tjsObject.cpp": "8d017ab5b806a5c24c169f280506915472b084af58ad2537da1e6660a3030696",
    "tjsObject.h": "3451c666bcdcd1be7bbbae6a8431e4a0794e2bc555fd8a1f1489b17cb4def501",
    "tjsVariant.h": "75d0f1d6939483ddfb747e9cbd379ba1d76a238633d906ca8c3c2590e1e1d9a3",
    "tjsVariant.cpp": "121df0164b86f8db033acb5a97f97e3bf2b0a9bc50acdeb9467de52d0f6c7f07",
    "tjsVariantString.h": "1232645992b5f5cf8dc2cd877a8c529c7551d36a549d170385f30d0554caa1f0",
}


def install_tables(src):
    def swap(a, b, n=1):
        nonlocal src
        if src.count(a) != n:
            raise RuntimeError(f"Unexpected tjsObject.cpp {a}: {src.count(a)}")
        src = src.replace(a, b)

    for n in ("HashSize", "newhashsize"):
        swap("new tTJSSymbolData[" + n + "]", "VnrOrdered::allocate(" + n + ")")
    swap("delete [] Symbols;", "VnrOrdered::release(Symbols);", 3)
    pivot = src.index("tTJSCustomObject::AddTo(")
    src = src[:pivot].replace("new tTJSSymbolData;", "VnrOrdered::header(Symbols).take();") + src[
        pivot:
    ].replace("new tTJSSymbolData;", "VnrOrdered::header(newdata).take();")
    if "new tTJSSymbolData;" in src or src.count(".take();") != 3:
        raise RuntimeError("Check overflow node allocation")
    pivot = src.index("void tTJSCustomObject::DeleteAllMembers(")
    if src[:pivot].count("delete d;") != 1 or src[pivot:].count("delete d;") != 2:
        raise RuntimeError("Check overflow cleanup")
    src = src[:pivot].replace("delete d;", "VnrOrdered::header(Symbols).put(d);") + src[pivot:].replace(
        "delete d;", "// released together below"
    )
    swap(
        "\t\tCount = 0;\n\t}\n\tcatch",
        "\t\tCount = 0;\n\t\tVnrOrdered::header(Symbols).resetNodes();\n\t}\n\tcatch",
        2,
    )
    swap("data->Next = lv1->Next;\n\t\tlv1->Next = data;", "VnrOrdered::linkFront(lv1, data);", 3)
    swap("\n\tCount++;", "\n\tCount++;\n\tVnrOrdered::added(Symbols, HashSize, Count, lv1, data);", 2)
    swap(
        "prevd->Next = d->Next;\n\t\t\t\tCheckObjectClosureRemove",
        "VnrOrdered::remove(Symbols,d);\n\t\t\t\tVnrOrdered::unlink(prevd,d);\n\t\t\t\tCheckObjectClosureRemove",
    )
    swap(
        "// delete all members\n\tif(Count <= 10)",
        "// delete all members\n\tVnrOrdered::header(Symbols).clear();\n\tif(Count <= 10)",
    )
    for indent in ("\t" * 5, "\t" * 6):
        swap(
            "prevd->Next = d->Next;\n" + indent + "d->Next = lv1->Next;\n" + indent + "lv1->Next = d;",
            "VnrOrdered::unlink(prevd,d);\n" + indent + "VnrOrdered::linkFront(lv1,d);",
        )
    key = '// searche an element named "name" and return its "SymbolData".'
    swap(
        key,
        """if (name && VnrOrdered::header(Symbols).heads) {
        auto& index=VnrOrdered::header(Symbols);
        const auto prior = hint ? *hint : 0;
        if (prior) {
            auto* hit = VnrOrdered::lookup(index, Symbols+(prior&HashMask), name, prior);
            if (hit) return hit;
        }
        auto hash=tTJSHashFunc<tjs_char *>::Make(name);
        if (hint) *hint=hash;
        if (prior && hash==prior) return nullptr;
        return VnrOrdered::lookup(index, Symbols+(hash&HashMask), name, hash);
    }

    """
        + key,
    )
    swap(
        "\tHashMask = newhashmask;\n\tCount = orgcount;\n}",
        "\tHashMask = newhashmask;\n\tCount = orgcount;\n\tVnrOrdered::added(Symbols, HashSize, Count, Symbols, Symbols);\n}",
    )
    swap(
        "namespace TJS\n{",
        '#include <cstddef>\n#include <new>\n#include <type_traits>\nnamespace TJS\n{\n#include "vn_members.inc"',
    )
    # Skip a second traversal of a chain for deletion. A deletion must not
    # move other entries towards the head, as ordinary reads sometimes do.
    pos = src.index("bool tTJSCustomObject::DeleteByName(")
    key = "tTJSSymbolData * prevd = lv1;\n\twhile(d)"
    if src.index(key, pos) >= src.index("void tTJSCustomObject::DeleteAllMembers(", pos):
        raise RuntimeError("Unrecognized deletion chain")
    # The last Release can run a finalizer that clears the same dictionary.
    # Keep the value through the unlink, count update and pool bookkeeping.
    for node in ("lv1", "d"):
        ref = f"*(tTJSVariant*)(&({node}->Value))"
        old = f"CheckObjectClosureRemove({ref});"
        end = src.index("void tTJSCustomObject::DeleteAllMembers(", pos)
        deletion = src[pos:end]
        if deletion.count(old) != 1:
            raise RuntimeError("Unrecognized object release")
        retained = (
            f"tTJSVariant detached;\n"
            f"        if (({ref}).Type()==tvtObject) detached.CopyRef({ref});\n        "
        )
        src = src[:pos] + deletion.replace(old, retained + old) + src[end:]
    src = src[:pos] + src[pos:].replace(
        key,
        """tTJSSymbolData * prevd = lv1;
    auto& table = VnrOrdered::header(Symbols);
    if (table.heads) {
        d = VnrOrdered::lookup(table, lv1, name, hash, false);
        if (!d) return false;
        prevd = VnrOrdered::asLink(d)->prev;
    }
    while(d)""",
        1,
    )
    swap("std::vector<iTJSDispatch2*> vector;", "VnrOrdered::ReleaseList vector;")
    swap("std::vector<iTJSDispatch2*>::iterator i;", "iTJSDispatch2** i;", 2)
    return src


def adapt(name, s):
    def replace(key, after, n=1):
        nonlocal s
        if s.count(key) != n:
            raise RuntimeError("Unexpected " + name + " " + key)
        s = s.replace(key, after)

    start = "namespace TJS\n{"
    if name == "tjsObject.cpp":
        includes = '#include "tjsArray.h"\n#include "tjsDictionary.h"\n#include <typeinfo>\n'
        s = install_tables(s)
        replace("#include <cstddef>", includes + "#include <cstddef>")
        for key, lookup in [
            ("membername, hint", "membername, hint"),
            ("membername", "(const tjs_char *)(*membername), membername->GetHint()"),
        ]:
            setter = (
                "if(flag & TJS_MEMBERENSURE)\n\t\tdata = Add("
                + key
                + "); // create a member when TJS_MEMBERENSURE is specified\n\telse\n\t\tdata = Find("
                + lookup
                + ");"
            )
            replace(
                "tTJSSymbolData * data;\n\tif(CallMissing)\n\t{\n\t\tdata = Find(" + lookup + ");",
                "tTJSSymbolData * data = nullptr;\n\tif(CallMissing)\n\t{\n\t\tdata = Find("
                + lookup
                + ");",
            )
            replace(setter, "if(!data) {\n\t\t" + setter.replace("\n", "\n\t") + "\n\t}")

        # Two setter paths borrowed the property directly from its dictionary.
        # The callback can erase or replace that entry, or erase it in the
        # getter of a compound assignment. Keep receiver AND code through return.
        replace(
            "tTJSVariantClosure tvclosure =\n\t\t\t\tGetValue(data).AsObjectClosureNoAddRef();",
            """const tTJSVariant held(GetValue(data));
    \t\t\ttTJSVariantClosure tvclosure = held.AsObjectClosureNoAddRef();""",
            2,
        )
        for src in ("targ", "GetValue(data)"):
            replace(
                "tTJSVariantClosure tvclosure;\n\t\ttvclosure = " + src + ".AsObjectClosureNoAddRef();",
                "const tTJSVariant held("
                + src
                + ");\n\t\ttTJSVariantClosure tvclosure = held.AsObjectClosureNoAddRef();",
            )
        for k in ("membername, hint", "(const tjs_char *)(*membername), membername->GetHint()"):
            hook = "\t\t\tdata = Find(" + k + ");\n\t\t}\n\t}\n\n\n\tif(!param)"
            replace(hook, hook.replace(";\n", ";\n\t\t\tif(!data)return TJS_E_MEMBERNOTFOUND;\n"))
        # If the property handler declined an operation after modifying
        # the dictionary, resolve the name again before the default path.
        key = "tjs_error TJS_INTF_METHOD\ntTJSCustomObject::Operation("
        pos = s.index(key)
        block = "\n\t}\n\n\n\tCheckObjectClosureRemove(GetValue(data));"
        loc = s.index(block, pos)
        s = (
            s[:loc]
            + """
        data = Find(membername, hint);
        if(!data) return TJS_E_MEMBERNOTFOUND;"""
            + s[loc:]
        )
    elif name == "tjsInterCodeGen.cpp":
        replace(
            '#include "tjsConstArrayData.h"', '#include "tjsConstArrayData.h"\n#include "vn_scope.inc"'
        )
        last = "TJSDebuggerClearLocalVariable( GetClassName().c_str(), GetName(), Block->GetName(), FunctionRegisterCodePoint );"
        replace(last, last + "\n\tvntjs::Scope::enter(this);")
        replace("Block->Remove(this);", "vntjs::Scope::leave(this);\n\tBlock->Remove(this);")
        # A parent can still need its block to unregister during Finalize.
        drop = "if(ContextType!=ctTopLevel && Block) Block->Release();"
        replace(drop, "// Drop the block reference after releasing Parent.")
        line = "Parent = NULL;\n\t}\n\tinherited::Finalize();"
        replace(line, line.replace("inherited::Finalize();", drop + "\n\tinherited::Finalize();"))
    else:
        replace(start, start + "\nbool VnrBindFresh(tTJSCustomObject&,iTJSDispatch2*,bool,bool);")
        marker = "// a class to receive member callback from class"
        if name == "tjsNative.cpp":
            marker1 = "if(objthis && objthis == TJSNativeClassCreatingInstance)"
            replace(
                marker1,
                "const bool freshNative=(objthis && objthis == TJSNativeClassCreatingInstance);\n\tif(freshNative)",
            )
        branch = (
            "if(VnrBindFresh(*this,objthis,false,freshNative)) return TJS_S_OK;"
            if name == "tjsNative.cpp"
            else "if(VnrBindFresh(*this,dest,true,false)) return;"
        )
        replace(marker, branch + "\n\t" + marker)
        if name == "tjsInterCodeExec.cpp":
            replace('#include "tjsOctPack.h"', '#include "tjsOctPack.h"\n#include <type_traits>')
            replace(
                "tjs_int tTJSInterCodeContext::ExecuteCode(",
                '#include "vn_registers.inc"\n\ntjs_int tTJSInterCodeContext::ExecuteCode(',
            )
            for area in ("da", "ra"):
                replace(
                    f"TJS_GET_VM_REG(ra, code[1]).CopyRef(TJS_GET_VM_REG({area}, code[2]));",
                    f"VnrRegisters::copy(TJS_GET_VM_REG(ra, code[1]), TJS_GET_VM_REG({area}, code[2]));",
                )
            replace(
                "TJS_GET_VM_REG(ra, code[1]).increment();",
                "VnrRegisters::increment(TJS_GET_VM_REG(ra, code[1]));",
            )
            replace(
                "flag = TJS_GET_VM_REG(ra, code[1]).GreaterThan(",
                "flag = VnrRegisters::less(TJS_GET_VM_REG(ra, code[1]),",
            )
            op = "TJS_GET_VM_REG(ra, code[1]).rope(TJS_GET_VM_REG(ra, code[2]));"
            replace(
                op,
                "if(!VnrRegisters::update<VM_##vmcode>(TJS_GET_VM_REG(ra, code[1]), TJS_GET_VM_REG(ra, code[2]))) "
                + op,
            )
    return s


def stage(directory, out, mode):
    if mode not in ("OFF", "ON", "AUTO"):
        raise ValueError("expected AUTO, ON or OFF")
    if mode == "OFF":
        return False
    if out.resolve().is_relative_to(directory.resolve()):
        raise ValueError("staging must be outside the upstream source tree")
    inputs = {}
    for name, digest in CHECKED.items():
        path = directory / name
        data = (
            path.read_bytes().removeprefix(b"\xef\xbb\xbf").replace(b"\r\n", b"\n")
            if path.is_file()
            else b""
        )
        if hashlib.sha256(data).hexdigest() != digest:
            msg = "Unknown KiriKiri Z source: " + name
            if mode == "ON":
                raise RuntimeError(msg + ". Review it before enabling VN_TJS_OPTIMIZE.")
            print(msg + ". Using unmodified TJS2.", file=sys.stderr)
            return False
        if name in UNITS:
            inputs[name] = data.decode("utf-8")
    staged = {name: adapt(name, inputs[name]).encode("utf-8") for name in UNITS}
    out.mkdir(parents=True, exist_ok=True)
    for name, data in staged.items():
        dst = out / name
        if dst.resolve() == (directory / name).resolve():
            raise ValueError("output cannot be the source tree")
        if not dst.exists() or dst.read_bytes() != data:
            temp = dst.with_suffix(".tmp")
            temp.write_bytes(data)
            temp.replace(dst)
    return True


if __name__ == "__main__":
    print("ON" if stage(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]) else "OFF")
