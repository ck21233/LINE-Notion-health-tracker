// 在 Node 裡模擬 Apps Script 環境（Notion / LINE / Properties / Cache ...），用來測試 src/ 的程式。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

function formatDate(date, tz, pattern) {
  const parts = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).forEach((p) => (parts[p.type] = p.value));
  return pattern
    .replace('yyyy', parts.year)
    .replace('yy', parts.year.slice(2))
    .replace('MM', parts.month)
    .replace('dd', parts.day)
    .replace('HH', parts.hour)
    .replace(/\bH\b/, String(Number(parts.hour)))
    .replace('mm', parts.minute)
    .replace('ss', parts.second);
}

/** 只載入不需要 Google 服務的檔案（解析器測試用） */
export function loadPure() {
  const ctx = vm.createContext({ console });
  for (const f of ['Config.js', 'Parser.js']) {
    vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), ctx, { filename: f });
  }
  return (expr) => vm.runInContext(expr, ctx);
}

// ---------------- 假的 Notion ----------------

let seq = 0;
const newId = () => {
  seq += 1;
  const hex = seq.toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};
const bare = (id) => id.replace(/-/g, '');

export function makeFakeNotion() {
  const dbs = {};
  const pages = {};

  function addDb(id, props) {
    const properties = {};
    Object.entries(props).forEach(([name, type]) => (properties[name] = { type }));
    dbs[bare(id)] = { id, properties };
  }

  function store(type, v) {
    const val = v[type];
    switch (type) {
      case 'title':
      case 'rich_text':
        return { type, [type]: val.map((t) => ({ plain_text: t.text.content })) };
      default:
        return { type, [type]: val };
    }
  }

  function createPage(dbId, props) {
    const db = dbs[bare(dbId)];
    if (!db) throw { code: 404, message: 'Could not find database' };
    const page = { id: newId(), dbId: bare(dbId), parent: { type: 'database_id', database_id: db.id }, archived: false, properties: {} };
    Object.entries(db.properties).forEach(([name, def]) => {
      page.properties[name] = { type: def.type, [def.type]: def.type === 'title' || def.type === 'rich_text' || def.type === 'relation' ? [] : null };
    });
    Object.entries(props).forEach(([name, v]) => {
      if (!db.properties[name]) throw { code: 400, message: `${name} is not a property that exists.` };
      const type = db.properties[name].type;
      if (!(type in v)) throw { code: 400, message: `${name} is expected to be ${type}.` };
      page.properties[name] = store(type, v);
    });
    pages[bare(page.id)] = page;
    return page;
  }

  function val(page, name) {
    const p = page.properties[name];
    if (!p) return undefined;
    if (p.type === 'title' || p.type === 'rich_text') return p[p.type].map((t) => t.plain_text).join('');
    if (p.type === 'date') return p.date ? p.date.start : null;
    return p[p.type];
  }

  function match(page, f) {
    if (f.and) return f.and.every((x) => match(page, x));
    const v = val(page, f.property);
    if (f.title) {
      if ('equals' in f.title) return v === f.title.equals;
      if ('contains' in f.title) return v.toLowerCase().includes(f.title.contains.toLowerCase());
    }
    if (f.date) {
      if (!v) return false;
      const d = f.date;
      if ('equals' in d) return v === d.equals;
      if ('on_or_after' in d) return v >= d.on_or_after;
      if ('on_or_before' in d) return v <= d.on_or_before;
      if ('before' in d) return v < d.before;
    }
    if (f.number) {
      if (f.number.is_not_empty) return v != null;
    }
    throw new Error('fake notion: 不支援的 filter ' + JSON.stringify(f));
  }

  // 一般頁面（不在資料庫裡，例如「媽媽 的健康紀錄」）
  function addPage(title, parentPageId) {
    const page = { id: newId(), dbId: null, parent: parentPageId ? { type: 'page_id', page_id: parentPageId } : { type: 'workspace' }, archived: false, title, properties: {} };
    pages[bare(page.id)] = page;
    return page;
  }

  function createDb(body) {
    const id = newId();
    const title = body.title.map((t) => t.text.content).join('');
    const properties = {};
    Object.entries(body.properties).forEach(([name, def]) => {
      const type = Object.keys(def)[0];
      properties[name] = { type, [type]: def[type] };
      if (type === 'relation' && def.relation.type === 'dual_property') {
        dbs[bare(def.relation.database_id)].properties['Related to ' + title + ' (' + name + ')'] = { type: 'relation' };
      }
    });
    const db = { id, title, parentPage: bare(body.parent.page_id), archived: false, properties };
    dbs[bare(id)] = db;
    return db;
  }

  const failures = []; // 測試用：[{ method, re }] 符合的請求會失敗一次
  const calls = [];
  function handle(method, p, body) {
    calls.push({ method, path: p, body });
    const fi = failures.findIndex((f) => f.method === method && f.re.test(p));
    if (fi >= 0) {
      failures.splice(fi, 1);
      throw { code: 400, message: 'validation_error (fake)' };
    }
    let m;
    if (method === 'post' && p === '/databases') {
      if (!pages[bare(body.parent.page_id)]) throw { code: 404, message: 'Could not find page' };
      return createDb(body);
    }
    if (method === 'get' && (m = p.match(/^\/databases\/([\w-]+)$/))) {
      const db = dbs[bare(m[1])];
      if (!db) throw { code: 404, message: 'Could not find database' };
      return db;
    }
    if (method === 'patch' && (m = p.match(/^\/databases\/([\w-]+)$/))) {
      const db = dbs[bare(m[1])];
      if (!db) throw { code: 404, message: 'Could not find database' };
      Object.entries(body.properties || {}).forEach(([name, def]) => {
        if (def && def.name) {
          db.properties[def.name] = db.properties[name];
          delete db.properties[name];
        } else if (def === null) {
          delete db.properties[name];
        } else {
          const type = Object.keys(def)[0];
          db.properties[name] = { type, [type]: def[type] };
        }
      });
      return db;
    }
    if (method === 'post' && (m = p.match(/^\/databases\/([\w-]+)\/query$/))) {
      let list = Object.values(pages).filter((pg) => pg.dbId === bare(m[1]) && !pg.archived);
      if (body.filter) list = list.filter((pg) => match(pg, body.filter));
      if (body.sorts) {
        const s = body.sorts[0];
        list.sort((a, b) => (val(a, s.property) < val(b, s.property) ? -1 : 1) * (s.direction === 'descending' ? -1 : 1));
      }
      return { results: list.slice(0, body.page_size || 100), has_more: false };
    }
    if (method === 'delete' && (m = p.match(/^\/blocks\/([\w-]+)$/))) {
      const target = dbs[bare(m[1])] || pages[bare(m[1])];
      if (!target) throw { code: 404, message: 'Could not find block' };
      target.archived = true;
      return target;
    }
    if (method === 'post' && p === '/pages' && body.parent.page_id) {
      if (!pages[bare(body.parent.page_id)]) throw { code: 404, message: 'Could not find page' };
      return addPage(body.properties.title.title.map((t) => t.text.content).join(''), body.parent.page_id);
    }
    if (method === 'post' && p === '/pages') return createPage(body.parent.database_id, body.properties);
    if ((m = p.match(/^\/pages\/([\w-]+)$/))) {
      const page = pages[bare(m[1])];
      if (!page || (page.archived && method === 'patch' && body.properties)) throw { code: 404, message: 'Could not find page' };
      if (method === 'get') return page;
      if (body.archived !== undefined) {
        page.archived = body.archived;
        // 封存一般頁面時，裡面的資料庫一起封存
        Object.values(dbs).filter((d) => d.parentPage === bare(page.id)).forEach((d) => (d.archived = body.archived));
      }
      if (body.properties) {
        const db = dbs[page.dbId];
        Object.entries(body.properties).forEach(([name, v]) => (page.properties[name] = store(db.properties[name].type, v)));
      }
      return page;
    }
    throw new Error('fake notion: 不支援 ' + method + ' ' + p);
  }

  return { addDb, addPage, handle, pages, dbs, calls, failures, val, createPage };
}

// ---------------- 假的 Apps Script 全域物件 ----------------

export function loadApp({ notion, now }) {
  const props = {};
  const cache = {};
  const lineCalls = [];
  const clock = { now: now || Date.now() };
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) {
      if (a.length) super(...a);
      else super(clock.now);
    }
    static now() {
      return clock.now;
    }
  }

  const response = (code, obj) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(obj) });

  const g = {
    console: { log() {}, warn() {}, error() {}, info() {} },
    Date: FakeDate,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in props ? props[k] : null),
        setProperty: (k, v) => (props[k] = String(v)),
        deleteProperty: (k) => delete props[k],
        getKeys: () => Object.keys(props),
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (k in cache ? cache[k] : null),
        put: (k, v) => (cache[k] = v),
        remove: (k) => delete cache[k],
        removeAll: (ks) => ks.forEach((k) => delete cache[k]),
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: {
      formatDate,
      sleep() {},
      getUuid: () => crypto.randomUUID(),
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      // Apps Script 回傳有號位元組陣列
      computeDigest: (alg, s) => Array.from(crypto.createHash(alg).update(s, 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b)),
    },
    UrlFetchApp: {
      fetch(url, opt) {
        const body = opt.payload ? JSON.parse(opt.payload) : undefined;
        if (url.startsWith('https://api.notion.com/v1')) {
          try {
            return response(200, notion.handle(opt.method || 'get', url.slice('https://api.notion.com/v1'.length), body));
          } catch (e) {
            if (e.code) return response(e.code, { message: e.message });
            throw e;
          }
        }
        if (url.startsWith('https://api.line.me')) {
          lineCalls.push({ url, body });
          if (url.includes('/v2/bot/profile/')) return response(200, { displayName: '小明' });
          return response(200, {});
        }
        throw new Error('unexpected fetch ' + url);
      },
    },
    ContentService: {
      MimeType: { CSV: 'text/csv' },
      createTextOutput: (t) => {
        const o = { text: t };
        o.setMimeType = (m) => ((o.mime = m), o);
        o.downloadAsFile = (n) => ((o.file = n), o);
        return o;
      },
    },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/FAKE/exec' }) },
    Charts: makeFakeCharts(),
    DriveApp: makeFakeDrive(),
  };
  const ctx = vm.createContext(g);
  fs.readdirSync(SRC).filter((f) => f.endsWith('.js')).sort().forEach((f) => {
    vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), ctx, { filename: f });
  });
  return { run: (expr) => vm.runInContext(expr, ctx), ctx, props, cache, lineCalls, clock, charts: g.Charts, drive: g.DriveApp };
}

function makeFakeCharts() {
  const rendered = [];
  const builder = (kind) => {
    const spec = { kind, options: {} };
    const b = {
      setDataTable(t) { spec.table = t; return b; },
      setTitle(t) { spec.title = t; return b; },
      setDimensions() { return b; },
      setColors(c) { spec.colors = c; return b; },
      setBackgroundColor() { return b; },
      setLegendPosition() { return b; },
      setTitleTextStyle() { return b; },
      setLegendTextStyle() { return b; },
      setOption(k, v) { spec.options[k] = v; return b; },
      setStacked() { spec.stacked = true; return b; },
      setPointStyle() { return b; },
      build() {
        rendered.push(spec);
        return { getAs: () => { const blob = { setName(n) { blob.name = n; return blob; } }; return blob; } };
      },
    };
    return b;
  };
  return {
    rendered,
    ColumnType: { STRING: 'string', NUMBER: 'number' },
    Position: { BOTTOM: 'bottom', NONE: 'none' },
    PointStyle: { MEDIUM: 'medium' },
    newTextStyle() {
      const t = { setFontSize: () => t, setColor: () => t, build: () => ({}) };
      return t;
    },
    newDataTable() {
      const table = { cols: [], rows: [] };
      const t = {
        addColumn(type, name) { table.cols.push(name); return t; },
        addRow(r) {
          if (r.length !== table.cols.length) throw new Error('row length mismatch');
          if (r.slice(1).some((x) => typeof x !== 'number')) throw new Error('non-number cell: ' + JSON.stringify(r));
          table.rows.push(r);
          return t;
        },
        build() { return table; },
      };
      return t;
    },
    newLineChart: () => builder('line'),
    newColumnChart: () => builder('column'),
  };
}

function makeFakeDrive() {
  let n = 0;
  const files = [];
  const folder = {
    isTrashed: () => false,
    getUrl: () => 'https://drive.example/folder',
    getId: () => 'folder1',
    getFiles: () => {
      const list = files.filter((f) => !f.trashed);
      let i = 0;
      return { hasNext: () => i < list.length, next: () => list[i++] };
    },
    createFile: (blob) => {
      n += 1;
      const f = {
        name: blob && blob.name,
        trashed: false,
        created: Date.now(),
        getId: () => 'file' + n,
        getName: () => f.name,
        getDateCreated: () => new Date(f.created),
        setTrashed: (v) => (f.trashed = v),
        setSharing() {},
      };
      files.push(f);
      return f;
    },
  };
  return {
    files,
    Access: { ANYONE_WITH_LINK: 'a' },
    Permission: { VIEW: 'v' },
    getFolderById: () => folder,
    createFolder: () => folder,
  };
}

/** 依截圖建立三個假資料庫，回傳 ID */
export function setupScreenshotDbs(notion) {
  const daily = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const meal = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const food = 'cccccccccccccccccccccccccccccccc';
  notion.addDb(daily, {
    Title: 'title', 日期: 'date', 體重: 'number', 飲水量: 'number', 睡眠時間: 'number', 運動時間: 'number',
    當日飲食: 'relation', 總熱量: 'rollup', '總蛋白質 (g)': 'rollup', 備註: 'rich_text', 體脂: 'number',
  });
  notion.addDb(meal, {
    '吃了啥?': 'title', 日期: 'date', 餐別: 'select', '熱量 (kcal)': 'number', '蛋白質 (g)': 'number',
    '脂肪 (g)': 'number', '碳水 (g)': 'number', '鈉 (mg)': 'number', '膳食纖維 (g)': 'number',
    '鎂 (mg)': 'number', '鐵 (mg)': 'number', '糖 (g)': 'number', 估算方式: 'select', 每日記錄: 'relation',
    食物照片: 'url', 備註: 'rich_text',
  });
  notion.addDb(food, {
    食物名稱: 'title', 分類: 'select', '熱量 (kcal)': 'number', '蛋白質 (g)': 'number', '脂肪 (g)': 'number',
    '碳水 (g)': 'number', '鈉 (mg)': 'number', '膳食纖維 (g)': 'number', '鎂 (mg)': 'number', '鐵 (mg)': 'number',
    '糖 (g)': 'number', 品牌: 'rich_text', '重量(g)': 'number', '添加糖 (g)': 'number', '飽和脂肪 (g)': 'number',
    資料來源: 'url',
  });
  return { daily, meal, food };
}
