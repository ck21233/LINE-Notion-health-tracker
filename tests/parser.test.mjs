import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPure } from './harness.mjs';

const run = loadPure();
const parse = (t) => JSON.parse(JSON.stringify(run(`parseMessage(${JSON.stringify(t)})`)));
const one = (t) => parse(t)[0];

test('餐別 + 食物庫品項', () => {
  assert.deepEqual(one('早餐 鮪魚飯糰'), { type: 'meal', meal: '早餐', food: { name: '鮪魚飯糰', multiplier: 1, nutrients: null } });
  assert.equal(one('早餐鮪魚飯糰').food.name, '鮪魚飯糰');
  assert.equal(one('中餐 便當').meal, '午餐');
  assert.equal(one('消夜 泡麵').meal, '宵夜');
});

test('份量倍數', () => {
  assert.equal(one('午餐 雞胸肉 x2').food.multiplier, 2);
  assert.equal(one('午餐 雞胸肉 ×1.5').food.multiplier, 1.5);
  assert.equal(one('午餐 雞胸肉 *3').food.multiplier, 3);
  assert.equal(one('午餐 雞胸肉 2份').food.multiplier, 2);
  assert.equal(one('午餐 雞胸肉 半份').food.multiplier, 0.5);
  assert.equal(one('午餐 雞胸肉 X2').food.name, '雞胸肉');
});

test('斜線格式', () => {
  const c = one('點心 大腸包小腸 550/17/30/58');
  assert.equal(c.food.name, '大腸包小腸');
  assert.deepEqual(c.food.nutrients, { kcal: 550, protein: 17, fat: 30, carbs: 58 });
  assert.deepEqual(one('點心 X 100/5/3/10/200/2/4').food.nutrients, { kcal: 100, protein: 5, fat: 3, carbs: 10, sodium: 200, fiber: 2, sugar: 4 });
  assert.deepEqual(one('點心 X 100//3').food.nutrients, { kcal: 100, fat: 3 });
  assert.deepEqual(one('點心 X 550／17／30／58').food.nutrients, { kcal: 550, protein: 17, fat: 30, carbs: 58 }, '全形斜線');
});

test('關鍵字格式', () => {
  const c = one('點心 大腸包小腸 熱量550 蛋白17 脂肪30 碳水58 鈉950');
  assert.equal(c.food.name, '大腸包小腸');
  assert.deepEqual(c.food.nutrients, { kcal: 550, protein: 17, fat: 30, carbs: 58, sodium: 950 });
  assert.deepEqual(one('點心 Y 熱量 550 蛋白 17g').food.nutrients, { kcal: 550, protein: 17 });
  assert.deepEqual(one('點心 Y 熱量550蛋白17').food.nutrients, { kcal: 550, protein: 17 });
  assert.deepEqual(one('點心 Y 飽和脂肪3 脂肪10 添加糖5 糖8').food.nutrients, { satFat: 3, fat: 10, addedSugar: 5, sugar: 8 });
  assert.deepEqual(one('點心 Y 熱量550 x2').food, { name: 'Y', multiplier: 2, nutrients: { kcal: 550 } });
});

test('名稱含空白、數字、符號', () => {
  assert.equal(one('早餐 光泉無加糖 濃豆漿').food.name, '光泉無加糖 濃豆漿');
  assert.equal(one('早餐 高纖豆漿300ml').food.name, '高纖豆漿300ml');
  assert.equal(one('點心 地瓜 $45').food.name, '地瓜 $45');
  assert.equal(one('早餐 無糖豆漿').food.name, '無糖豆漿');
});

test('身體數據', () => {
  assert.deepEqual(one('體重 107.1'), { type: 'metrics', items: [{ key: 'weight', value: 107.1, mode: 'set' }] });
  assert.deepEqual(one('體重107.1kg').items[0].value, 107.1);
  assert.deepEqual(one('水 500').items[0], { key: 'water', value: 500, mode: 'add' });
  assert.deepEqual(one('喝水 1.5L').items[0], { key: 'water', value: 1500, mode: 'add' });
  assert.deepEqual(one('水 =2000').items[0], { key: 'water', value: 2000, mode: 'set' });
  assert.deepEqual(one('睡 7.5').items[0], { key: 'sleep', value: 7.5, mode: 'set' });
  assert.deepEqual(one('運動 30分鐘').items[0], { key: 'exercise', value: 30, mode: 'add' });
  assert.deepEqual(one('運動 1小時').items[0], { key: 'exercise', value: 60, mode: 'add' });
  assert.equal(one('體重 107 體脂 30%').items.length, 2);
  assert.equal(one('體脂 30').items[0].key, 'bodyFat');
});

test('食物名稱不會被誤判成身體數據', () => {
  assert.equal(one('水煮蛋 x2').type, 'askMeal');
  assert.equal(one('水煮蛋 x2').food.name, '水煮蛋');
  assert.equal(one('運動飲料 500').type, 'askMeal');
});

test('其他指令', () => {
  assert.equal(one('今天').type, 'summary');
  assert.equal(one('昨天').offset, -1);
  assert.equal(one('撤銷').type, 'undo');
  assert.deepEqual(one('取消'), { type: 'undo', word: '取消' });
  assert.equal(one('確定').type, 'confirm');
  assert.equal(one('ＯＫ').type, 'confirm');
  assert.equal(one('取消確認').type, 'cancelConfirm');
  assert.equal(one('說明').type, 'help');
  assert.equal(one('圖表').type, 'chartMenu');
  assert.deepEqual(one('體重圖'), { type: 'chart', kind: 'weight', days: 30 });
  assert.deepEqual(one('圖 熱量 90'), { type: 'chart', kind: 'kcal', days: 90 });
  assert.deepEqual(one('營養圖 14天'), { type: 'chart', kind: 'macros', days: 14 });
  assert.equal(one('生活圖 3').days, 7, '最少 7 天');
  assert.equal(one('目標').type, 'showGoals');
  assert.deepEqual(one('目標 熱量 1800 蛋白 120 水 2500 體重 90').goals, { kcal: 1800, protein: 120, water: 2500, weight: 90 });
  assert.equal(one('目標 亂打').type, 'error');
  assert.deepEqual(one('查 雞胸'), { type: 'search', keyword: '雞胸' });
  assert.deepEqual(one('備註 今天聚餐'), { type: 'note', text: '今天聚餐' });
  assert.equal(one('新增食物 茶葉蛋 70/6/5/1').food.nutrients.kcal, 70);
  assert.equal(one('新增食物 茶葉蛋').type, 'error');
  assert.equal(one('早餐').type, 'error');
});

test('多行：沒寫餐別的沿用上一行', () => {
  const r = parse('早餐 茶葉蛋\n高纖豆漿300ml\n\n點心 大腸包小腸\n體重 107');
  assert.deepEqual(r.map((c) => c.type), ['meal', 'meal', 'meal', 'metrics']);
  assert.equal(r[1].meal, '早餐');
  assert.equal(r[2].meal, '點心');
});

test('只打食物名稱 → 詢問餐別', () => {
  const c = one('鮪魚飯糰 x2');
  assert.equal(c.type, 'askMeal');
  assert.equal(c.raw, '鮪魚飯糰 x2');
});

test('補算熱量', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(run('completeNutrients_({protein:10, fat:5, carbs:20})'))), { protein: 10, fat: 5, carbs: 20, kcal: 165 });
});

test('使用者實際範例：黏在一起的倍數、斜線中間有空白', () => {
  const r = parse('早餐 鮪魚飯糰\n茶葉蛋x2\n午餐 全家好吃雞肉便當 489/24.1/12.4/70.4/1139/ /5.5\n點心 可可脆皮泡芙 熱量314.2 蛋白質4.7 脂肪21.8 糖15 鈉137\n體重200 水2000');
  assert.deepEqual(r.map((c) => c.type), ['meal', 'meal', 'meal', 'meal', 'metrics']);
  assert.deepEqual(r[1], { type: 'meal', meal: '早餐', food: { name: '茶葉蛋', multiplier: 2, nutrients: null } });
  assert.deepEqual(r[2].food, { name: '全家好吃雞肉便當', multiplier: 1, nutrients: { kcal: 489, protein: 24.1, fat: 12.4, carbs: 70.4, sodium: 1139, sugar: 5.5 } });
  assert.deepEqual(r[3].food.nutrients, { kcal: 314.2, protein: 4.7, fat: 21.8, sugar: 15, sodium: 137 });
  assert.deepEqual(r[4].items, [{ key: 'weight', value: 200, mode: 'set' }, { key: 'water', value: 2000, mode: 'add' }]);
  assert.equal(one('早餐 茶葉蛋2份').food.multiplier, 2);
  assert.equal(one('早餐 Box2').food.name, 'Box2', '英文名稱不拆');
});

test('日期前綴（補登）', () => {
  const c = one('昨天 晚餐 滷肉飯');
  assert.equal(c.type, 'meal');
  assert.equal(c.meal, '晚餐');
  assert.deepEqual(c.dateRef, { offset: -1 });
  assert.equal(c.dateText, '昨天');
  assert.equal(one('昨天晚餐 滷肉飯').meal, '晚餐', '昨天後面可以不空格');
  assert.deepEqual(one('前天 體重 65').dateRef, { offset: -2 });
  assert.deepEqual(one('大前天 備註 聚餐').dateRef, { offset: -3 });
  assert.deepEqual(one('12/9 水 =2000').dateRef, { year: null, month: 12, day: 9 });
  assert.deepEqual(one('12-9 睡 7').dateRef, { year: null, month: 12, day: 9 });
  assert.deepEqual(one('12.9 運動 30').dateRef, { year: null, month: 12, day: 9 });
  assert.deepEqual(one('2026/12/9 體重 65').dateRef, { year: 2026, month: 12, day: 9 });
  assert.equal(one('１２／９ 體重 65').dateRef.day, 9, '全形也可以');
  assert.deepEqual(one('昨天 鮪魚飯糰').type, 'askMeal');
  assert.equal(one('昨天 鮪魚飯糰').raw, '鮪魚飯糰');
});

test('日期前綴：只有日期是看小結；不適用的指令會提示', () => {
  assert.equal(one('昨天').type, 'summary');
  assert.equal(one('前天').offset, -2);
  assert.equal(one('12/9').type, 'summary');
  assert.deepEqual(one('12/9').dateRef, { year: null, month: 12, day: 9 });
  assert.equal(one('昨天 目標 熱量 1800').type, 'error');
  assert.equal(one('昨天 查 雞胸').type, 'error');
});

test('日期前綴：不影響營養數值與一般食物', () => {
  assert.equal(one('550/17/30/58').dateRef, undefined, '月份不合理就不是日期');
  assert.notEqual(one('550/17/30/58').type, 'summary');
  assert.equal(one('13/5 體重 65').dateRef, undefined);
  assert.equal(one('12/9體重 65').dateRef, undefined, '數字日期後面一定要空格');
  assert.equal(one('點心 大腸包小腸 550/17/30/58').food.nutrients.kcal, 550);
  assert.equal(one('今日小結').type, 'summary');
});

test('日期前綴：多行沿用', () => {
  const r = parse('昨天 早餐 茶葉蛋\n高纖豆漿300ml 118/11/5/9\n晚餐 滷肉飯\n12/1 體重 65\n水 500');
  assert.deepEqual(r.map((c) => c.type), ['meal', 'meal', 'meal', 'metrics', 'metrics']);
  assert.deepEqual(r.slice(0, 3).map((c) => c.dateRef), [{ offset: -1 }, { offset: -1 }, { offset: -1 }]);
  assert.equal(r[1].meal, '早餐');
  assert.deepEqual(r[4].dateRef, { year: null, month: 12, day: 1 });

  // 單獨一行日期、後面還有其他行：當作後面幾行的日期
  const h = parse('12/9\n早餐 鮪魚飯糰\n水 500');
  assert.deepEqual(h.map((c) => c.type), ['meal', 'metrics']);
  assert.ok(h.every((c) => c.dateRef.day === 9));
  // 日期不會沿用到非記錄類指令
  assert.equal(parse('昨天 水 500\n今日小結')[1].dateRef, undefined);
});

test('修改與刪除的文字指令', () => {
  assert.deepEqual(one('修改'), { type: 'editList' });
  assert.deepEqual(one('修改 昨天'), { type: 'editList', dateRef: { offset: -1 } });
  assert.deepEqual(one('修改 12/9').dateRef, { year: null, month: 12, day: 9 });
  assert.equal(one('修改 什麼').type, 'error');
  assert.deepEqual(one('改 2'), { type: 'mealMenu', n: 2 });
  assert.deepEqual(one('修改 2'), { type: 'mealMenu', n: 2 });
  assert.deepEqual(one('改 2 x1.5'), { type: 'mealSet', n: 2, mult: 1.5 });
  assert.deepEqual(one('改2 ×2'), { type: 'mealSet', n: 2, mult: 2 });
  assert.deepEqual(one('改 2 3份'), { type: 'mealSet', n: 2, mult: 3 });
  assert.deepEqual(one('改 2 半份'), { type: 'mealSet', n: 2, mult: 0.5 });
  assert.deepEqual(one('改 2 晚餐'), { type: 'mealSet', n: 2, meal: '晚餐' });
  assert.deepEqual(one('改 2 中餐'), { type: 'mealSet', n: 2, meal: '午餐' });
  assert.deepEqual(one('改 2 昨天'), { type: 'mealSet', n: 2, toDateRef: { offset: -1 } });
  assert.deepEqual(one('改 2 12/9').toDateRef, { year: null, month: 12, day: 9 });
  assert.equal(one('改 2 隨便').type, 'error');
  assert.deepEqual(one('刪除 3'), { type: 'mealDelete', n: 3 });
  assert.equal(one('刪除上一筆').type, 'undo', '原本的撤銷別名不受影響');
  assert.deepEqual(one('清除 體重'), { type: 'clearMetric', key: 'weight' });
  assert.deepEqual(one('清除 水'), { type: 'clearMetric', key: 'water' });
  assert.deepEqual(one('清除 備註'), { type: 'clearMetric', key: 'note' });
  assert.deepEqual(one('昨天 清除 睡眠'), { type: 'clearMetric', key: 'sleep', dateRef: { offset: -1 }, dateText: '昨天' });
  assert.equal(one('清除 什麼').type, 'error');
  assert.deepEqual(one('列表 文字'), { type: 'listMode', mode: 'text' });
  assert.deepEqual(one('列表卡片模式'), { type: 'listMode', mode: 'card' });
});

test('邀請指令', () => {
  assert.deepEqual(one('邀請'), { type: 'invite', name: '', sharedFood: false, text: '邀請' });
  assert.deepEqual(one('邀請 媽媽'), { type: 'invite', name: '媽媽', sharedFood: false, text: '邀請 媽媽' });
  assert.deepEqual(one('邀請 媽媽 共用食物庫'), { type: 'invite', name: '媽媽', sharedFood: true, text: '邀請 媽媽 共用食物庫' });
  assert.equal(one('邀請 共用食物庫').name, '');
  assert.notEqual(one('邀請列表').type, 'invite');
});

test('暫停、恢復、刪除我的資料', () => {
  assert.deepEqual(one('暫停'), { type: 'pause' });
  assert.deepEqual(one('恢復'), { type: 'resume' });
  assert.deepEqual(one('刪除我的資料'), { type: 'deleteMe' });
  assert.deepEqual(one('確認刪除'), { type: 'confirmDelete' });
  assert.equal(one('刪除 2').type, 'mealDelete');
  assert.equal(one('刪除上一筆').type, 'undo');
});

test('匯出指令', () => {
  assert.deepEqual(one('匯出'), { type: 'export' });
  assert.deepEqual(one('匯出 飲食'), { type: 'export', item: 'meals' });
  assert.deepEqual(one('匯出每日'), { type: 'export', item: 'daily' });
  assert.deepEqual(one('匯出 食物庫'), { type: 'export', item: 'foods' });
  assert.deepEqual(one('匯出 全部'), { type: 'export', item: 'all' });
  assert.equal(one('匯出 照片').type, 'error');
});

test('管理員指令', () => {
  assert.deepEqual(one('邀請列表'), { type: 'admin', act: 'invites', text: '邀請列表' });
  assert.deepEqual(one('使用者列表'), { type: 'admin', act: 'users', text: '使用者列表' });
  assert.deepEqual(one('取消邀請 k7qm4p'), { type: 'admin', act: 'cancelInvite', code: 'K7QM4P', text: '取消邀請 k7qm4p' });
  assert.deepEqual(one('暫停 媽媽'), { type: 'admin', act: 'pause', name: '媽媽', text: '暫停 媽媽' });
  assert.equal(one('恢復 媽媽').act, 'resume');
  assert.equal(one('移除 媽媽').act, 'remove');
  assert.deepEqual(one('設為管理員 阿明'), { type: 'admin', act: 'setAdmin', name: '阿明', text: '設為管理員 阿明' });
  assert.equal(one('取消管理員 阿明').act, 'unsetAdmin');
  assert.deepEqual(one('暫停'), { type: 'pause' }, '單獨的暫停是自己');
  assert.deepEqual(one('恢復'), { type: 'resume' });
});

test('不存：只記錄、不存進食物庫', () => {
  let c = one('晚餐 朋友煮的咖哩 650/25/30/70 不存');
  assert.equal(c.type, 'meal');
  assert.equal(c.food.name, '朋友煮的咖哩');
  assert.equal(c.food.noSave, true);
  assert.equal(one('晚餐 不存 朋友煮的咖哩 650/25/30/70').food.name, '朋友煮的咖哩');
  assert.equal(one('晚餐 朋友煮的咖哩 不存食物庫 650/25/30/70').food.noSave, true);
  assert.equal(one('晚餐 咖哩 650/25/30/70 不存庫').food.noSave, true);
  c = one('午餐 便當 700/25/25/90 x2 不存');
  assert.equal(c.food.multiplier, 2);
  assert.equal(c.food.noSave, true);
  assert.equal(one('點心 雞排 熱量550 蛋白30 不存').food.nutrients.kcal, 550);
  c = one('點心 不存在的蛋糕 300/5/10/40');
  assert.equal(c.food.name, '不存在的蛋糕');
  assert.equal(c.food.noSave, undefined);
  assert.equal(one('咖哩 650/25/30/70 不存').type, 'askMeal');
  assert.match(one('新增食物 茶葉蛋 70/6/5/1 不存').message, /不能加「不存」/);
});
