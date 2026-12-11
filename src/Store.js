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
 *     allDays()                    全部的每日紀錄（匯出用）
 *     lastDayWith(key, before)     before 之前最近一次有填 key 的紀錄
 *   飲食明細
 *     createMeal(m)                m = { name, meal, date, nutrients, method, multiplier, note }，回傳 ID
 *     getMeal(id)                  { id, date, meal, name, baseName, multiplier, nutrients, archived }；
 *                                  不是這個人的飲食明細就回傳 null
 *     updateMeal(id, patch)        patch 可以有 name、meal、date、multiplier、nutrients；改日期會一起改關聯
 *     mealsInRange(start, end)     [{ id, date, meal, name, baseName, multiplier, nutrients }]
 *     allMeals()                   全部的飲食明細（匯出用）
 *     archiveMeal(id, archived)    封存（移到垃圾桶）或還原
 *   食物庫
 *     findFoods(name, mode)        mode：'exact'、'auto'、'contains'，回傳 [{ id, name, nutrients }]
 *     allFoods()                   整個食物庫（匯出用）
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

/** 兩個 yyyy-MM-dd 相差幾天（b - a） */
function daysBetween_(a, b) {
  const t = (s) => {
    const p = s.split('-').map(Number);
    return Date.UTC(p[0], p[1] - 1, p[2]);
  };
  return Math.round((t(b) - t(a)) / 86400000);
}

/**
 * 把解析器的日期（{ offset } 或 { year, month, day }）換成 yyyy-MM-dd。
 * 沒寫年份時取「不在未來、離今天最近」的那一天。
 * 回傳 { date } 或 { error }；forWrite 為 true 時另外檢查補登天數上限。
 */
function resolveDateRef_(ref, today, forWrite) {
  let date;
  let lastYear = false;
  if ('offset' in ref) {
    date = addDays_(today, ref.offset);
  } else {
    const pad = (n) => (n < 10 ? '0' : '') + n;
    const make = (y) => y + '-' + pad(ref.month) + '-' + pad(ref.day);
    const valid = (d) => addDays_(d, 0) === d;
    const y = ref.year || Number(today.slice(0, 4));
    date = make(y);
    // 沒寫年份：今年的這一天還沒到（或今年沒有這一天，例如 2/29），就往前找一年
    if (!ref.year && (!valid(date) || date > today)) {
      if (valid(date)) lastYear = true;
      date = make(y - 1);
    }
    if (!valid(date)) return { error: '沒有 ' + ref.month + '/' + ref.day + ' 這一天' };
  }
  if (date > today) return { error: '不能記未來的日期（' + prettyDate_(date) + '）' };
  if (forWrite && daysBetween_(date, today) > CONFIG.BACKFILL_MAX_DAYS) {
    // 例如 12/8 打「12/9」：多半是打錯日期，而不是要補登去年的 12/9
    if (lastYear) return { error: '不能記未來的日期（' + ref.month + '/' + ref.day + '）' };
    return { error: '只能補登 ' + CONFIG.BACKFILL_MAX_DAYS + ' 天內的紀錄（' + prettyDate_(date) + '），更早的請直接到 Notion 修改' };
  }
  return { date: date };
}

/** 不是今天時的日期標示，例如「12/10（四）」；今天回傳空字串 */
function dayTag_(date, today) {
  return date === today ? '' : prettyDate_(date);
}

/** 按鈕要帶的日期前綴，例如「12/10 」；今天回傳空字串 */
function datePrefix_(date, today) {
  return date === today ? '' : shortDate_(date) + ' ';
}

/** 「12/10」這種短日期 */
function shortDate_(date) {
  const p = date.split('-').map(Number);
  return p[1] + '/' + p[2];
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
