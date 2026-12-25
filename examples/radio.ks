;潮汐电台 · KAG 标签版本
*start|十七点四十
@image layer=base storage=dusk
@playbgm storage=drift volume=46
今晚过后，岛上最后一座电台就要拆了。[p]
我来取走值班室的钥匙，却听见了自己的呼号。[p]
@playse storage=signal volume=65
@wait time=380
[name text="岑遥"]观测站，听得到吗？[p]
[name text="我"]听得很清楚。你在哪儿？[p]
[name text="岑遥"]船刚过防波堤。再往前，雾就把航标全吃掉了。[p]
我按下灯塔的电源。两只方向键，一只指向外海，一只指向旧港。[p]
把灯转向哪里？
[link target=*sea]照向外海，给船引路[endlink]
[link target=*bay]照向旧港，找回码头[endlink]
[s]

*sea
@eval exp="f.v1 = 1"
@image layer=0 storage=beamsea
@playse storage=relay volume=58
灯光扫过海面。一只小船出现在光束的尽头。[p]
@image layer=1 storage=boat left=90 top=0
@move layer=1 time=760 path="(265,0,255)"
@wm
[name text="岑遥"]看到了。原来离家还有这么远。[p]
@jump target=*later

*bay
@eval exp="f.v1 = 2"
@image layer=0 storage=beambay
@playse storage=relay volume=58
光束越过礁石。旧码头上，生锈的站牌还立着。[p]
[name text="岑遥"]那块牌子……我小时候总坐在下面等你。[p]

*later
@bridge fn=tune arg=f.v1 dest=f.v2
@call target=*nightfall
[name text="岑遥"]拆掉电台以后，这个频率会留给谁？[p]
我握住话筒，听见拇指下开关轻轻作响。[p]
最后一次发报。
[link target=*speak]告诉她，明晚我还在[endlink]
[link target=*listen]把话筒递给海浪[endlink]
[s]

*speak
@playse storage=signal volume=65
[name text="我"]明晚，还是这个时间。收音机别关。[p]
@if exp="f.v2 == 19"
[name text="岑遥"]那我就每天回来一点，直到不用电台也能听到你。[p]
@jump target=*morning
@else
天亮前，我们把两台旧收音机搬到了码头。[p]
[name text="潮汐电台"]结局二　两个人的候船室[p]
[s]
@endif

*listen
@stopbgm time=400
@playse storage=wave volume=66
海浪涌进话筒。过了几秒，另一片海浪从扬声器里涌了回来。[p]
@if exp="f.v2 == 19"
两阵潮声越来越近。最后，我听见有人在门外收伞。[p]
[name text="潮汐电台"]结局三　同一片海[p]
@else
我把这一分钟的声音录下来，在盒子上写了两个字，故乡。[p]
[name text="潮汐电台"]结局四　潮声档案[p]
@endif
[s]

*morning
@backlay
@image layer=base page=back storage=dawn
@trans method=crossfade time=880
@wt
第二天清晨，窗台上多了一副亲手焊好的天线。[p]
[name text="潮汐电台"]结局一　明日同频[p]
[s]

*nightfall
@backlay
@freeimage layer=0 page=back
@freeimage layer=1 page=back
@image layer=base page=back storage=night
@trans method=crossfade time=920
@wt
@playbgm storage=nocturne volume=48
星星亮起来了。值班簿只剩最后一格。[p]
@return
