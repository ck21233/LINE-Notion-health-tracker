// 端到端流程測試：用假的 Notion / LINE 跑真正的 src/ 程式。
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeFakeNotion, loadApp, setupScreenshotDbs } from './harness.mjs';

const UID = 'Utestuser000000000000000000000001';
// 2026-12-08 12:00 台北時間
const NOON = Date.UTC(2026, 11, 8, 4, 0, 0);

function setup() {
  const notion = makeFakeNotion();
  const ids = setupScreenshotDbs(notion);
  const app = loadApp({ notion, now: NOON });
  app.props.LINE_CHANNEL_ACCESS_TOKEN = 'line-token';
  app.props.NOTION_TOKEN = 'notion-token';
  app.props.WEBHOOK_KEY = 'secret';
  app.props.USERS = JSON.stringify({
    [UID]: { name: '測試', daily: `https://www.notion.so/ws/Health-${ids.daily}?v=123`, meal: ids.meal, food: ids.food },
  });
  // 食物庫既有資料
  notion.createPage(ids.food, {
    食物名稱: { title: [{ text: { content: '鮪魚飯糰' } }] },
    '熱量 (kcal)': { number: 193 }, '蛋白質 (g)': { number: 5.1 }, '脂肪 (g)': { number: 0.9 }, '碳水 (g)': { number: 32.9 }, '鈉 (mg)': { number: 201 },
  });
  notion.createPage(ids.food, { 食物名稱: { title: [{ text: { content: '大蒜雞胸肉' } }] }, '熱量 (kcal)': { number: 223.8 }, '蛋白質 (g)': { number: 42.3 } });
  notion.createPage(ids.food, { 食物名稱: { title: [{ text: { content: '湖鹽雞胸肉' } }] }, '熱量 (kcal)': { number: 232.6 }, '蛋白質 (g)': { number: 42.3 } });

  const send = (text) => {
    app.lineCalls.length = 0;
    app.run(`doPost(${JSON.stringify({
      parameter: { key: 'secret' },
      postData: { contents: JSON.stringify({ events: [{ type: 'message', webhookEventId: Math.random().toString(), replyToken: 'rt', source: { type: 'user', userId: UID }, message: { type: 'text', text } }] }) },
    })})`);
    const reply = app.lineCalls.find((c) => c.url.endsWith('/message/reply'));
    assert.ok(reply, '應該要回覆訊息：' + text);
    return reply.body.messages;
  };
  const lastText = (msgs) => msgs[msgs.length - 1].text;
  const live = (db) => Object.values(notion.pages).filter((p) => p.dbId === db && !p.archived);
  return { notion, ids, app, send, lastText, live };
}

test('食物庫品項：寫入飲食明細並關聯到當天，建立每日紀錄', () => {
  const { send, lastText, live, ids, notion } = setup();
  const t = lastText(send('早餐 鮪魚飯糰 x2'));
  assert.match(t, /早餐：鮪魚飯糰 ×2/);
  assert.match(t, /386 kcal/);
  assert.match(t, /今日累計/);

  const days = live(ids.daily);
  assert.equal(days.length, 1);
  assert.equal(notion.val(days[0], 'Title'), '261208');
  assert.equal(notion.val(days[0], '日期'), '2026-12-08');

  const meals = live(ids.meal);
  assert.equal(meals.length, 1);
  const m = meals[0];
  assert.equal(notion.val(m, '吃了啥?'), '鮪魚飯糰 ×2');
  assert.equal(notion.val(m, '熱量 (kcal)'), 386);
  assert.equal(notion.val(m, '蛋白質 (g)'), 10.2);
  assert.equal(notion.val(m, '鈉 (mg)'), 402);
  assert.deepEqual(notion.val(m, '餐別'), { name: '早餐' });
  assert.deepEqual(notion.val(m, '估算方式'), { name: '食物庫' });
  assert.deepEqual(notion.val(m, '每日記錄'), [{ id: days[0].id }]);
});

test('手動輸入新食物：自動存進食物庫；撤銷會一起移除', () => {
  const { send, lastText, live, ids, notion } = setup();
  const t = lastText(send('點心 大腸包小腸 550/17/30/58/950/1.5'));
  assert.match(t, /已存進食物庫/);
  const food = live(ids.food).find((p) => notion.val(p, '食物名稱') === '大腸包小腸');
  assert.ok(food);
  assert.equal(notion.val(food, '膳食纖維 (g)'), 1.5);
  assert.deepEqual(notion.val(live(ids.meal)[0], '估算方式'), { name: '手動輸入' });

  assert.match(lastText(send('撤銷')), /已撤銷：點心 大腸包小腸/);
  assert.equal(live(ids.meal).length, 0);
  assert.ok(!live(ids.food).some((p) => notion.val(p, '食物名稱') === '大腸包小腸'));
  assert.match(lastText(send('撤銷')), /沒有可以撤銷/);
});

test('食物庫找不到 → 提示輸入格式；多個符合 → 按鈕選擇', () => {
  const { send, lastText } = setup();
  assert.match(lastText(send('午餐 牛肉麵')), /找不到「牛肉麵」/);
  const msgs = send('午餐 雞胸肉 x2');
  assert.match(lastText(msgs), /2 個項目符合/);
  const labels = msgs[0].quickReply.items.map((i) => i.action.text);
  assert.deepEqual(labels.sort(), ['午餐 大蒜雞胸肉 x2', '午餐 湖鹽雞胸肉 x2']);
});

test('只打食物名稱 → 餐別按鈕（中午先建議午餐）', () => {
  const { send, lastText } = setup();
  const msgs = send('鮪魚飯糰');
  assert.match(lastText(msgs), /記在哪一餐/);
  assert.equal(msgs[0].quickReply.items[0].action.text, '午餐 鮪魚飯糰');
  assert.match(lastText(send('你好')), /看不懂/);
});

test('多行一次記錄', () => {
  const { send, lastText, live, ids } = setup();
  const t = lastText(send('早餐 鮪魚飯糰\n高纖豆漿300ml 118.2/11.7/5.4/9.6\n水 500'));
  assert.equal(live(ids.meal).length, 2);
  assert.match(t, /飲水 \+500 ml → 今天共 500/);
  assert.match(t, /311.2 \/ 2000 kcal/);
});

test('身體數據：累加、覆寫、與上次比較、撤銷還原', () => {
  const { send, lastText, live, ids, notion, app } = setup();
  // 前一天的體重
  app.clock.now = NOON - 86400000;
  send('體重 108');
  app.clock.now = NOON;
  const t = lastText(send('體重 107.1'));
  assert.match(t, /上次 108，-0.9/);

  send('水 500');
  send('水 300');
  const day = live(ids.daily).find((p) => notion.val(p, '日期') === '2026-12-08');
  assert.equal(notion.val(day, '飲水量'), 800);
  send('撤銷');
  assert.equal(notion.val(day, '飲水量'), 500);
  send('睡 7.5');
  assert.equal(notion.val(day, '睡眠時間'), 7.5);
  send('備註 聚餐');
  send('備註 喝酒');
  assert.equal(notion.val(day, '備註'), '聚餐；喝酒');
});

test('凌晨 4 點前算前一天', () => {
  const { send, live, ids, notion, app } = setup();
  app.clock.now = Date.UTC(2026, 11, 8, 18, 30); // 台北 12/9 02:30
  send('宵夜 鮪魚飯糰');
  assert.equal(notion.val(live(ids.meal)[0], '日期'), '2026-12-08');
});

test('今日小結與目標', () => {
  const { send, lastText } = setup();
  send('目標 熱量 1800 蛋白 120');
  send('早餐 鮪魚飯糰');
  send('體重 107.1');
  const t = lastText(send('今天'));
  assert.match(t, /12\/8（二）/);
  assert.match(t, /熱量 193 \/ 1800 kcal/);
  assert.match(t, /早餐（193 kcal）：①鮪魚飯糰/);
  assert.match(t, /體重 107.1 kg/);
  assert.match(t, /還可以吃 1607 kcal/);
  assert.match(lastText(send('目標')), /熱量：1800 kcal/);
});

test('查詢與新增食物', () => {
  const { send, lastText } = setup();
  assert.match(lastText(send('查 雞胸')), /2 筆/);
  assert.match(lastText(send('新增食物 茶葉蛋 70/6/5/1')), /已存進食物庫/);
  assert.match(lastText(send('新增食物 茶葉蛋 70/6/5/1')), /已經有/);
  assert.match(lastText(send('早餐 茶葉蛋')), /70 kcal/);
});

test('圖表：資料不足與正常產生', () => {
  const { send, lastText, app } = setup();
  assert.match(lastText(send('體重圖')), /資料還不夠/);
  for (let i = 5; i >= 0; i--) {
    app.clock.now = NOON - i * 86400000;
    send(`體重 ${110 - i * 0.5}`);
    send('早餐 鮪魚飯糰');
    send(`水 ${1500 + i * 100}`);
  }
  app.clock.now = NOON;
  send('體脂 30');
  send('目標 體重 95');

  let msgs = send('體重圖');
  assert.equal(msgs[0].type, 'image');
  assert.equal(msgs[0].originalContentUrl, 'https://lh3.googleusercontent.com/d/file1');
  assert.match(lastText(msgs), /起：107.5 kg → 最近：110 kg（\+2.5）/);
  assert.doesNotMatch(lastText(msgs), /體脂/, '體脂只有 1 天，不畫第二張圖');
  assert.equal(msgs.filter((m) => m.type === 'image').length, 1);
  const w = app.charts.rendered.at(-1);
  assert.deepEqual(w.table.cols, ['日期', '體重', '目標體重']);
  assert.equal(w.table.rows.length, 6);

  msgs = send('熱量圖 14');
  assert.equal(msgs[0].type, 'image');
  assert.match(lastText(msgs), /平均 193 kcal/);

  msgs = send('營養圖');
  assert.equal(app.charts.rendered.at(-1).stacked, true);

  msgs = send('生活圖');
  assert.equal(msgs.filter((m) => m.type === 'image').length, 1, '只有喝水有 2 天以上的資料');
  assert.match(lastText(msgs), /睡眠|😴 還沒有紀錄/);
});

test('未開通的使用者不會主動收到自己的 ID；webhook key 錯誤會被忽略', () => {
  const { app } = setup();
  app.lineCalls.length = 0;
  const ev = (uid) => JSON.stringify({ events: [{ type: 'message', replyToken: 'rt', source: { type: 'user', userId: uid }, message: { type: 'text', text: '今天' } }] });
  app.run(`doPost(${JSON.stringify({ parameter: { key: 'secret' }, postData: { contents: ev('Ustranger') } })})`);
  assert.doesNotMatch(app.lineCalls[0].body.messages[0].text, /Ustranger/);
  assert.match(app.lineCalls[0].body.messages[0].text, /請輸入管理員給你的 6 碼邀請碼/);

  app.lineCalls.length = 0;
  app.run(`doPost(${JSON.stringify({ parameter: { key: 'wrong' }, postData: { contents: ev(UID) } })})`);
  assert.equal(app.lineCalls.length, 0);
});

test('Notion ID 解析', () => {
  const { app } = setup();
  const n = (s) => app.run(`normalizeNotionId_(${JSON.stringify(s)})`);
  assert.equal(n('https://www.notion.so/myws/abc-2c1a0f3e5b7d4c9a8e6f1b2c3d4e5f60?v=1111111111111111aaaaaaaaaaaaaaaa'), '2c1a0f3e5b7d4c9a8e6f1b2c3d4e5f60');
  assert.equal(n('2c1a0f3e-5b7d-4c9a-8e6f-1b2c3d4e5f60'), '2c1a0f3e5b7d4c9a8e6f1b2c3d4e5f60');
  assert.equal(n('https://www.notion.so/2c1a0f3e5b7d4c9a8e6f1b2c3d4e5f60'), '2c1a0f3e5b7d4c9a8e6f1b2c3d4e5f60');
});

test('撤銷紀錄只存欄位 key，不存 Notion 欄位名稱', () => {
  const { send, app } = setup();
  send('水 500');
  send('備註 聚餐');
  const stack = JSON.parse(app.props['undo:' + UID]);
  assert.deepEqual(stack.map((a) => a.type), ['day', 'day']);
  assert.deepEqual(stack[0].prev, { water: null });
  assert.deepEqual(stack[1].prev, { note: '' });
  assert.ok(!JSON.stringify(stack).includes('飲水量'));
});

test('舊格式的撤銷紀錄仍可還原', () => {
  const { send, lastText, live, ids, notion, app } = setup();
  send('水 800');
  const day = live(ids.daily)[0];
  // 升級前留下的撤銷紀錄：存 Notion 頁面 ID 與欄位名稱
  app.props['undo:' + UID] = JSON.stringify([
    { type: 'props', db: 'daily', page: day.id, changes: [{ field: '飲水量', prev: 300 }], label: '飲水 +500' },
  ]);
  assert.match(lastText(send('撤銷')), /已撤銷：飲水 \+500/);
  assert.equal(notion.val(day, '飲水量'), 300);
});

test('撤銷備註會還原成原本的內容', () => {
  const { send, live, ids, notion } = setup();
  send('備註 聚餐');
  send('備註 喝酒');
  const day = live(ids.daily)[0];
  send('撤銷');
  assert.equal(notion.val(day, '備註'), '聚餐');
  send('撤銷');
  assert.equal(notion.val(day, '備註'), '');
});

// 待確認動作：用「備註」暫時模擬一個需要確認的指令（規格一第 5 節的數值檢查會真正用到）
function setupConfirm() {
  const s = setup();
  s.app.run(`
    const realRunCommand = runCommand_;
    runCommand_ = function (ctx, cmd, date) {
      if (cmd.type === 'note' && !cmd.confirmed) return { text: '🤔 確定要加備註嗎？', confirm: { cmd: cmd, date: date } };
      return realRunCommand(ctx, cmd, date);
    };
  `);
  const note = () => {
    const day = s.live(s.ids.daily)[0];
    return day ? s.notion.val(day, '備註') : null;
  };
  return Object.assign(s, { note });
}

test('待確認動作：回「確定」才執行', () => {
  const { send, lastText, note } = setupConfirm();
  const msgs = send('備註 聚餐');
  assert.match(lastText(msgs), /確定要加備註/);
  assert.deepEqual(msgs[0].quickReply.items.map((i) => i.action.text), ['確定', '取消確認']);
  assert.ok(!note());
  assert.match(lastText(send('確定')), /已加入備註：聚餐/);
  assert.equal(note(), '聚餐');
  assert.match(lastText(send('確定')), /沒有需要確認的動作/);
});

test('待確認動作：「取消」是取消確認，不會撤銷上一筆', () => {
  const { send, lastText, live, ids, note } = setupConfirm();
  send('早餐 鮪魚飯糰');
  send('備註 聚餐');
  assert.match(lastText(send('取消')), /已取消/);
  assert.equal(live(ids.meal).length, 1, '早餐還在');
  assert.ok(!note());
  // 沒有待確認動作時，「取消」仍然是撤銷
  assert.match(lastText(send('取消')), /已撤銷：早餐 鮪魚飯糰/);
  assert.match(lastText(send('取消確認')), /沒有需要確認的動作/);
});

test('待確認動作：傳其他指令就放棄；超過時間就失效', () => {
  const { send, lastText, app, note } = setupConfirm();
  send('備註 聚餐');
  send('水 500');
  assert.match(lastText(send('確定')), /沒有需要確認的動作/);
  assert.ok(!note());

  send('備註 喝酒');
  app.clock.now += 11 * 60000;
  assert.match(lastText(send('確定')), /超過 10 分鐘/);
  assert.ok(!note());
});

test('補登：日期換算', () => {
  const { app } = setup();
  const r = (ref, today, forWrite = true) => JSON.parse(JSON.stringify(app.run(`resolveDateRef_(${JSON.stringify(ref)}, ${JSON.stringify(today)}, ${forWrite})`)));
  assert.deepEqual(r({ offset: -1 }, '2026-12-08'), { date: '2026-12-07' });
  assert.deepEqual(r({ year: null, month: 12, day: 30 }, '2027-01-02'), { date: '2026-12-30' }, '跨年');
  assert.deepEqual(r({ year: null, month: 12, day: 8 }, '2026-12-08'), { date: '2026-12-08' });
  assert.match(r({ year: 2026, month: 12, day: 9 }, '2026-12-08').error, /不能記未來/);
  assert.match(r({ year: null, month: 2, day: 30 }, '2026-12-08').error, /沒有 2\/30/);
  assert.deepEqual(r({ year: null, month: 2, day: 29 }, '2029-01-05', false), { date: '2028-02-29' }, '閏年');
  assert.deepEqual(r({ year: null, month: 11, day: 7 }, '2026-12-08'), { date: '2026-11-07' }, '剛好 31 天');
  assert.match(r({ year: null, month: 11, day: 6 }, '2026-12-08').error, /31 天/);
  assert.deepEqual(r({ year: null, month: 11, day: 6 }, '2026-12-08', false), { date: '2026-11-06' }, '看小結不受補登上限限制');
});

test('補登飲食：寫到指定日期，回覆標示日期與當天累計', () => {
  const { send, lastText, live, ids, notion } = setup();
  const t = lastText(send('昨天 晚餐 鮪魚飯糰'));
  assert.match(t, /晚餐（12\/7（一） 補登）：鮪魚飯糰/);
  assert.match(t, /📊 12\/7（一） 累計/);
  const m = live(ids.meal)[0];
  assert.equal(notion.val(m, '日期'), '2026-12-07');
  const day = live(ids.daily).find((p) => notion.val(p, '日期') === '2026-12-07');
  assert.deepEqual(notion.val(m, '每日記錄'), [{ id: day.id }]);
  assert.match(lastText(send('撤銷')), /已撤銷：12\/7 晚餐 鮪魚飯糰/);
  assert.equal(live(ids.meal).length, 0);
});

test('補登：多行混合今天與過去，各自顯示累計', () => {
  const { send, lastText, live, ids, notion } = setup();
  const t = lastText(send('早餐 鮪魚飯糰\n12/6 午餐 鮪魚飯糰\n晚餐 鮪魚飯糰'));
  const dates = live(ids.meal).map((p) => notion.val(p, '日期')).sort();
  assert.deepEqual(dates, ['2026-12-06', '2026-12-06', '2026-12-08']);
  assert.match(t, /📊 今日累計\n🔥 193 /);
  assert.match(t, /📊 12\/6（日） 累計\n🔥 386 /);
});

test('補登身體數據與備註，凌晨 4 點前的「昨天」是前兩個日曆天', () => {
  const { send, lastText, live, ids, notion, app } = setup();
  let t = lastText(send('昨天 水 500'));
  assert.match(t, /📅 12\/7（一） 補登/);
  assert.match(t, /當天共 500/);
  send('昨天 備註 聚餐');
  const day = live(ids.daily).find((p) => notion.val(p, '日期') === '2026-12-07');
  assert.equal(notion.val(day, '飲水量'), 500);
  assert.equal(notion.val(day, '備註'), '聚餐');
  assert.match(lastText(send('撤銷')), /已撤銷：12\/7 備註/);

  app.clock.now = Date.UTC(2026, 11, 8, 18, 30); // 台北 12/9 02:30，邏輯上還是 12/8
  send('昨天 睡 7');
  const d7 = live(ids.daily).find((p) => notion.val(p, '日期') === '2026-12-07');
  assert.equal(notion.val(d7, '睡眠時間'), 7);
});

test('補登：未來、超過 31 天、不適用的指令都會擋下', () => {
  const { send, lastText, live, ids } = setup();
  assert.match(lastText(send('12/9 水 500')), /不能記未來的日期/);
  assert.match(lastText(send('2026/10/1 水 500')), /只能補登 31 天內/);
  assert.match(lastText(send('昨天 目標 熱量 1800')), /日期只能加在/);
  assert.equal(live(ids.daily).length, 0);
});

test('補登：只打食物名稱時，餐別按鈕帶日期；找不到時範例也帶日期', () => {
  const { send, lastText } = setup();
  const msgs = send('昨天 鮪魚飯糰');
  assert.match(lastText(msgs), /記在 12\/7（一） 的哪一餐/);
  assert.equal(msgs[0].quickReply.items[0].action.text, '12/7 早餐 鮪魚飯糰');
  assert.match(lastText(send('昨天 午餐 牛肉麵')), /12\/7 午餐 牛肉麵 550\/17\/30\/58/);
  const multi = send('昨天 午餐 雞胸肉');
  assert.ok(multi[0].quickReply.items.every((i) => i.action.text.startsWith('12/7 午餐 ')));
});

test('看指定日期的小結', () => {
  const { send, lastText } = setup();
  send('12/6 早餐 鮪魚飯糰');
  assert.match(lastText(send('12/6')), /12\/6（日） 健康小結[\s\S]*早餐（193 kcal）/);
  assert.match(lastText(send('前天')), /12\/6（日） 健康小結/);
  assert.match(lastText(send('2026/10/1')), /10\/1（四） 健康小結/);
});

// ---------------- 修改與刪除 ----------------

function setupEdit() {
  const s = setup();
  const post = (data) => {
    s.app.lineCalls.length = 0;
    s.app.run(`doPost(${JSON.stringify({
      parameter: { key: 'secret' },
      postData: { contents: JSON.stringify({ events: [{ type: 'postback', webhookEventId: Math.random().toString(), replyToken: 'rt', source: { type: 'user', userId: UID }, postback: { data: typeof data === 'string' ? data : JSON.stringify(data) } }] }) },
    })})`);
    return s.app.lineCalls.find((c) => c.url.endsWith('/message/reply')).body.messages;
  };
  const meals = () => s.live(s.ids.meal);
  const byName = (prefix) => meals().find((p) => s.notion.val(p, '吃了啥?').startsWith(prefix));
  const quickOf = (msgs) => msgs[msgs.length - 1].quickReply.items.map((i) => i.action);
  return Object.assign(s, { post, meals, byName, quickOf });
}

test('修改列表：卡片模式（預設）', () => {
  const { send, quickOf, byName } = setupEdit();
  send('早餐 鮪魚飯糰');
  send('午餐 大蒜雞胸肉 x2');
  send('水 500');
  const msgs = send('修改');
  const flex = msgs[msgs.length - 1];
  assert.equal(flex.type, 'flex');
  assert.match(flex.altText, /12\/8 的紀錄，共 2 筆飲食/);
  const body = flex.contents.body.contents;
  const rows = body.filter((b) => b.type === 'box');
  assert.equal(rows.length, 3, '2 筆飲食＋1 行身體數據');
  assert.match(rows[0].contents[0].text, /① 🍳 早餐 鮪魚飯糰/);
  assert.deepEqual(JSON.parse(rows[0].action.data), { type: 'mealMenu', id: byName('鮪魚飯糰').id });
  assert.match(rows[2].contents[0].text, /飲水 500 ml/);
  assert.deepEqual(JSON.parse(flex.contents.footer.contents[0].action.data), { type: 'editList', date: '2026-12-08', mode: 'text' });
  assert.ok(quickOf(msgs).length > 0, 'Quick Reply 放在最後一則');
});

test('修改列表：文字模式與個人預設', () => {
  const { send, post, lastText, quickOf } = setupEdit();
  send('早餐 鮪魚飯糰');
  let msgs = post({ type: 'editList', date: '2026-12-08', mode: 'text' });
  assert.match(lastText(msgs), /1\. 🍳 早餐 鮪魚飯糰 193 kcal/);
  const labels = quickOf(msgs).map((a) => a.label);
  assert.deepEqual(labels, ['✏️ 1 鮪魚飯糰', '⚖️ 身體數據', '🗂 卡片模式']);
  assert.equal(quickOf(msgs)[0].type, 'postback');

  assert.match(lastText(send('列表 文字')), /預設用文字模式/);
  msgs = send('修改');
  assert.equal(msgs[msgs.length - 1].type, 'text');
  send('列表 卡片');
  msgs = send('修改');
  assert.equal(msgs[msgs.length - 1].type, 'flex');
});

test('文字模式超過 11 筆：Quick Reply 不超過 13 個', () => {
  const { send, post, lastText, quickOf } = setupEdit();
  send(Array.from({ length: 13 }, () => '早餐 鮪魚飯糰').join('\n'));
  const msgs = post({ type: 'editList', date: '2026-12-08', mode: 'text' });
  assert.equal(quickOf(msgs).length, 13);
  assert.match(lastText(msgs), /13\. 🍳 早餐 鮪魚飯糰/);
  assert.match(lastText(msgs), /按鈕只列前 11 筆/);
});

test('刪除 2：依最近一次列表的編號，可以撤銷', () => {
  const { send, lastText, meals, byName } = setupEdit();
  send('早餐 鮪魚飯糰');
  send('午餐 大蒜雞胸肉');
  send('修改');
  assert.match(lastText(send('刪除 2')), /已刪除：午餐 大蒜雞胸肉/);
  assert.equal(meals().length, 1);
  assert.match(lastText(send('刪除 2')), /已經刪除了/);
  assert.match(lastText(send('撤銷')), /已撤銷：刪除 午餐 大蒜雞胸肉（已復原）/);
  assert.ok(byName('大蒜雞胸肉'));
  assert.match(lastText(send('刪除 9')), /列表只有 2 筆/);
});

test('看完小結可以直接用編號；小結有「修改紀錄」按鈕', () => {
  const { send, lastText, meals, quickOf } = setupEdit();
  send('晚餐 鮪魚飯糰');
  send('早餐 大蒜雞胸肉');
  const msgs = send('今天');
  assert.match(lastText(msgs), /早餐（223.8 kcal）：①大蒜雞胸肉/);
  assert.match(lastText(msgs), /晚餐（193 kcal）：②鮪魚飯糰/);
  assert.deepEqual(JSON.parse(quickOf(msgs)[0].data), { type: 'editList', date: '2026-12-08' });
  send('刪除 1');
  assert.deepEqual(meals().map((p) => p.properties['吃了啥?'].title[0].plain_text), ['鮪魚飯糰']);
});

test('列表過期：重新顯示今天的列表，不會誤刪', () => {
  const { send, lastText, meals, app } = setupEdit();
  send('早餐 鮪魚飯糰');
  send('修改');
  app.clock.now += 31 * 60000;
  const msgs = send('刪除 1');
  assert.match(msgs[0].text, /列表已超過 30 分鐘/);
  assert.equal(msgs[msgs.length - 1].type, 'flex');
  assert.equal(meals().length, 1);
});

test('改份量：舊紀錄從名稱解析份量；有「份量」欄位就寫入', () => {
  const { send, lastText, byName, notion, ids, app } = setupEdit();
  send('午餐 大蒜雞胸肉 x2');
  send('修改');
  let t = lastText(send('改 1 x1'));
  assert.match(t, /大蒜雞胸肉 ×2 → 大蒜雞胸肉/);
  assert.match(t, /今日累計\n🔥 223.8 /);
  let p = byName('大蒜雞胸肉');
  assert.equal(notion.val(p, '吃了啥?'), '大蒜雞胸肉');
  assert.equal(notion.val(p, '熱量 (kcal)'), 223.8);
  send('撤銷');
  assert.equal(notion.val(p, '吃了啥?'), '大蒜雞胸肉 ×2');
  assert.equal(notion.val(p, '熱量 (kcal)'), 447.6);
  assert.match(lastText(send('改 1 x0')), /份量要大於 0/);

  // 加上「份量」欄位後，新紀錄會寫入份量
  notion.handle('get', '/databases/' + ids.meal).properties['份量'] = { type: 'number' };
  delete app.cache['schema_' + ids.meal];
  send('早餐 鮪魚飯糰 x2');
  p = byName('鮪魚飯糰');
  assert.equal(notion.val(p, '份量'), 2);
  send('修改');
  send('改 1 半份');
  assert.equal(notion.val(p, '份量'), 0.5);
  assert.equal(notion.val(p, '熱量 (kcal)'), 96.5);
  assert.equal(notion.val(p, '吃了啥?'), '鮪魚飯糰 ×0.5');
});

test('改餐別、改日期（關聯一起改），都可以撤銷', () => {
  const { send, lastText, byName, notion, live, ids } = setupEdit();
  send('早餐 鮪魚飯糰');
  send('修改');
  assert.match(lastText(send('改 1 晚餐')), /早餐 → 晚餐/);
  const p = byName('鮪魚飯糰');
  assert.deepEqual(notion.val(p, '餐別'), { name: '晚餐' });
  send('撤銷');
  assert.deepEqual(notion.val(p, '餐別'), { name: '早餐' });

  assert.match(lastText(send('改 1 昨天')), /12\/8（二） → 12\/7（一）/);
  assert.equal(notion.val(p, '日期'), '2026-12-07');
  const d7 = live(ids.daily).find((x) => notion.val(x, '日期') === '2026-12-07');
  assert.deepEqual(notion.val(p, '每日記錄'), [{ id: d7.id }]);
  send('撤銷');
  const d8 = live(ids.daily).find((x) => notion.val(x, '日期') === '2026-12-08');
  assert.equal(notion.val(p, '日期'), '2026-12-08');
  assert.deepEqual(notion.val(p, '每日記錄'), [{ id: d8.id }]);
  assert.match(lastText(send('改 1 12/9')), /不能記未來/);
});

test('按鈕：編輯選單、刪除、改份量；不是自己的紀錄不能改', () => {
  const { send, post, lastText, quickOf, byName, notion, live, ids } = setupEdit();
  send('早餐 鮪魚飯糰');
  const id = byName('鮪魚飯糰').id;
  const msgs = post({ type: 'mealMenu', id });
  assert.match(lastText(msgs), /✏️ 鮪魚飯糰/);
  const labels = quickOf(msgs).map((a) => a.label);
  assert.deepEqual(labels, ['🗑 刪除', '×0.5', '×1.5', '×2', '🍱改午餐', '🍲改晚餐', '🍪改點心', '🌙改宵夜', '📅 改到前一天']);
  assert.ok(quickOf(msgs).every((a) => a.data.length <= 300));

  post({ type: 'mealSet', id, mult: 2 });
  assert.equal(notion.val(byName('鮪魚飯糰'), '熱量 (kcal)'), 386);
  post({ type: 'mealSet', id, toDate: '2026-12-07' });
  assert.equal(notion.val(byName('鮪魚飯糰'), '日期'), '2026-12-07');
  assert.match(lastText(post({ type: 'mealDelete', id })), /已刪除：12\/7 早餐 鮪魚飯糰 ×2/);

  const foodId = live(ids.food)[0].id;
  assert.match(lastText(post({ type: 'mealMenu', id: foodId })), /找不到這筆紀錄/);
  assert.match(lastText(post('不是 JSON')), /按鈕已經失效/);
  assert.match(lastText(post({ type: 'setGoals', goals: { kcal: 1 } })), /按鈕已經失效/);
});

test('身體數據：清除與撤銷；選單只列有值的項目', () => {
  const { send, post, lastText, quickOf, live, ids, notion } = setupEdit();
  send('體重 65');
  send('水 500');
  const msgs = post({ type: 'dayMenu', date: '2026-12-08' });
  assert.match(lastText(msgs), /體重 65 kg/);
  assert.deepEqual(quickOf(msgs).map((a) => a.label), ['🧹 清除體重', '🧹 清除飲水', '✏️ 回到列表']);

  assert.match(lastText(send('清除 體重')), /已清除今天的體重（原本是 65 kg）/);
  const day = live(ids.daily)[0];
  assert.equal(notion.val(day, '體重'), null);
  send('撤銷');
  assert.equal(notion.val(day, '體重'), 65);
  assert.match(lastText(send('昨天 清除 睡眠')), /12\/7（一）本來就沒有記錄睡眠/);
  post({ type: 'clearMetric', key: 'water', date: '2026-12-08' });
  assert.equal(notion.val(day, '飲水量'), null);
});

// ---------------- 數值檢查 ----------------

test('數值檢查：體重、體脂不合理直接拒絕，什麼都不寫', () => {
  const { send, lastText, live, ids } = setup();
  assert.match(lastText(send('體重 650')), /🚫 體重 650 kg 不合理（範圍 20～300 kg）[\s\S]*沒有記錄/);
  assert.match(lastText(send('體重 19.9')), /不合理/);
  assert.match(lastText(send('體脂 80')), /體脂 80 % 不合理/);
  assert.equal(live(ids.daily).length, 0);
  assert.doesNotMatch(lastText(send('體重 300')), /不合理/, '邊界值可以');
});

test('數值檢查：體重和 7 天內的上一次差超過 5 kg 要確認', () => {
  const { send, lastText, live, ids, notion, app } = setup();
  app.clock.now = NOON - 2 * 86400000;
  send('體重 65.2');
  app.clock.now = NOON;
  const msgs = send('體重 56.2');
  assert.match(lastText(msgs), /體重 56.2 kg 和上次（65.2 kg，2 天前）差了 9 kg\n確定要記錄嗎？/);
  assert.deepEqual(msgs[0].quickReply.items.map((i) => i.action.text), ['確定', '取消確認']);
  const today = () => live(ids.daily).find((p) => notion.val(p, '日期') === '2026-12-08');
  assert.ok(!today() || notion.val(today(), '體重') == null);
  assert.match(lastText(send('確定')), /體重 56.2 kg（上次 65.2，-9）/);
  assert.equal(notion.val(today(), '體重'), 56.2);

  assert.doesNotMatch(lastText(send('體重 60.2')), /確定要記錄/, '差 5 kg 以內不用確認');
  app.clock.now = NOON + 8 * 86400000;
  assert.doesNotMatch(lastText(send('體重 66')), /確定要記錄/, '超過 7 天不用確認');
});

test('數值檢查：喝水、運動、睡眠', () => {
  const { send, lastText, live, ids, notion } = setup();
  assert.match(lastText(send('水 6000')), /飲水一次 6000 ml 不合理/);
  assert.match(lastText(send('水 2500')), /飲水一次 2500 ml，比平常多很多\n確定要記錄嗎？/);
  send('取消確認');
  send('水 =8000');
  assert.match(lastText(send('水 3000')), /飲水當天共 11000 ml 不合理（一天最多 10000 ml）/);
  assert.match(lastText(send('水 =12000')), /當天共 12000 ml 不合理/);
  const day = live(ids.daily)[0];
  assert.equal(notion.val(day, '飲水量'), 8000);

  assert.match(lastText(send('運動 700')), /運動一次 700 分鐘 不合理/);
  assert.match(lastText(send('運動 300')), /比平常多很多/);
  assert.match(lastText(send('睡 25')), /睡眠 25 小時不合理/);
  assert.match(lastText(send('睡 1.5')), /睡眠 1.5 小時，比平常少很多/);
  assert.match(lastText(send('確定')), /睡眠 1.5 小時/);
  assert.equal(notion.val(day, '睡眠時間'), 1.5);
});

test('數值檢查：飲食熱量與份量；打錯的不會存進食物庫', () => {
  const { send, lastText, live, ids, notion } = setup();
  const foods = () => live(ids.food).map((p) => notion.val(p, '食物名稱'));
  assert.match(lastText(send('點心 豪華大餐 6000/10/10/10')), /🚫 「豪華大餐」6000 kcal 不合理/);
  assert.ok(!foods().includes('豪華大餐'));
  assert.equal(live(ids.meal).length, 0);

  assert.match(lastText(send('晚餐 吃到飽 2500/50/100/200')), /「吃到飽」2500 kcal，熱量很高\n確定要記錄嗎？/);
  assert.ok(!foods().includes('吃到飽'));
  assert.match(lastText(send('確定')), /晚餐：吃到飽/);
  assert.ok(foods().includes('吃到飽'));

  assert.match(lastText(send('午餐 鮪魚飯糰 x30')), /份量 ×30 不合理/);
  assert.match(lastText(send('午餐 鮪魚飯糰 x6')), /份量 ×6，比平常多很多/);
  assert.equal(live(ids.meal).length, 1);
  assert.match(lastText(send('午餐 鮪魚飯糰 x0.05')), /份量 ×0.05 不合理/);
});

test('數值檢查：多行訊息只擋有問題的那一行', () => {
  const { send, lastText, live, ids } = setup();
  const t = lastText(send('早餐 鮪魚飯糰\n體重 650'));
  assert.match(t, /早餐：鮪魚飯糰/);
  assert.match(t, /體重 650 kg 不合理/);
  assert.equal(live(ids.meal).length, 1);
});

test('數值檢查：改份量與目標', () => {
  const { send, lastText, live, ids, notion } = setup();
  send('早餐 鮪魚飯糰');
  send('修改');
  assert.match(lastText(send('改 1 x30')), /份量 ×30 不合理/);
  assert.match(lastText(send('改 1 x6')), /份量 ×6，比平常多很多/);
  assert.equal(notion.val(live(ids.meal)[0], '熱量 (kcal)'), 193);
  send('確定');
  assert.equal(notion.val(live(ids.meal)[0], '熱量 (kcal)'), 1158);

  assert.match(lastText(send('目標 熱量 500')), /目標熱量 500 kcal 不合理/);
  assert.match(lastText(send('目標 體重 10')), /目標體重 10 kg 不合理/);
  assert.match(lastText(send('目標')), /熱量：2000 kcal/, '目標沒有被改');
});

// ---------------- 使用者名單一人一筆 ----------------

const UID2 = 'Utestuser000000000000000000000002';
const UID3 = 'Utestuser000000000000000000000003';

test('舊格式 USERS 自動拆成一人一筆：第一人是管理員、備份保留', () => {
  const { send, lastText, app, ids } = setup();
  const legacy = JSON.parse(app.props.USERS);
  legacy[UID2] = { name: '媽媽', daily: ids.daily, meal: ids.meal, food: ids.food, notionToken: 'mom-token' };
  app.props.USERS = JSON.stringify(legacy);
  const raw = app.props.USERS;

  assert.match(lastText(send('說明')), /早餐 茶葉蛋/);
  assert.equal(app.props.USERS, undefined);
  assert.equal(app.props.USERS_BACKUP_20261208, raw);
  const me = JSON.parse(app.props['user:' + UID]);
  assert.equal(me.role, 'admin');
  assert.equal(me.status, 'active');
  assert.equal(me.name, '測試');
  assert.equal(me.lastActiveAt, '2026-12-08');
  const mom = JSON.parse(app.props['user:' + UID2]);
  assert.equal(mom.role, 'member');
  assert.equal(mom.notionToken, 'mom-token', '舊的 notionToken 繼續可以用');
  assert.equal(app.run(`getUserCtx_('${UID2}').token`), 'mom-token');

  // 再跑一次不會重複轉換
  app.run('migrateLegacyUsers_()');
  assert.deepEqual(Object.keys(app.props).filter((k) => k.startsWith('USERS')), ['USERS_BACKUP_20261208']);
});

test('轉換後又照舊文件在 USERS 加人：只補新的人，不覆蓋、不改管理員', () => {
  const { send, app, ids } = setup();
  send('說明');
  app.props.USERS = JSON.stringify({
    [UID]: { name: '改過的名字', daily: ids.daily, meal: ids.meal, food: ids.food },
    [UID3]: { name: '阿明', daily: ids.daily, meal: ids.meal, food: ids.food },
  });
  app.run('migrateLegacyUsers_()');
  assert.equal(JSON.parse(app.props['user:' + UID]).name, '測試');
  assert.equal(JSON.parse(app.props['user:' + UID3]).role, 'member');
  assert.ok(app.props.USERS_BACKUP_20261208_2, '同一天第二次備份換個名字，不蓋掉第一次的');
  assert.equal(app.run('listUsers_().map((u) => u.id).join()'), [UID, UID3].join());
});

test('ADMIN_USER_IDS 裡的人一律是管理員；壞掉的 JSON 會回報錯誤', () => {
  const { send, app, ids } = setup();
  send('說明');
  app.run(`saveUser_('${UID2}', { name: '媽媽', role: 'member', daily: '${ids.daily}', meal: '${ids.meal}', food: '${ids.food}' })`);
  assert.equal(app.run(`isAdmin_('${UID2}')`), false);
  app.props.ADMIN_USER_IDS = ` ${UID3}， ${UID2} `;
  assert.equal(app.run(`isAdmin_('${UID2}')`), true);
  assert.equal(app.run(`getUserCtx_('${UID2}').role`), 'admin');
  assert.equal(app.run(`isAdmin_('${UID3}')`), false, '沒開通的人不算管理員');

  app.props.USERS = '{ 壞掉';
  assert.match(send('說明')[0].text, /USERS 不是正確的 JSON/);
});

test('最後使用日期：同一天只寫一次', () => {
  const { send, app } = setup();
  send('說明');
  let writes = 0;
  const orig = app.ctx.saveUser_;
  app.ctx.saveUser_ = (...a) => { writes += 1; return orig(...a); };
  send('說明');
  send('今天');
  assert.equal(writes, 0);
  app.clock.now += 86400000;
  send('說明');
  assert.equal(writes, 1);
  assert.equal(JSON.parse(app.props['user:' + UID]).lastActiveAt, '2026-12-09');
});

// ---------------- 邀請碼開通 ----------------

function setupInvite() {
  const s = setup();
  s.send('說明'); // 舊 USERS 轉換，UID 成為管理員
  const parent = s.notion.addPage('家人的健康紀錄');
  s.app.props.USERS_PARENT_PAGE = 'https://www.notion.so/ws/Family-' + parent.id.replace(/-/g, '');
  s.app.props.DATA_OWNER_NAME = '小華';
  const ev = (uid, event) => {
    s.app.lineCalls.length = 0;
    s.app.run(`doPost(${JSON.stringify({
      parameter: { key: 'secret' },
      postData: { contents: JSON.stringify({ events: [Object.assign({ webhookEventId: Math.random().toString(), replyToken: 'rt', source: { type: 'user', userId: uid } }, event)] }) },
    })})`);
    const reply = s.app.lineCalls.find((c) => c.url.endsWith('/message/reply'));
    return reply ? reply.body.messages : [];
  };
  const textAs = (uid, text) => ev(uid, { type: 'message', message: { type: 'text', text } });
  const postAs = (uid, data) => ev(uid, { type: 'postback', postback: { data: JSON.stringify(data) } });
  const followAs = (uid) => ev(uid, { type: 'follow' });
  const invite = (text) => s.send(text || '邀請 媽媽')[0].text.match(/邀請碼：(\w+)/)[1];
  const user = (uid) => JSON.parse(s.app.props['user:' + uid] || 'null');
  const childDbs = (pageId) => Object.values(s.notion.dbs).filter((d) => d.parentPage === pageId.replace(/-/g, ''));
  const childPages = () => Object.values(s.notion.pages).filter((p) => p.parent.type === 'page_id' && p.parent.page_id.replace(/-/g, '') === parent.id.replace(/-/g, ''));
  return Object.assign(s, { parent, textAs, postAs, followAs, invite, user, childDbs, childPages });
}

test('邀請碼：格式、有效期限、轉傳訊息、加好友連結', () => {
  const { send, app } = setupInvite();
  const codes = app.run('Array.from({ length: 300 }, () => newInviteCode_())');
  assert.ok(codes.every((c) => /^[A-HJKMNP-Z2-9]{6}$/.test(c)), '只用不容易看錯的字元');
  assert.ok(new Set(codes).size > 290);

  app.props['invite:OLDOLD'] = JSON.stringify({ name: '舊的', createdBy: UID, expiresAt: NOON - 1 });
  let msgs = send('邀請 媽媽');
  const code = msgs[0].text.match(/邀請碼：(\w+)/)[1];
  assert.match(msgs[0].text, /24 小時內有效，到 12\/9 12:00，只能用一次/);
  assert.match(msgs[0].text, /給「媽媽」用/);
  assert.match(msgs[0].text, /BOT_BASIC_ID/);
  assert.equal(msgs[1].text, '請加健康紀錄 Bot 好友，然後輸入邀請碼：' + code);
  const inv = JSON.parse(app.props['invite:' + code]);
  assert.equal(inv.name, '媽媽');
  assert.equal(inv.createdBy, UID);
  assert.equal(inv.expiresAt, NOON + 24 * 3600000);
  assert.equal(inv.sharedFood, false);
  assert.equal(app.props['invite:OLDOLD'], undefined, '產生新邀請碼時清掉過期的');

  app.props.BOT_BASIC_ID = '@abc1234';
  msgs = send('邀請');
  assert.match(msgs[0].text, /開通時會用對方的 LINE 名稱/);
  assert.match(msgs[1].text, /https:\/\/line\.me\/R\/ti\/p\/%40abc1234\n加好友後輸入邀請碼：\w{6}/);
});

test('邀請碼：只有管理員能產生；沒設定上層頁面會提醒', () => {
  const { send, lastText, textAs, app, ids } = setupInvite();
  app.run(`saveUser_('${UID2}', { name: '阿明', role: 'member', daily: '${ids.daily}', meal: '${ids.meal}', food: '${ids.food}' })`);
  assert.match(lastText(textAs(UID2, '邀請 朋友')), /看不懂「邀請 朋友」/);
  assert.ok(!Object.keys(app.props).some((k) => k.startsWith('invite:')));

  app.props.USERS_PARENT_PAGE = 'ffffffffffffffffffffffffffffffff';
  assert.match(lastText(send('邀請')), /讀不到 USERS_PARENT_PAGE/);
  delete app.props.USERS_PARENT_PAGE;
  assert.match(lastText(send('邀請')), /請先在指令碼屬性新增 USERS_PARENT_PAGE/);
});

test('未開通的人：打招呼、我的id、打錯 5 次鎖 1 小時', () => {
  const { textAs, followAs, invite, app } = setupInvite();
  const code = invite();
  assert.match(followAs(UID2)[0].text, /請輸入管理員給你的 6 碼邀請碼[\s\S]*請向 Bot 管理員要一組/);
  app.props.SETUP_GUIDE_URL = 'https://example.com/setup';
  assert.match(textAs(UID2, '你好')[0].text, /可以自己架一個：\nhttps:\/\/example.com\/setup/);
  assert.match(textAs(UID2, '我的id')[0].text, new RegExp(UID2));

  const wrong = code === 'AAAAAA' ? 'BBBBBB' : 'AAAAAA';
  assert.match(textAs(UID2, wrong)[0].text, /還可以再試 4 次/);
  for (let i = 0; i < 3; i++) textAs(UID2, wrong);
  assert.match(textAs(UID2, wrong)[0].text, /打錯太多次了，請 1 小時後再試/);
  assert.match(textAs(UID2, code)[0].text, /打錯太多次/, '鎖住時正確的碼也不接受');
  assert.match(textAs(UID3, code)[0].text, /開通前請先看一下/, '別人不受影響');
  app.clock.now += 61 * 60000;
  assert.match(textAs(UID2, code)[0].text, /開通前請先看一下/);
});

test('輸入邀請碼：告知內容與同意按鈕；小寫、空白也可以', () => {
  const { textAs, invite } = setupInvite();
  const code = invite();
  const msg = textAs(UID2, ' ' + code.slice(0, 3).toLowerCase() + ' ' + code.slice(3) + ' ')[0];
  assert.match(msg.text, /健康紀錄會存在小華的 Notion\n• 小華看得到你的紀錄/);
  assert.match(msg.text, /匯出[\s\S]*刪除我的資料[\s\S]*自己架一個/);
  assert.doesNotMatch(msg.text, /共用/);
  const actions = msg.quickReply.items.map((i) => i.action);
  assert.deepEqual(actions.map((a) => a.label), ['✅ 同意並開通', '🔧 我想自己架']);
  assert.deepEqual(JSON.parse(actions[0].data), { type: 'join', code });
});

test('同意並開通：建立頁面與三個資料庫、寫入名單、邀請碼作廢，馬上可以記錄', () => {
  const { textAs, postAs, invite, user, childDbs, childPages, notion, ids, app, live } = setupInvite();
  const code = invite('邀請 媽媽');
  const msgs = postAs(UID2, { type: 'join', code });
  assert.match(msgs[0].text, /🎉 開通完成，媽媽！/);
  assert.ok(app.lineCalls.some((c) => c.url.endsWith('/chat/loading/start')), '建立時顯示載入動畫');

  const pages = childPages();
  assert.equal(pages.length, 1);
  assert.equal(pages[0].title, '媽媽 的健康紀錄');
  const dbs = childDbs(pages[0].id);
  assert.deepEqual(dbs.map((d) => d.title).sort(), ['每日健康紀錄', '食物庫', '飲食明細'].sort());

  const u = user(UID2);
  assert.equal(u.name, '媽媽');
  assert.equal(u.role, 'member');
  assert.equal(u.status, 'active');
  assert.equal(u.page, pages[0].id.replace(/-/g, ''));
  assert.equal(u.invitedBy, UID);
  assert.equal(u.sharedFood, false);
  assert.ok(u.consentAt && u.createdAt);
  assert.equal(u.notionToken, undefined);
  assert.equal(app.props['invite:' + code], undefined);

  // 用新的資料庫記錄，不會寫到管理員的資料庫
  const t = textAs(UID2, '早餐 茶葉蛋 70/6/5/1')[0].text;
  assert.match(t, /早餐：茶葉蛋/);
  const myMeal = dbs.find((d) => d.title === '飲食明細');
  assert.equal(Object.values(notion.pages).filter((p) => p.dbId === myMeal.id.replace(/-/g, '')).length, 1);
  assert.equal(live(ids.meal).length, 0);
  assert.match(textAs(UID2, '今天')[0].text, /茶葉蛋/);

  assert.match(postAs(UID2, { type: 'join', code })[0].text, /已經開通了/);
  assert.match(textAs(UID3, code)[0].text, /邀請碼不對，或已經過期、用過了/);
});

test('沒給名字用 LINE 名稱；共用食物庫只建兩個資料庫', () => {
  const { textAs, postAs, invite, user, childDbs, childPages, ids } = setupInvite();
  const code = invite('邀請 共用食物庫');
  assert.match(textAs(UID2, code)[0].text, /食物庫是和小華共用的/);
  assert.match(postAs(UID2, { type: 'join', code })[0].text, /開通完成，小明！/);
  const u = user(UID2);
  assert.equal(u.food, ids.food);
  assert.equal(u.sharedFood, true);
  assert.deepEqual(childDbs(childPages()[0].id).map((d) => d.title).sort(), ['每日健康紀錄', '飲食明細'].sort());
  assert.match(textAs(UID2, '早餐 鮪魚飯糰')[0].text, /早餐：鮪魚飯糰/, '可以直接用共用食物庫的食物');
});

test('開通失敗：封存建到一半的頁面，邀請碼保留，可以再按一次', () => {
  const { postAs, invite, user, childDbs, childPages, notion, app } = setupInvite();
  const code = invite();
  notion.failures.push({ method: 'patch', re: /^\/databases\// });
  const msg = postAs(UID2, { type: 'join', code })[0];
  assert.match(msg.text, /開通失敗了[\s\S]*請再按一次「同意並開通」/);
  assert.equal(JSON.parse(msg.quickReply.items[0].action.data).code, code);
  assert.equal(user(UID2), null);
  const first = childPages()[0];
  assert.equal(first.archived, true);
  assert.ok(childDbs(first.id).every((d) => d.archived));
  const inv = JSON.parse(app.props['invite:' + code]);
  assert.equal(inv.claimedBy, undefined);

  assert.match(postAs(UID2, { type: 'join', code })[0].text, /開通完成/);
  assert.equal(childPages().filter((p) => !p.archived).length, 1);
});

test('開通中：同一組碼不會被另一人搶用；過期、自己架', () => {
  const { textAs, postAs, invite, app, user } = setupInvite();
  const code = invite();
  const inv = JSON.parse(app.props['invite:' + code]);
  app.props['invite:' + code] = JSON.stringify(Object.assign(inv, { claimedBy: UID2, claimedAt: NOON }));
  assert.match(postAs(UID2, { type: 'join', code })[0].text, /正在幫你開通/);
  assert.match(postAs(UID3, { type: 'join', code })[0].text, /已經有人在使用了/);
  app.clock.now += 6 * 60000;
  assert.match(postAs(UID3, { type: 'join', code })[0].text, /開通完成/, '佔用超過 5 分鐘就釋放');

  const code2 = invite();
  app.props.SETUP_GUIDE_URL = 'https://example.com/setup';
  assert.match(postAs(UID2, { type: 'selfHost' })[0].text, /教學在這裡：\nhttps:\/\/example.com\/setup/);
  assert.ok(app.props['invite:' + code2], '選擇自己架不會作廢邀請碼');
  app.clock.now += 25 * 3600000;
  assert.match(postAs(UID2, { type: 'join', code: code2 })[0].text, /已經過期或用過了/);
  assert.equal(user(UID2), null);
});

// ---------------- 暫停／恢復、刪除我的資料 ----------------

test('暫停：記錄指令被擋，說明和恢復可以用；資料保留', () => {
  const { send, lastText, app, live, ids } = setupEdit();
  send('早餐 鮪魚飯糰');
  let t = lastText(send('暫停'));
  assert.match(t, /已暫停，資料都會保留/);
  assert.equal(JSON.parse(app.props['user:' + UID]).status, 'paused');
  assert.match(lastText(send('暫停')), /已經是暫停狀態/);

  let msgs = send('午餐 鮪魚飯糰');
  assert.match(lastText(msgs), /目前暫停中，傳「恢復」就能繼續使用/);
  assert.deepEqual(msgs[0].quickReply.items.map((i) => i.action.label), ['▶️ 恢復', '❓ 說明']);
  assert.equal(live(ids.meal).length, 1);
  t = lastText(send('說明\n體重 65'));
  assert.match(t, /目前暫停中/);
  assert.match(t, /早餐 茶葉蛋/);
  assert.equal(live(ids.daily).length, 1, '體重沒有寫入（只有早餐建立的那天）');
  assert.match(lastText(send('今天')), /目前暫停中/);

  assert.match(lastText(send('恢復')), /已恢復/);
  assert.match(lastText(send('恢復')), /不需要恢復/);
  assert.match(lastText(send('午餐 鮪魚飯糰')), /午餐：鮪魚飯糰/);
});

test('暫停中按修改按鈕也會被擋', () => {
  const { send, post, lastText } = setupEdit();
  send('早餐 鮪魚飯糰');
  send('暫停');
  assert.match(lastText(post({ type: 'editList', date: '2026-12-08' })), /目前暫停中/);
});

function joined(s, text) {
  const code = s.invite(text || '邀請 媽媽');
  s.postAs(UID2, { type: 'join', code });
  return s.user(UID2);
}

test('刪除我的資料：一定要親手輸入確認刪除；頁面、屬性、圖表都清掉', () => {
  const s = setupInvite();
  const { textAs, user, childDbs, childPages, app } = s;
  const u = joined(s);
  textAs(UID2, '目標 熱量 1800');
  textAs(UID2, '早餐 茶葉蛋 70/6/5/1');
  const folder = app.drive.getFolderById('x');
  folder.createFile({ name: app.run(`chartOwnerTag_('${UID2}')`) + '_weight.png' });
  folder.createFile({ name: app.run(`chartOwnerTag_('${UID}')`) + '_weight.png' });
  assert.match(app.run(`chartOwnerTag_('${UID2}')`), /^u[0-9a-f]{12}$/);

  const warn = textAs(UID2, '刪除我的資料')[0];
  assert.match(warn.text, /會刪除你所有的健康紀錄[\s\S]*30 天內管理員還能救回[\s\S]*建議先傳「匯出」備份[\s\S]*輸入：確認刪除/);
  assert.equal(warn.quickReply, undefined, '不給按鈕');
  assert.match(textAs(UID2, '確定')[0].text, /請輸入：確認刪除/);
  assert.ok(user(UID2), '「確定」不會刪除');

  assert.match(textAs(UID2, '確認刪除')[0].text, /已刪除你的資料並取消開通/);
  assert.equal(user(UID2), null);
  ['goals:', 'undo:', 'prefs:'].forEach((p) => assert.equal(app.props[p + UID2], undefined, p));
  const page = childPages()[0];
  assert.equal(page.id.replace(/-/g, ''), u.page);
  assert.equal(page.archived, true);
  assert.ok(childDbs(page.id).every((d) => d.archived));
  assert.deepEqual(app.drive.files.map((f) => f.trashed), [true, false], '只刪自己的圖');
  assert.match(textAs(UID2, '今天')[0].text, /請輸入管理員給你的 6 碼邀請碼/);
});

test('刪除我的資料：沒有先問、過期、中途傳別的指令都不會刪', () => {
  const s = setupInvite();
  const { textAs, user, app } = s;
  joined(s);
  assert.match(textAs(UID2, '確認刪除')[0].text, /沒有等待中的刪除/);
  textAs(UID2, '刪除我的資料');
  textAs(UID2, '今天');
  assert.match(textAs(UID2, '確認刪除')[0].text, /沒有等待中的刪除/);
  textAs(UID2, '刪除我的資料');
  assert.match(textAs(UID2, '取消')[0].text, /取消/);
  assert.match(textAs(UID2, '確認刪除')[0].text, /沒有等待中的刪除/);
  textAs(UID2, '刪除我的資料');
  app.clock.now += 11 * 60000;
  assert.match(textAs(UID2, '確認刪除')[0].text, /沒有等待中的刪除/);
  assert.ok(user(UID2));
});

test('最後一位管理員不能刪除', () => {
  const s = setupInvite();
  const { send, lastText, user, textAs } = s;
  joined(s);
  s.app.props.ADMIN_USER_IDS = UID3; // 沒開通的人不算
  assert.match(lastText(send('刪除我的資料')), /你是最後一位管理員，不能刪除/);
  s.app.run(`updateUser_('${UID2}', { role: 'admin' })`);
  assert.match(lastText(send('刪除我的資料')), /輸入：確認刪除/);
  // 另一位管理員在確認前被取消，執行時再檢查一次
  s.app.run(`updateUser_('${UID2}', { role: 'member' })`);
  assert.match(lastText(send('確認刪除')), /最後一位管理員/);
  assert.ok(user(UID));
  assert.match(textAs(UID2, '說明')[0].text, /早餐 茶葉蛋/);
});

test('刪除我的資料：共用食物庫不刪；舊使用者逐一封存，別人也在用的資料庫不動', () => {
  const s = setupInvite();
  const { textAs, user, notion, ids, childPages, app } = s;
  joined(s, '邀請 媽媽 共用食物庫');
  textAs(UID2, '刪除我的資料');
  textAs(UID2, '確認刪除');
  assert.equal(user(UID2), null);
  assert.equal(childPages()[0].archived, true);
  assert.equal(notion.dbs[ids.food].archived, undefined, '管理員的食物庫還在');

  // 舊使用者：沒有上層頁面，食物庫和管理員共用
  const d = 'dddddddddddddddddddddddddddddddd';
  const m = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
  notion.addDb(d, { Title: 'title', 日期: 'date' });
  notion.addDb(m, { '吃了啥?': 'title', 日期: 'date' });
  app.run(`saveUser_('${UID3}', { name: '阿明', role: 'member', status: 'active', daily: '${d}', meal: '${m}', food: '${ids.food}' })`);
  notion.calls.length = 0;
  textAs(UID3, '刪除我的資料');
  assert.match(textAs(UID3, '確認刪除')[0].text, /已刪除/);
  assert.deepEqual(notion.calls.filter((c) => c.method === 'delete').map((c) => c.path).sort(), ['/blocks/' + d, '/blocks/' + m].sort());
  assert.equal(notion.dbs[d].archived, true);
  assert.equal(notion.dbs[ids.food].archived, undefined);
  assert.ok(user(UID), '管理員不受影響');
});

test('刪除我的資料：Notion 失敗時帳號保留', () => {
  const s = setupInvite();
  const { textAs, user, notion } = s;
  joined(s);
  textAs(UID2, '刪除我的資料');
  notion.failures.push({ method: 'patch', re: /^\/pages\// });
  assert.match(textAs(UID2, '確認刪除')[0].text, /刪除 Notion 資料時失敗了[\s\S]*帳號和資料都還在/);
  assert.ok(user(UID2));
});

// ---------------- 匯出 ----------------

function exportLinks(text) {
  return [...text.matchAll(/(https:\/\/\S+)\?export=([A-Za-z0-9]+)&file=(\w+)/g)].map((m) => ({ base: m[1], token: m[2], file: m[3] }));
}

function download(app, token, file) {
  return app.run(`doGet({ parameter: { export: ${JSON.stringify(token)}, file: ${JSON.stringify(file)} } })`);
}

test('匯出：選單與單一項目的連結', () => {
  const { send, lastText, app } = setup();
  const menu = send('匯出');
  assert.deepEqual(menu[0].quickReply.items.map((i) => i.action.text), ['匯出 飲食', '匯出 每日', '匯出 食物庫', '匯出 全部']);

  const t = lastText(send('匯出 飲食'));
  assert.match(t, /飲食明細已準備好\n（10 分鐘內有效/);
  const links = exportLinks(t);
  assert.equal(links.length, 1);
  assert.equal(links[0].base, 'https://script.google.com/macros/s/FAKE/exec');
  assert.equal(links[0].token.length, 32);
  assert.equal(links[0].file, 'meals');
  assert.doesNotMatch(t, /secret/, '連結不能帶 WEBHOOK_KEY');

  app.props.WEB_APP_URL = 'https://script.google.com/macros/s/MINE/exec?foo=1';
  assert.equal(exportLinks(lastText(send('匯出 全部'))).map((l) => l.base + '|' + l.file).join(), [
    'https://script.google.com/macros/s/MINE/exec|meals',
    'https://script.google.com/macros/s/MINE/exec|daily',
    'https://script.google.com/macros/s/MINE/exec|foods',
  ].join());
});

test('匯出：飲食明細 CSV（BOM、中文標題、份量、跳脫、防公式）', () => {
  const { send, lastText, app, notion, ids } = setup();
  send('早餐 鮪魚飯糰 x2');
  app.clock.now -= 86400000;
  send('點心 雞排, "大" 300/20/15/20');
  app.clock.now += 86400000;
  notion.createPage(ids.meal, { '吃了啥?': { title: [{ text: { content: '=HYPERLINK("x")' } }] }, 日期: { date: { start: '2026-12-01' } } });

  const { token } = exportLinks(lastText(send('匯出 飲食')))[0];
  const out = download(app, token, 'meals');
  assert.equal(out.mime, 'text/csv');
  assert.equal(out.file, 'health-meals-20261208.csv');
  assert.ok(out.text.startsWith('\uFEFF日期,餐別,食物,份量,熱量 (kcal),蛋白質 (g),脂肪 (g),碳水 (g),鈉 (mg)'));
  const lines = out.text.slice(1).trim().split('\r\n');
  assert.equal(lines.length, 4);
  assert.match(lines[1], /^2026-12-01,,"'=HYPERLINK\(""x""\)",1,/);
  assert.match(lines[2], /^2026-12-07,點心,"雞排, ""大""",1,300,20,15,20,/);
  assert.match(lines[3], /^2026-12-08,早餐,鮪魚飯糰,2,386,10.2,1.8,65.8,402/);
});

test('匯出：每日紀錄與食物庫；代碼只能下載選過的項目、10 分鐘後失效', () => {
  const { send, lastText, app } = setup();
  send('體重 65.5\n水 500\n備註 聚餐');
  const { token } = exportLinks(lastText(send('匯出 每日')))[0];
  const daily = download(app, token, 'daily').text.slice(1).trim().split('\r\n');
  assert.equal(daily[0], '日期,體重 (kg),體脂 (%),飲水 (ml),睡眠 (小時),運動 (分鐘),備註');
  assert.equal(daily[1], '2026-12-08,65.5,,500,,,聚餐');

  assert.match(download(app, token, 'meals').text, /連結已失效/, '只選了每日紀錄');
  assert.match(download(app, token, 'nope').text, /連結已失效/);
  assert.match(download(app, 'short', 'daily').text, /連結不正確/);

  const food = exportLinks(lastText(send('匯出 食物庫')))[0];
  const foods = download(app, food.token, 'foods').text.slice(1).trim().split('\r\n');
  assert.equal(foods[0].split(',')[0], '名稱');
  assert.deepEqual(foods.slice(1).map((l) => l.split(',')[0]), ['大蒜雞胸肉', '湖鹽雞胸肉', '鮪魚飯糰']);

  app.clock.now += 11 * 60000;
  assert.match(download(app, token, 'daily').text, /連結已失效/);
});

test('匯出：每個人只拿得到自己的資料；共用食物庫會提醒；暫停中也能匯出', () => {
  const s = setupInvite();
  const { send, textAs, app } = s;
  send('早餐 鮪魚飯糰');
  joined(s, '邀請 媽媽 共用食物庫');
  textAs(UID2, '午餐 大蒜雞胸肉');
  textAs(UID2, '暫停');
  const t = textAs(UID2, '匯出 全部')[0].text;
  assert.match(t, /你的食物庫是共用的/);
  const links = exportLinks(t);
  const meals = download(app, links[0].token, 'meals').text;
  assert.match(meals, /大蒜雞胸肉/);
  assert.doesNotMatch(meals, /鮪魚飯糰/, '看不到管理員的飲食');
  assert.match(lastText(send('匯出 食物庫')), /你的食物庫是共用的/, '被共用的一方也會提醒');
  function lastText(msgs) { return msgs[msgs.length - 1].text; }
});

// ---------------- 管理員指令 ----------------

function setupAdmin() {
  const s = setupInvite();
  s.postAs(UID2, { type: 'join', code: s.invite('邀請 媽媽') });
  s.postAs(UID3, { type: 'join', code: s.invite('邀請 阿明') });
  return s;
}

test('管理員指令：一般使用者看不懂；說明只有管理員看得到管理員指令', () => {
  const { send, lastText, textAs, user } = setupAdmin();
  assert.match(textAs(UID2, '使用者列表')[0].text, /看不懂「使用者列表」/);
  assert.match(textAs(UID2, '暫停 阿明')[0].text, /看不懂「暫停 阿明」/);
  assert.equal(user(UID3).status, 'active');
  assert.doesNotMatch(textAs(UID2, '說明')[0].text, /管理員指令/);
  assert.match(lastText(send('說明')), /👑 管理員指令[\s\S]*設為管理員 名字/);
});

test('使用者列表、邀請列表、取消邀請', () => {
  const { send, lastText, app, textAs } = setupAdmin();
  textAs(UID2, '暫停');
  const t = lastText(send('使用者列表'));
  assert.match(t, /👥 使用者（3 位）/);
  assert.match(t, /1\. 測試 👑｜✅ 使用中｜12\/8 開通｜最後使用 12\/8/);
  assert.match(t, /2\. 媽媽｜⏸ 暫停中｜12\/8 開通｜最後使用 12\/8/);
  assert.match(t, /3\. 阿明｜✅ 使用中/);
  assert.doesNotMatch(t, /鮪魚|kcal|體重/, '看不到健康紀錄');

  assert.match(lastText(send('邀請列表')), /目前沒有有效的邀請碼/);
  const code = send('邀請 小美 共用食物庫')[0].text.match(/邀請碼：(\w+)/)[1];
  const msgs = send('邀請列表');
  assert.match(lastText(msgs), new RegExp(code + '｜給「小美」｜共用食物庫｜到 12/9 12:00｜測試 發的'));
  assert.equal(msgs[0].quickReply.items[0].action.text, '取消邀請 ' + code);
  assert.match(lastText(send('取消邀請 ' + code.toLowerCase())), /已作廢邀請碼/);
  assert.equal(app.props['invite:' + code], undefined);
  assert.match(lastText(send('取消邀請 ' + code)), /找不到有效的邀請碼/);
});

test('代為暫停與恢復：被管理員暫停的人不能自己恢復', () => {
  const { send, lastText, textAs, user } = setupAdmin();
  assert.match(lastText(send('暫停 媽媽')), /已暫停「媽媽」/);
  assert.equal(user(UID2).status, 'paused');
  assert.equal(user(UID2).pausedBy, UID);
  assert.match(textAs(UID2, '早餐 鮪魚飯糰')[0].text, /目前暫停中/);
  assert.match(textAs(UID2, '恢復')[0].text, /管理員暫停的，請聯絡管理員/);
  assert.match(textAs(UID2, '匯出')[0].text, /要匯出哪些資料/, '還是可以匯出');
  assert.match(lastText(send('暫停 媽媽')), /已經是暫停狀態/);
  assert.match(lastText(send('恢復 媽媽')), /已恢復「媽媽」/);
  assert.equal(user(UID2).status, 'active');
  assert.match(lastText(send('恢復 媽媽')), /沒有暫停/);
  assert.match(lastText(send('暫停 測試')), /要暫停自己，直接傳「暫停」/);
  assert.match(lastText(send('暫停 小美')), /找不到「小美」/);
});

test('移除：要確認、保留 Notion 資料；不能移除管理員', () => {
  const { send, lastText, user, textAs, childPages } = setupAdmin();
  let msgs = send('移除 阿明');
  assert.match(lastText(msgs), /確定要移除「阿明」嗎？[\s\S]*Notion 裡的資料會保留/);
  assert.deepEqual(msgs[0].quickReply.items.map((i) => i.action.text), ['確定', '取消確認']);
  assert.ok(user(UID3), '還沒確認不會移除');
  assert.match(lastText(send('確定')), /已移除「阿明」，Notion 資料保留/);
  assert.equal(user(UID3), null);
  assert.ok(childPages().every((p) => !p.archived), 'Notion 頁面沒有被封存');
  assert.match(textAs(UID3, '今天')[0].text, /請輸入管理員給你的 6 碼邀請碼/);

  send('設為管理員 媽媽');
  assert.match(lastText(send('移除 媽媽')), /是管理員，不能移除。要先「取消管理員 媽媽」/);
  assert.match(lastText(send('暫停 媽媽')), /是管理員，不能暫停/);
  assert.match(lastText(send('移除 測試')), /請傳「刪除我的資料」/);
});

test('設為／取消管理員：不能取消最後一位；ADMIN_USER_IDS 改不掉', () => {
  const { send, lastText, textAs, user, app } = setupAdmin();
  assert.match(lastText(send('取消管理員 測試')), /是最後一位管理員，不能取消/);
  assert.match(lastText(send('取消管理員 阿明')), /本來就不是管理員/);
  assert.match(lastText(send('設為管理員 媽媽')), /已把「媽媽」設為管理員[\s\S]*看不到任何人的健康紀錄/);
  assert.equal(user(UID2).role, 'admin');
  assert.match(lastText(send('設為管理員 媽媽')), /已經是管理員了/);
  assert.match(textAs(UID2, '使用者列表')[0].text, /👥 使用者/, '新管理員可以用管理員指令');

  // 有另一位管理員後，可以取消自己
  assert.match(lastText(send('取消管理員 測試')), /已取消「測試」的管理員/);
  assert.match(lastText(send('使用者列表')), /看不懂/);
  assert.match(textAs(UID2, '取消管理員 媽媽')[0].text, /最後一位管理員/);

  app.props.ADMIN_USER_IDS = UID3;
  assert.match(textAs(UID2, '取消管理員 阿明')[0].text, /列在指令碼屬性 ADMIN_USER_IDS/);
  assert.match(textAs(UID2, '取消管理員 媽媽')[0].text, /已取消「媽媽」的管理員/, 'ADMIN_USER_IDS 的人也算一位');
});

test('名字重複：列出候選按鈕，用 User ID 執行', () => {
  const s = setupAdmin();
  const { send, lastText, postAs, user, app } = s;
  app.run(`updateUser_('${UID3}', { name: '媽媽' })`);
  const msgs = send('暫停 媽媽');
  assert.match(lastText(msgs), /有 2 位符合「媽媽」，要哪一位？/);
  const items = msgs[0].quickReply.items.map((i) => i.action);
  assert.deepEqual(items.map((a) => a.label), ['媽媽（12/8 開通）', '媽媽（12/8 開通）']);
  const data = JSON.parse(items[1].data);
  assert.deepEqual(data, { type: 'admin', act: 'pause', target: UID3 });
  assert.equal(user(UID3).status, 'active');

  postAs(UID, data);
  assert.equal(user(UID3).status, 'paused');
  assert.equal(user(UID2).status, 'active');
  assert.match(lastText(postAs(UID2, { type: 'admin', act: 'resume', target: UID3 })), /按鈕已經失效|看不懂/, '一般使用者不能用管理員按鈕');
  assert.equal(user(UID3).status, 'paused');
});

// ---------------- 不存（規格三） ----------------

test('不存：只記錄這一餐，食物庫不變；撤銷只刪飲食', () => {
  const { send, lastText, live, ids, notion } = setup();
  const foods = () => live(ids.food).map((p) => notion.val(p, '食物名稱'));
  const before = foods().length;
  const t = lastText(send('晚餐 朋友煮的咖哩 650/25/30/70 不存'));
  assert.match(t, /晚餐：朋友煮的咖哩/);
  assert.match(t, /📝 沒有存進食物庫/);
  assert.doesNotMatch(t, /已存進食物庫/);
  assert.equal(foods().length, before);
  assert.equal(live(ids.meal).length, 1);
  assert.deepEqual(notion.val(live(ids.meal)[0], '估算方式'), { name: '手動輸入' });

  assert.match(lastText(send('撤銷')), /已撤銷：晚餐 朋友煮的咖哩/);
  assert.equal(live(ids.meal).length, 0);
  assert.equal(foods().length, before);

  send('晚餐 朋友煮的咖哩 650/25/30/70');
  assert.ok(foods().includes('朋友煮的咖哩'), '沒寫不存就照舊存');
});

test('不存：食物庫的食物照常記錄並提示；找不到、沒寫餐別都保留不存', () => {
  const { send, lastText, live, ids } = setup();
  let t = lastText(send('早餐 鮪魚飯糰 不存'));
  assert.match(t, /早餐：鮪魚飯糰/);
  assert.match(t, /「不存」只對自己輸入營養值的新食物有用/);

  t = lastText(send('晚餐 咖哩 不存'));
  assert.match(t, /這次不會存進食物庫/);
  assert.match(t, /晚餐 咖哩 550\/17\/30\/58 不存/);

  const msgs = send('咖哩 650/25/30/70 不存');
  const texts = msgs[msgs.length - 1].quickReply.items.map((i) => i.action.text);
  assert.ok(texts.every((x) => / 不存$/.test(x)), JSON.stringify(texts));
  const before = live(ids.food).length;
  send(texts[0]);
  assert.equal(live(ids.food).length, before);
});

test('不存：數值確認後仍不存；多行只影響寫了的那一行', () => {
  const { send, lastText, live, ids, notion } = setup();
  const foods = () => live(ids.food).map((p) => notion.val(p, '食物名稱'));
  assert.match(lastText(send('晚餐 喜酒 2500/80/120/200 不存')), /確定要記錄嗎/);
  send('確定');
  assert.equal(live(ids.meal).length, 1);
  assert.ok(!foods().includes('喜酒'));

  send('午餐 便當 700/25/25/90 不存\n點心 豆漿 120/8/4/10');
  assert.ok(!foods().includes('便當'));
  assert.ok(foods().includes('豆漿'));
});

// ---------------- 設定工具 ----------------

test('setupCreateDatabases：有 ADMIN_USER_IDS 就直接登記成管理員；已登記就只印設定', () => {
  const notion = makeFakeNotion();
  const app = loadApp({ notion, now: NOON });
  const page = notion.addPage('健康紀錄');
  app.props.NOTION_TOKEN = 'notion-token';
  app.props.SETUP_PARENT_PAGE = page.id;
  app.props.ADMIN_USER_IDS = UID;
  app.props.DATA_OWNER_NAME = '小華';
  app.run('setupCreateDatabases()');
  const u = JSON.parse(app.props['user:' + UID]);
  assert.equal(u.name, '小華');
  assert.equal(u.role, 'admin');
  assert.ok(u.daily && u.meal && u.food);
  assert.equal(Object.values(notion.dbs).length, 3);

  app.run('setupCreateDatabases()');
  assert.equal(JSON.parse(app.props['user:' + UID]).daily, u.daily, '已登記的人不會被覆蓋');
  assert.equal(Object.keys(app.props).filter((k) => k.startsWith('user:')).length, 1);
});
