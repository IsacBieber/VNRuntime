; An original two-ending short. Macro expansion is local to this chapter.
@macro name=lamp
@image layer=%n storage=%lamp|small left=%x top=%y|640 opacity=0
@endmacro
@macro name=rise
@move layer=%n time=%ms|2400 path=%to
@endmacro
*start
@image layer=base storage=night
@playbgm storage=nocturne volume=32
@name text="澄"
最后一班船都走了，你还要等谁？[p]
@playse storage=relay volume=36
@lamp n=0 x=124 y=485 lamp=pair
@lamp n=1 x=378
@lamp n=2 x=718 y=555 lamp=gold
@lamp n=3 x=945
@lamp n=4 x=1284 lamp=pair
@rise n=0 to="(215,87,210)" ms=3100
@rise n=1 to="(480,224,244)" ms=1900
@rise n=2 to="(630,302,255)" ms=1550
@rise n=3 to="(873,144,220)"
@rise n=4 to="(1368,255,195)" ms=2750
@wm
@name text="我"
等邮差。爷爷说，岛上每年有一天，信是从天上来的。[p]
@call storage=lights target=*drift
@playse storage=signal volume=40
@bridge fn=tune arg=1 dest=f.v2
@if exp="f.v2 == 19"
灯塔下，第十九号信箱响了一声。那是爷爷以前用的号码。[p]
@else
海面上只剩下风声。[p]
[s]
@endif
信箱里躺着一个写了我名字的信封。
[link target=*open]拆开看看[endlink]
[link target=*send]先在背面写一句话[endlink]
[s]

*open
@name text="信纸"
小邮差，等你读到这里，替我去灯塔值一晚班吧。[p]
@name text="澄"
我带了两把椅子。今晚的船，一艘也不会数漏。[p]
@jump target=*morning

*send
@name text="我"
“今天的灯是我点的。你在对岸看见了吗？”[p]
@bridge fn=tune arg=1 dest=f.v3
@if exp="f.v3 == f.v2"
@playse storage=signal volume=40
对岸亮起一盏小灯，短短两下。爷爷说过，两下就是收到了。[p]
@endif
@jump target=*morning

*morning
@backlay
@freeimage layer=0 page=back
@freeimage layer=1 page=back
@freeimage layer=2 page=back
@freeimage layer=3 page=back
@freeimage layer=4 page=back
@image layer=base page=back storage=dawn
@trans method=crossfade time=1100
@wt
@playse storage=wave volume=45
@stopbgm time=850
@if exp="f.v3 == 19"
一封回信[p]
@else
十九号信箱[p]
@endif
[s]
