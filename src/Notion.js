/**
 * Notion API 的底層工具：呼叫 API、讀取資料庫結構、依欄位型別組出屬性值。
 */

function notionFetch_(token, method, path, body) {
  const options = {
    method: method,
    muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + token, 'Notion-Version': CONFIG.NOTION_VERSION },
  };
  if (body) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(body);
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = UrlFetchApp.fetch('https://api.notion.com/v1' + path, options);
    const code = res.getResponseCode();
    if (code === 429 || code >= 500) {
      Utilities.sleep(400 * (attempt + 1) * (attempt + 1));
      continue;
    }
    const text = res.getContentText();
    const json = text ? JSON.parse(text) : {};
    if (code >= 400) {
      throw new Error('Notion API ' + code + '：' + (json.message || text));
    }
    return json;
  }
  throw new Error('Notion API 忙碌中，請稍後再試');
}

/** 從 Notion 網址或 ID 取出 32 碼的 ID */
function normalizeNotionId_(s) {
  if (!s) return '';
  const str = String(s).trim();
  const noQuery = str.split('?')[0].split('#')[0];
  const uuid = noQuery.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (uuid) return uuid[0].replace(/-/g, '').toLowerCase();
  // 網址最後的 32 碼（前後不能再接其他十六進位字元）
  const all = noQuery.match(/(?:^|[^0-9a-f])([0-9a-f]{32})(?![0-9a-f])/gi);
  if (!all) return str;
  return all[all.length - 1].slice(-32).toLowerCase();
}

function normName_(s) {
  return String(s).replace(/\s/g, '').replace(/（/g, '(').replace(/）/g, ')').toLowerCase();
}

/** 在一組屬性名稱裡找出符合候選名稱的那一個 */
function matchName_(names, candidates) {
  const list = Array.isArray(candidates) ? candidates : [candidates];
  for (const c of list) {
    const target = normName_(c);
    const hit = names.find((n) => normName_(n) === target);
    if (hit) return hit;
  }
  return null;
}

/**
 * 讀取資料庫結構（快取 30 分鐘）。
 * 回傳 { id, title: 標題欄位名稱, types: { 欄位名稱: 型別 } }
 */
function getSchema_(ctx, dbId) {
  const cache = CacheService.getScriptCache();
  const key = 'schema_' + dbId;
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  const db = notionFetch_(ctx.token, 'get', '/databases/' + dbId);
  const types = {};
  let title = null;
  Object.keys(db.properties).forEach((name) => {
    types[name] = db.properties[name].type;
    if (db.properties[name].type === 'title') title = name;
  });
  const schema = { id: dbId, title: title, types: types };
  cache.put(key, JSON.stringify(schema), 1800);
  return schema;
}

function clearSchemaCache_(dbIds) {
  CacheService.getScriptCache().removeAll(dbIds.map((id) => 'schema_' + id));
}

function resolveProp_(schema, candidates) {
  return matchName_(Object.keys(schema.types), candidates);
}

/** 依欄位型別組出 Notion 屬性值；唯讀型別（rollup、formula）回傳 undefined */
function buildPropValue_(type, value) {
  switch (type) {
    case 'title':
      return { title: [{ text: { content: String(value) } }] };
    case 'rich_text':
      return { rich_text: value ? [{ text: { content: String(value).slice(0, 2000) } }] : [] };
    case 'number':
      return { number: value == null || value === '' ? null : Number(value) };
    case 'select':
      return { select: value ? { name: String(value) } : null };
    case 'status':
      return { status: { name: String(value) } };
    case 'multi_select':
      return { multi_select: value ? [{ name: String(value) }] : [] };
    case 'date':
      return { date: value ? { start: value } : null };
    case 'relation':
      return { relation: (Array.isArray(value) ? value : [value]).map((id) => ({ id: id })) };
    case 'url':
      return { url: value || null };
    case 'checkbox':
      return { checkbox: !!value };
    default:
      return undefined;
  }
}

/** 把值放進 properties 物件；欄位不存在就略過，回傳實際欄位名稱或 null */
function setProp_(schema, props, candidates, value) {
  const name = resolveProp_(schema, candidates);
  if (!name) return null;
  const v = buildPropValue_(schema.types[name], value);
  if (v === undefined) return null;
  props[name] = v;
  return name;
}

/** 從頁面讀出欄位值（數字、rollup、文字、select、日期、relation） */
function readProp_(page, candidates) {
  const name = matchName_(Object.keys(page.properties), candidates);
  if (!name) return null;
  return readPropValue_(page.properties[name]);
}

function readPropValue_(p) {
  if (!p) return null;
  switch (p.type) {
    case 'number':
      return p.number;
    case 'rollup':
      if (p.rollup.type === 'number') return p.rollup.number;
      if (p.rollup.type === 'date') return p.rollup.date ? p.rollup.date.start : null;
      return null;
    case 'formula':
      return p.formula[p.formula.type] == null ? null : p.formula[p.formula.type];
    case 'title':
      return p.title.map((t) => t.plain_text).join('');
    case 'rich_text':
      return p.rich_text.map((t) => t.plain_text).join('');
    case 'select':
      return p.select ? p.select.name : null;
    case 'status':
      return p.status ? p.status.name : null;
    case 'date':
      return p.date ? p.date.start : null;
    case 'relation':
      return p.relation.map((r) => r.id);
    case 'url':
      return p.url;
    default:
      return null;
  }
}

function notionQuery_(ctx, dbId, body, maxPages) {
  const results = [];
  let cursor;
  const limit = maxPages || 10;
  for (let i = 0; i < limit; i++) {
    const req = Object.assign({ page_size: 100 }, body || {});
    if (cursor) req.start_cursor = cursor;
    const res = notionFetch_(ctx.token, 'post', '/databases/' + dbId + '/query', req);
    res.results.forEach((r) => results.push(r));
    if (!res.has_more) break;
    cursor = res.next_cursor;
  }
  return results;
}

function notionCreatePage_(ctx, dbId, props) {
  return notionFetch_(ctx.token, 'post', '/pages', { parent: { database_id: dbId }, properties: props });
}

function notionUpdatePage_(ctx, pageId, props) {
  return notionFetch_(ctx.token, 'patch', '/pages/' + pageId, { properties: props });
}

function notionGetPage_(ctx, pageId) {
  return notionFetch_(ctx.token, 'get', '/pages/' + pageId);
}

/** 封存頁面（會進 Notion 垃圾桶，30 天內可還原） */
function notionArchivePage_(ctx, pageId, archived) {
  return notionFetch_(ctx.token, 'patch', '/pages/' + pageId, { archived: archived !== false });
}
