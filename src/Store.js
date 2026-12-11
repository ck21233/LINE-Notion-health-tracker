/**
 * 存取層：指令邏輯透過 getStore_(ctx) 讀寫資料，不直接呼叫 Notion。
 *
 * 輸入輸出都是一般的 JS 物件，數值用欄位 key 表示（weight、water、kcal…），不出現 Notion 欄位名稱。
 * 目前只有 Notion 一種實作（StoreNotion.js）；之後要支援其他儲存方式，只要提供同樣的方法。
 *
 *   每日紀錄
 *     getDay(date)                 某天的紀錄 { id, date, weight, bodyFat, water, sleep, exercise, note }，沒有則 null
 *     canWriteDay(key)             這個欄位能不能寫（資料庫裡有沒有對應的欄位）
 *     updateDay(date, patch)       寫入 { water: 800 }，null 代表清空；那天沒有紀錄就建立。回傳寫入的 key
 *     daysInRange(start, end)      期間內的每日紀錄（依日期排序）
 *     lastDayWith(key, before)     before 之前最近一次有填 key 的紀錄
 *   飲食明細
 *     createMeal(m)                m = { name, meal, date, nutrients, method, note }，回傳 ID
 *     mealsInRange(start, end)     [{ id, date, meal, name, nutrients }]
 *     archiveMeal(id, archived)    封存（移到垃圾桶）或還原
 *   食物庫
 *     findFoods(name, mode)        mode：'exact'、'auto'、'contains'，回傳 [{ id, name, nutrients }]
 *     createFood(name, nutrients)  回傳 ID
 *     archiveFood(id, archived)
 *   其他
 *     restoreLegacyProps(action)   還原舊格式的撤銷紀錄
 *
 * 日期一律是 yyyy-MM-dd 字串。
 */

function getStore_(ctx) {
  return notionStore_(ctx);
}

/** 「邏輯上的今天」：凌晨 4 點前算前一天。回傳 yyyy-MM-dd */
function logicalDate_(offsetDays) {
  const ms = Date.now() - CONFIG.DAY_START_HOUR * 3600 * 1000 + (offsetDays || 0) * 86400000;
  return Utilities.formatDate(new Date(ms), CONFIG.TZ, 'yyyy-MM-dd');
}

/** yyyy-MM-dd 加減天數 */
function addDays_(dateStr, n) {
  const p = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n, 12));
  return Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd');
}

function prettyDate_(dateStr) {
  const p = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2], 12));
  const w = '日一二三四五六'.charAt(d.getUTCDay());
  return p[1] + '/' + p[2] + '（' + w + '）';
}

function sumNutrients_(meals) {
  const t = {};
  CONFIG.NUTRIENTS.forEach((x) => (t[x.key] = 0));
  meals.forEach((m) => {
    Object.keys(m.nutrients).forEach((k) => (t[k] = (t[k] || 0) + m.nutrients[k]));
  });
  Object.keys(t).forEach((k) => (t[k] = round1_(t[k])));
  return t;
}
