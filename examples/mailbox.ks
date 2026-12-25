; The KAG main chapter calls a BGI chapter and reads its state.
*start
@image layer=base storage=evening
@call storage=counter.json target=*start
@if exp="f.v4 == 42"
要把它寄给谁？
[link target=*child]十岁的自己[endlink]
[link target=*older]十年后的自己[endlink]
[s]
@else
未收到邮戳。[p]
[s]
@endif
*child
[name text="寄语"]你折的那只纸船，真的漂到了大海。[p]
纸船到岸[p]
[s]
*older
[name text="寄语"]别忘了回岛上收信。我会从今天开始写。[p]
十年之约[p]
[s]
