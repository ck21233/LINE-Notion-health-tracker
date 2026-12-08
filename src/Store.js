/**
 * 健康紀錄的資料存取：每日紀錄、飲食明細、食物庫。
 */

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

function dailyTitle_(dateStr) {
  const p = dateStr.split('-').map(Number);
  return Utilities.formatDate(new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)), 'UTC', CONFIG.DAILY_TITLE_FORMAT);
}

function prettyDate_(dateStr) {
  const p = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2], 12));
  const w = '日一二三四五六'.charAt(d.getUTCDay());
  return p[1] + '/' + p[2] + '（' + w + '）';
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
  if (m.note) setProp_(schema, props, CONFIG.MEAL.note, m.note);
  if (m.dailyId) setProp_(schema, props, CONFIG.MEAL.relation, [m.dailyId]);
  CONFIG.NUTRIENTS.forEach((x) => {
    if (m.nutrients[x.key] != null) setProp_(schema, props, x.meal, m.nutrients[x.key]);
  });
  return notionCreatePage_(ctx, ctx.mealDb, props).id;
}

function toMeal_(page, schema) {
  const n = {};
  CONFIG.NUTRIENTS.forEach((x) => {
    const v = readProp_(page, x.meal);
    if (typeof v === 'number') n[x.key] = v;
  });
  return {
    id: page.id,
    date: readProp_(page, CONFIG.MEAL.date),
    meal: readProp_(page, CONFIG.MEAL.meal),
    name: readProp_(page, schema.title) || '',
    nutrients: n,
  };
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

function sumNutrients_(meals) {
  const t = {};
  CONFIG.NUTRIENTS.forEach((x) => (t[x.key] = 0));
  meals.forEach((m) => {
    Object.keys(m.nutrients).forEach((k) => (t[k] = (t[k] || 0) + m.nutrients[k]));
  });
  Object.keys(t).forEach((k) => (t[k] = round1_(t[k])));
  return t;
}
