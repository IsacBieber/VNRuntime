// Independently authored stack program. Only the exported data goes through compileBGI.
const insns = [],
  labels = {};
const op = (t, fields = {}) => insns.push({ t, ...fields });
const arg = v => op(typeof v === 'number' ? 'd' : 's', { v });
const cmd = (name, ...args) => {
  args.forEach(arg);
  arg(name);
  op('c');
};
const say = (text, name = '') => {
  arg(name);
  arg(text);
  op('p', { n: 0 });
};
const branch = (key, slot, value) => {
  arg(slot);
  op('rv');
  arg(value);
  op('ar', { op: 'eq' });
  op('o', { v: key });
  op('jc', { m: 1 });
};
const jump = label => {
  op('o', { v: label });
  op('jmp');
};
const label = name => {
  labels[name] = insns.length;
  op('lbl', { v: name });
};
const option = (prompt, a, b) => {
  [a, b].forEach((s, i) => {
    op('bo', { v: 4 * i });
    arg(s);
    op('mv');
  });
  cmd('_SelectEx', 2, 0, prompt);
};
const bg = (s, ms = 0) => cmd('_DrawBG', s, 0, 0, 0, 0, 100, ms, 0);
const bgm = (s, v) => cmd('_PlayBGM', 0, s, 0, 0, v, 0);
const se = (s, v) => cmd('_PlaySE', 0, s, v, 64, 0, 0);
const put = (slot, value) => {
  arg(slot);
  arg(value);
  op('wv');
};
const ending = x => say(x, '潮汐电台');

label('start');
bg('dusk');
bgm('drift', 46);
say('今晚过后，岛上最后一座电台就要拆了。');
say('我来取走值班室的钥匙，却听见了自己的呼号。');
se('signal', 65);
cmd('_Wait', 380, 0);
say('观测站，听得到吗？', '岑遥');
say('听得很清楚。你在哪儿？', '我');
say('船刚过防波堤。再往前，雾就把航标全吃掉了。', '岑遥');
say('我按下灯塔的电源。两只方向键，一只指向外海，一只指向旧港。');
option('把灯转向哪里？', '照向外海，给船引路', '照向旧港，找回码头');
branch('bay', 0, 1);
put(1, 1);
cmd('VN_Image', 1, 'beamsea', 0, 0, 255);
se('relay', 58);
say('灯光扫过海面。一只小船出现在光束的尽头。');
cmd('VN_Image', 2, 'boat', 90, 0, 255);
cmd('VN_Move', 2, 265, 0, 255, 760);
say('看到了。原来离家还有这么远。', '岑遥');
cmd('VN_Host', 'tune', 1, 2);
jump('later');
label('bay');
put(1, 2);
cmd('VN_Image', 1, 'beambay', 0, 0, 255);
se('relay', 58);
say('光束越过礁石。旧码头上，生锈的站牌还立着。');
say('那块牌子……我小时候总坐在下面等你。', '岑遥');
cmd('VN_Host', 'tune', 2, 2);
label('later');
cmd('VN_Call', 'nightfall');
say('拆掉电台以后，这个频率会留给谁？', '岑遥');
say('我握住话筒，听见拇指下开关轻轻作响。');
option('最后一次发报。', '告诉她，明晚我还在', '把话筒递给海浪');
branch('listen', 0, 1);
se('signal', 65);
say('明晚，还是这个时间。收音机别关。', '我');
branch('morning', 2, 19);
say('天亮前，我们把两台旧收音机搬到了码头。');
ending('结局二　两个人的候船室');
op('ret');
label('listen');
cmd('_StopBGM', 0);
se('wave', 66);
say('海浪涌进话筒。过了几秒，另一片海浪从扬声器里涌了回来。');
branch('door', 2, 19);
say('我把这一分钟的声音录下来，在盒子上写了两个字，故乡。');
ending('结局四　潮声档案');
op('ret');
label('door');
say('两阵潮声越来越近。最后，我听见有人在门外收伞。');
ending('结局三　同一片海');
op('ret');
label('morning');
say('那我就每天回来一点，直到不用电台也能听到你。', '岑遥');
bg('dawn', 880);
say('第二天清晨，窗台上多了一副亲手焊好的天线。');
ending('结局一　明日同频');
op('ret');
label('nightfall');
cmd('VN_Image', 1, 0, 0, 0, 255);
cmd('VN_Image', 2, 0, 0, 0, 255);
bg('night', 920);
bgm('nocturne', 48);
say('星星亮起来了。值班簿只剩最后一格。');
cmd('VN_Return');
op('ret');

export default { id: 'radio', labels, insns };
