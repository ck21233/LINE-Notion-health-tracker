/**
 * 存取層的 Notion 實作：把「每日紀錄／飲食明細／食物庫」的讀寫轉成 Notion API 呼叫。
 *
 * 對外只透過 notionStore_(ctx) 回傳的物件使用（介面說明見 Store.js）。
 * 這個檔案以外的指令邏輯只認得欄位 key（weight、water、kcal…），不碰 Notion 欄位名稱。
 */

function notionStore_(ctx) {
  return {
    // ---------- 每日紀錄 ----------
    getDay: (date) => {
      const id = getDailyId_(ctx, date, false);
      return id ? toDaily_(notionGetPage_(ctx, id)) : null;
    },
    canWriteDay: (key) => canWriteDay_(ctx, key),
    updateDay: (date, patch) => updateDay_(ctx, date, patch),
    daysInRange: (start, end) => dailyInRange_(ctx, start, end),
    allDays: () => allDays_(ctx),
    lastDayWith: (key, beforeDate) => lastDailyWith_(ctx, key, beforeDate),

    // ---------- 飲食明細 ----------
    createMeal: (m) => createMealOnDay_(ctx, m),
    getMeal: (id) => getMeal_(ctx, id),
    updateMeal: (id, patch) => updateMeal_(ctx, id, patch),
    mealsInRange: (start, end) => mealsInRange_(ctx, start, end),
    allMeals: () => allMeals_(ctx),
    archiveMeal: (id, archived) => notionArchivePage_(ctx, id, archived),

    // ---------- 食物庫 ----------
    findFoods: (name, mode) => findFoods_(ctx, name, mode),
    allFoods: () => allFoods_(ctx),
    createFood: (name, nutrients) => createFood_(ctx, name, nutrients),
    archiveFood: (id, archived) => notionArchivePage_(ctx, id, archived),

    // ---------- 舊格式的撤銷紀錄 ----------
    restoreLegacyProps: (action) => restoreLegacyProps_(ctx, action),
  };
}

function dailyTitle_(dateStr) {
  const p = dateStr.split('-').map(Number);
  return Utilities.formatDate(new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)), 'UTC', CONFIG.DAILY_TITLE_FORMAT);
}

// ---------- 每日健康紀錄 ----------

function findDailyPage_(ctx, dateStr) {
  const schema = getSchema_(ctx, ctx.dailyDb);
  const dateProp = resolveProp_(schema, CONFIG.DAILY.date);
  let r = [];
  if (dateProp) {
    r = notionQuery_(ctx, ctx.dailyDb, { filter: { property: dateProp, date: { equals: dateStr } }, page_size: 1 }, 1);
  }
  if (!r.length && schema.title) {
    r = notionQuery_(ctx, ctx.dailyDb, { filter: { property: schema.title, title: { equals: dailyTitle_(dateStr) } }, page_size: 1 }, 1);
  }
  return r[0] || null;
}

/** 取得（或建立）某天的「每日健康紀錄」頁面 ID */
function getDailyId_(ctx, dateStr, create) {
  const cache = CacheService.getScriptCache();
  const key = 'daily_' + ctx.dailyDb + '_' + dateStr;
  const hit = cache.get(key);
  if (hit) return hit;

  let page = findDailyPage_(ctx, dateStr);
  if (!page && create) {
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      page = findDailyPage_(ctx, dateStr);
      if (!page) {
        const schema = getSchema_(ctx, ctx.dailyDb);
        const props = {};
        props[schema.title] = buildPropValue_('title', dailyTitle_(dateStr));
        setProp_(schema, props, CONFIG.DAILY.date, dateStr);
        page = notionCreatePage_(ctx, ctx.dailyDb, props);
      }
    } finally {
      lock.releaseLock();
    }
  }
  if (!page) return null;
  cache.put(key, page.id, 3600);
  return page.id;
}

function forgetDailyId_(ctx, dateStr) {
  CacheService.getScriptCache().remove('daily_' + ctx.dailyDb + '_' + dateStr);
}

function toDaily_(page) {
  const d = {
    id: page.id,
    date: readProp_(page, CONFIG.DAILY.date),
    note: readProp_(page, CONFIG.DAILY.note),
  };
  CONFIG.METRICS.forEach((m) => {
    d[m.key] = readProp_(page, CONFIG.DAILY[m.key]);
  });
  return d;
}

/** 每日紀錄有沒有可以寫入的欄位：身體數據要是數字欄位，備註只要存在 */
function canWriteDay_(ctx, key) {
  const schema = getSchema_(ctx, ctx.dailyDb);
  const field = resolveProp_(schema, CONFIG.DAILY[key]);
  if (!field) return false;
  return key === 'note' || schema.types[field] === 'number';
}

/**
 * 寫入某天的欄位，例如 { water: 800, note: '聚餐' }；值為 null 代表清空。
 * 那一天還沒有頁面就建立。回傳實際寫入的 key 清單。
 */
function updateDay_(ctx, dateStr, patch) {
  const schema = getSchema_(ctx, ctx.dailyDb);
  const props = {};
  const written = [];
  Object.keys(patch).forEach((key) => {
    if (!CONFIG.DAILY[key] || key === 'date') return;
    if (setProp_(schema, props, CONFIG.DAILY[key], patch[key])) written.push(key);
  });
  if (!written.length) return written;
  const id = getDailyId_(ctx, dateStr, true);
  try {
    notionUpdatePage_(ctx, id, props);
  } catch (err) {
    // 快取裡的每日頁面可能已被刪掉，重新找一次
    forgetDailyId_(ctx, dateStr);
    notionUpdatePage_(ctx, getDailyId_(ctx, dateStr, true), props);
  }
  return written;
}

function dailyInRange_(ctx, start, end) {
  const schema = getSchema_(ctx, ctx.dailyDb);
  const dateProp = resolveProp_(schema, CONFIG.DAILY.date);
  if (!dateProp) throw new Error('「每日健康紀錄」找不到日期欄位「' + CONFIG.DAILY.date + '」');
  const pages = notionQuery_(ctx, ctx.dailyDb, {
    filter: { and: [
      { property: dateProp, date: { on_or_after: start } },
      { property: dateProp, date: { on_or_before: end } },
    ] },
    sorts: [{ property: dateProp, direction: 'ascending' }],
  });
  return pages.map(toDaily_).filter((d) => d.date);
}

/** 最近一次有填某個欄位的紀錄（例如上一次量體重） */
function lastDailyWith_(ctx, metricKey, beforeDate) {
  const schema = getSchema_(ctx, ctx.dailyDb);
  const dateProp = resolveProp_(schema, CONFIG.DAILY.date);
  const field = resolveProp_(schema, CONFIG.DAILY[metricKey]);
  if (!dateProp || !field || schema.types[field] !== 'number') return null;
  const r = notionQuery_(ctx, ctx.dailyDb, {
    filter: { and: [
      { property: dateProp, date: { before: beforeDate } },
      { property: field, number: { is_not_empty: true } },
    ] },
    sorts: [{ property: dateProp, direction: 'descending' }],
    page_size: 1,
  }, 1);
  return r.length ? toDaily_(r[0]) : null;
}

// ---------- 食物庫 ----------

function toFood_(page, schema) {
  const n = {};
  CONFIG.NUTRIENTS.forEach((x) => {
    const v = readProp_(page, x.food);
    if (typeof v === 'number') n[x.key] = v;
  });
  return { id: page.id, name: readProp_(page, schema.title) || '', nutrients: n };
}

/**
 * 找食物。mode：
 *   'exact'    只找名稱完全相同的
 *   'auto'     先找完全相同的，找不到再找包含關鍵字的（預設）
 *   'contains' 直接找包含關鍵字的
 */
function findFoods_(ctx, name, mode) {
  const schema = getSchema_(ctx, ctx.foodDb);
  if (mode !== 'contains') {
    const exact = notionQuery_(ctx, ctx.foodDb, { filter: { property: schema.title, title: { equals: name } }, page_size: 5 }, 1);
    if (exact.length || mode === 'exact') return exact.map((p) => toFood_(p, schema));
  }
  const r = notionQuery_(ctx, ctx.foodDb, { filter: { property: schema.title, title: { contains: name } }, page_size: 20 }, 1);
  return r.map((p) => toFood_(p, schema)).sort((a, b) => a.name.length - b.name.length);
}

function createFood_(ctx, name, nutrients) {
  const schema = getSchema_(ctx, ctx.foodDb);
  const props = {};
  props[schema.title] = buildPropValue_('title', name);
  CONFIG.NUTRIENTS.forEach((x) => {
    if (nutrients[x.key] != null) setProp_(schema, props, x.food, nutrients[x.key]);
  });
  return notionCreatePage_(ctx, ctx.foodDb, props).id;
}

// ---------- 飲食明細 ----------

function createMeal_(ctx, m) {
  const schema = getSchema_(ctx, ctx.mealDb);
  const props = {};
  props[schema.title] = buildPropValue_('title', m.name);
  setProp_(schema, props, CONFIG.MEAL.date, m.date);
  setProp_(schema, props, CONFIG.MEAL.meal, m.meal);
  setProp_(schema, props, CONFIG.MEAL.method, m.method);
  if (m.multiplier != null) setProp_(schema, props, CONFIG.MEAL.multiplier, m.multiplier);
  if (m.note) setProp_(schema, props, CONFIG.MEAL.note, m.note);
  if (m.dailyId) setProp_(schema, props, CONFIG.MEAL.relation, [m.dailyId]);
  CONFIG.NUTRIENTS.forEach((x) => {
    if (m.nutrients[x.key] != null) setProp_(schema, props, x.meal, m.nutrients[x.key]);
  });
  return notionCreatePage_(ctx, ctx.mealDb, props).id;
}

/** 新增一筆飲食並關聯到當天的每日紀錄（那一天還沒有就建立），回傳 ID */
function createMealOnDay_(ctx, m) {
  const meal = Object.assign({}, m);
  try {
    meal.dailyId = getDailyId_(ctx, m.date, true);
    return createMeal_(ctx, meal);
  } catch (err) {
    // 快取裡的每日頁面可能已被刪掉，重新找一次
    forgetDailyId_(ctx, m.date);
    meal.dailyId = getDailyId_(ctx, m.date, true);
    return createMeal_(ctx, meal);
  }
}

/**
 * 份量：優先讀「份量」欄位；舊紀錄沒有這個欄位時，從名稱後綴「×N」解析，解析不到就是 1。
 * baseName 是去掉「×N」的食物名稱。
 */
function toMeal_(page, schema) {
  const n = {};
  CONFIG.NUTRIENTS.forEach((x) => {
    const v = readProp_(page, x.meal);
    if (typeof v === 'number') n[x.key] = v;
  });
  const name = readProp_(page, schema.title) || '';
  let multiplier = readProp_(page, CONFIG.MEAL.multiplier);
  let baseName = name;
  const sm = name.match(/^(.*?)\s*×(\d+(?:\.\d+)?)$/);
  if (sm) {
    baseName = sm[1];
    if (typeof multiplier !== 'number') multiplier = parseFloat(sm[2]);
  }
  if (!(multiplier > 0)) multiplier = 1;
  return {
    id: page.id,
    date: readProp_(page, CONFIG.MEAL.date),
    meal: readProp_(page, CONFIG.MEAL.meal),
    name: name,
    baseName: baseName,
    multiplier: multiplier,
    nutrients: n,
  };
}

/** 讀一筆飲食；不是這個人的飲食明細（或找不到）回傳 null。已刪除的會帶 archived: true */
function getMeal_(ctx, id) {
  let page;
  try {
    page = notionGetPage_(ctx, id);
  } catch (err) {
    return null;
  }
  const parent = page.parent && page.parent.database_id;
  if (!parent || normalizeNotionId_(parent) !== ctx.mealDb) return null;
  const m = toMeal_(page, getSchema_(ctx, ctx.mealDb));
  m.archived = !!(page.archived || page.in_trash);
  return m;
}

/**
 * 修改一筆飲食。patch 可以有 name、meal、date、multiplier、nutrients（只改有給的營養素）。
 * 改日期時，「每日記錄」關聯也會一起改到新的那一天，Notion 的每日加總才會算對。
 */
function updateMeal_(ctx, id, patch) {
  const schema = getSchema_(ctx, ctx.mealDb);
  const props = {};
  if (patch.name != null) props[schema.title] = buildPropValue_('title', patch.name);
  if (patch.meal != null) setProp_(schema, props, CONFIG.MEAL.meal, patch.meal);
  if (patch.multiplier != null) setProp_(schema, props, CONFIG.MEAL.multiplier, patch.multiplier);
  if (patch.nutrients) {
    CONFIG.NUTRIENTS.forEach((x) => {
      if (x.key in patch.nutrients) setProp_(schema, props, x.meal, patch.nutrients[x.key]);
    });
  }
  if (patch.date) {
    setProp_(schema, props, CONFIG.MEAL.date, patch.date);
    const relation = resolveProp_(schema, CONFIG.MEAL.relation);
    if (relation) props[relation] = buildPropValue_('relation', [getDailyId_(ctx, patch.date, true)]);
  }
  try {
    notionUpdatePage_(ctx, id, props);
  } catch (err) {
    if (!patch.date) throw err;
    // 快取裡的每日頁面可能已被刪掉，重新找一次
    forgetDailyId_(ctx, patch.date);
    const relation = resolveProp_(schema, CONFIG.MEAL.relation);
    props[relation] = buildPropValue_('relation', [getDailyId_(ctx, patch.date, true)]);
    notionUpdatePage_(ctx, id, props);
  }
}

function mealsInRange_(ctx, start, end) {
  const schema = getSchema_(ctx, ctx.mealDb);
  const dateProp = resolveProp_(schema, CONFIG.MEAL.date);
  if (!dateProp) throw new Error('「飲食明細」找不到日期欄位「' + CONFIG.MEAL.date + '」');
  const pages = notionQuery_(ctx, ctx.mealDb, {
    filter: { and: [
      { property: dateProp, date: { on_or_after: start } },
      { property: dateProp, date: { on_or_before: end } },
    ] },
    sorts: [{ property: dateProp, direction: 'ascending' }],
  });
  return pages.map((p) => toMeal_(p, schema)).filter((m) => m.date);
}

// ---------- 舊格式的撤銷紀錄 ----------

/**
 * 還原舊格式的撤銷紀錄：{ type: 'props', db: 'daily', page, changes: [{ field: Notion 欄位名稱, prev }] }
 * 依紀錄裡的 db 找對應資料庫的 schema（舊版固定用每日紀錄的 schema）。
 */
function restoreLegacyProps_(ctx, a) {
  const dbId = { daily: ctx.dailyDb, meal: ctx.mealDb, food: ctx.foodDb }[a.db] || ctx.dailyDb;
  const schema = getSchema_(ctx, dbId);
  const props = {};
  a.changes.forEach((c) => {
    const v = buildPropValue_(schema.types[c.field], c.prev);
    if (v !== undefined) props[c.field] = v;
  });
  notionUpdatePage_(ctx, a.page, props);
}

// ---------- 匯出用：讀取全部 ----------

// 最多讀幾頁（每頁 100 筆）
const EXPORT_MAX_PAGES_ = 100;

function allDays_(ctx) {
  const dateProp = resolveProp_(getSchema_(ctx, ctx.dailyDb), CONFIG.DAILY.date);
  const pages = notionQuery_(ctx, ctx.dailyDb, dateProp ? { sorts: [{ property: dateProp, direction: 'ascending' }] } : {}, EXPORT_MAX_PAGES_);
  return pages.map(toDaily_);
}

function allMeals_(ctx) {
  const schema = getSchema_(ctx, ctx.mealDb);
  const dateProp = resolveProp_(schema, CONFIG.MEAL.date);
  const pages = notionQuery_(ctx, ctx.mealDb, dateProp ? { sorts: [{ property: dateProp, direction: 'ascending' }] } : {}, EXPORT_MAX_PAGES_);
  return pages.map((p) => toMeal_(p, schema));
}

function allFoods_(ctx) {
  const schema = getSchema_(ctx, ctx.foodDb);
  const pages = notionQuery_(ctx, ctx.foodDb, { sorts: [{ property: schema.title, direction: 'ascending' }] }, EXPORT_MAX_PAGES_);
  return pages.map((p) => toFood_(p, schema));
}
