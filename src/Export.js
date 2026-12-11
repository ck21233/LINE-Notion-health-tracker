/**
 * 匯出（規格二 3-1）：使用者傳「匯出」，選要哪些資料，拿到 10 分鐘內有效的下載連結。
 *
 * - 由 doGet 直接回傳 CSV，不在 Google Drive 產生檔案，也就不會有公開的檔案
 * - 連結帶 32 字元的隨機代碼（存在快取），10 分鐘內可以重複下載（LINE 可能先抓網址產生預覽）
 * - 代碼記得這次選了哪些項目，用 file= 指定其他項目拿不到
 * - 連結不帶 WEBHOOK_KEY
 * - CSV 加 UTF-8 BOM，Excel 打開中文才不會亂碼；欄位標題用中文，不直接用 Notion 欄位名稱
 *
 * 指令碼屬性 WEB_APP_URL（選填）：網頁應用程式網址（/exec 結尾）。沒填就用 ScriptApp 取得的網址。
 */

const EXPORT_ITEMS_ = {
  meals: { label: '飲食明細', emoji: '🍽' },
  daily: { label: '每日紀錄', emoji: '📅' },
  foods: { label: '食物庫', emoji: '📚' },
};
const EXPORT_MINUTES_ = 10;
const EXPORT_TOKEN_CHARS_ = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function webAppUrl_() {
  let url = String(getProps_().getProperty('WEB_APP_URL') || '').trim();
  if (!url) {
    try {
      url = ScriptApp.getService().getUrl() || '';
    } catch (e) {
      url = '';
    }
  }
  return url.split('?')[0];
}

/** 食物庫是不是和別人共用 */
function foodIsShared_(ctx) {
  if (ctx.user.sharedFood) return true;
  return listUsers_().some((u) => u.id !== ctx.userId && normalizeNotionId_(u.food) === ctx.foodDb);
}

function exportCommand_(ctx, cmd) {
  if (!cmd.item) {
    return {
      text: '📦 要匯出哪些資料？\n每一項是一個 CSV 檔，可以用 Excel 或 Google 試算表打開。',
      quick: [
        qr_('🍽 飲食明細', '匯出 飲食'),
        qr_('📅 每日紀錄', '匯出 每日'),
        qr_('📚 食物庫', '匯出 食物庫'),
        qr_('📦 全部', '匯出 全部'),
      ],
    };
  }
  const base = webAppUrl_();
  if (!base) return { text: '⚠️ 找不到 Bot 的網址，請管理員在指令碼屬性填 WEB_APP_URL（網頁應用程式網址，/exec 結尾）。' };

  const files = cmd.item === 'all' ? Object.keys(EXPORT_ITEMS_) : [cmd.item];
  const token = randomString_(EXPORT_TOKEN_CHARS_, 32);
  const value = { userId: ctx.userId, files: files, expiresAt: Date.now() + EXPORT_MINUTES_ * 60000 };
  CacheService.getScriptCache().put('export:' + token, JSON.stringify(value), EXPORT_MINUTES_ * 60);

  const lines = [
    files.length > 1 ? '📦 資料已準備好' : '📦 ' + EXPORT_ITEMS_[files[0]].label + '已準備好',
    '（' + EXPORT_MINUTES_ + ' 分鐘內有效，連結請不要轉傳）',
  ];
  files.forEach((f) => {
    lines.push('', EXPORT_ITEMS_[f].emoji + ' ' + EXPORT_ITEMS_[f].label + '：', base + '?export=' + token + '&file=' + f);
  });
  if (files.indexOf('foods') >= 0 && foodIsShared_(ctx)) {
    lines.push('', '⚠️ 你的食物庫是共用的，裡面也有其他人新增的食物。');
  }
  lines.push('', '點開後如果只看到文字、沒有下載，請按右上角選「用預設瀏覽器開啟」。');
  return { text: lines.join('\n'), quick: [qr_('📋 今天', '今天'), qr_('❓ 說明', '說明')] };
}

/** doGet：用代碼下載 CSV */
function exportDownload_(token, file) {
  const fail = (msg) => ContentService.createTextOutput(msg);
  try {
    if (!/^[A-Za-z0-9]{32}$/.test(String(token))) return fail('連結不正確。請在 LINE 重新傳「匯出」。');
    const raw = CacheService.getScriptCache().get('export:' + token);
    const t = raw ? JSON.parse(raw) : null;
    if (!t || !(t.expiresAt > Date.now()) || t.files.indexOf(file) < 0) {
      return fail('連結已失效（' + EXPORT_MINUTES_ + ' 分鐘內有效）。請在 LINE 重新傳「匯出」。');
    }
    const ctx = getUserCtx_(t.userId);
    if (!ctx) return fail('找不到這位使用者的資料。');
    const csv = '\uFEFF' + exportCsv_(ctx, file);
    const name = 'health-' + file + '-' + Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyyMMdd') + '.csv';
    return ContentService.createTextOutput(csv).setMimeType(ContentService.MimeType.CSV).downloadAsFile(name);
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    return fail('匯出失敗：' + (err && err.message ? err.message : err));
  }
}

function nutrientHeaders_() {
  return CONFIG.NUTRIENTS.map((n) => n.label + ' (' + n.unit + ')');
}

function nutrientCells_(nutrients) {
  return CONFIG.NUTRIENTS.map((n) => (nutrients && nutrients[n.key] != null ? nutrients[n.key] : ''));
}

function exportCsv_(ctx, file) {
  const store = getStore_(ctx);
  let rows;
  if (file === 'meals') {
    rows = [['日期', '餐別', '食物', '份量'].concat(nutrientHeaders_())];
    store.allMeals().forEach((m) => {
      rows.push([m.date || '', m.meal || '', m.baseName || m.name || '', m.multiplier].concat(nutrientCells_(m.nutrients)));
    });
  } else if (file === 'daily') {
    rows = [['日期'].concat(CONFIG.METRICS.map((m) => m.label + ' (' + m.unit + ')'), ['備註'])];
    store.allDays().forEach((d) => {
      rows.push([d.date || ''].concat(CONFIG.METRICS.map((m) => (d[m.key] != null ? d[m.key] : '')), [d.note || '']));
    });
  } else {
    rows = [['名稱'].concat(nutrientHeaders_())];
    store.allFoods().forEach((f) => rows.push([f.name].concat(nutrientCells_(f.nutrients))));
  }
  return rows.map((r) => r.map(csvCell_).join(',')).join('\r\n') + '\r\n';
}

/** CSV 欄位：加引號跳脫；開頭是 = + - @ 的文字前面加 '，避免被試算表當成公式執行 */
function csvCell_(v) {
  if (v == null) return '';
  if (typeof v === 'number') return String(v);
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
