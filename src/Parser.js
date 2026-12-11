/**
 * 訊息解析：把 LINE 文字轉成指令物件。
 * 這個檔案只用到 CONFIG，不呼叫任何 Google / LINE / Notion API，所以可以在 Node 裡跑單元測試。
 */

const NUM_ = '\\d+(?:\\.\\d+)?';

function escapeRegExp_(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function aliasPattern_(aliases) {
  return aliases.slice().sort((a, b) => b.length - a.length).map(escapeRegExp_).join('|');
}

/** 全形英數轉半形、合併空白 */
function normalizeText_(s) {
  return String(s == null ? '' : s)
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/　/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function round1_(x) {
  return Math.round(Number(x) * 10) / 10;
}

/** 依別名找出對應項目，例如「蛋白」→ protein */
function findByAlias_(list, word) {
  const w = String(word).toLowerCase();
  for (const item of list) {
    if (item.aliases.some((a) => a.toLowerCase() === w)) return item;
  }
  return null;
}

function mealPattern_() {
  return aliasPattern_(CONFIG.MEALS.concat(Object.keys(CONFIG.MEAL_ALIASES)));
}

function canonicalMeal_(word) {
  if (CONFIG.MEALS.indexOf(word) >= 0) return word;
  return CONFIG.MEAL_ALIASES[word] || null;
}

/** 可以加日期前綴的指令（記錄類） */
const DATED_TYPES_ = ['meal', 'askMeal', 'metrics', 'note', 'clearMetric'];

/**
 * 解析整則訊息（可多行，一行一筆）。
 * 沒寫餐別的行，會沿用上一行的餐別；沒寫日期的記錄，會沿用上一行的日期，例如：
 *   昨天 早餐 茶葉蛋
 *   高纖豆漿300ml      ← 也算昨天的早餐
 * 單獨一行日期（例如「昨天」「12/9」）後面還有其他行時，當作後面幾行的日期；
 * 只有它自己的話，是看那天的小結。
 */
function parseMessage(text) {
  const lines = String(text == null ? '' : text).split(/\r?\n/);
  const out = [];
  let lastMeal = null;
  let lastDate = null;
  lines.forEach((line, i) => {
    let cmd = parseLine(line);
    if (!cmd) return;
    if (cmd.dateOnly && lines.slice(i + 1).some((l) => normalizeText_(l))) {
      lastDate = { ref: cmd.dateRef, text: cmd.dateText };
      return;
    }
    if (cmd.dateRef && !cmd.dateOnly) lastDate = { ref: cmd.dateRef, text: cmd.dateText };
    else if (lastDate && DATED_TYPES_.indexOf(cmd.type) >= 0) {
      cmd.dateRef = lastDate.ref;
      cmd.dateText = lastDate.text;
    }
    if (cmd.type === 'meal') lastMeal = cmd.meal;
    if (cmd.type === 'askMeal' && lastMeal) {
      cmd = { type: 'meal', meal: lastMeal, food: cmd.food, dateRef: cmd.dateRef, dateText: cmd.dateText };
      if (!cmd.dateRef) delete cmd.dateRef;
      if (!cmd.dateText) delete cmd.dateText;
    }
    out.push(cmd);
  });
  return out;
}

const DATE_WORDS_ = { 今天: 0, 今日: 0, 昨天: -1, 昨日: -1, 前天: -2, 大前天: -3 };

/**
 * 行首的日期前綴。回傳 { ref, text, rest } 或 null
 *   ref：{ offset: -1 }（相對今天）或 { year: 2026|null, month: 12, day: 9 }
 *   text：原本寫的日期字樣；rest：日期後面的內容
 * 「昨天／前天／大前天」後面可以不空格（昨天晚餐 滷肉飯）；「今天」和數字日期後面一定要空格。
 */
function parseDatePrefix_(t) {
  let m = t.match(/^(大前天|前天|昨天|昨日)\s*(.*)$/);
  if (m) return { ref: { offset: DATE_WORDS_[m[1]] }, text: m[1], rest: m[2].trim() };
  m = t.match(/^(今天|今日)(?:\s+(.*))?$/);
  if (m) return { ref: { offset: 0 }, text: m[1], rest: (m[2] || '').trim() };
  m = t.match(/^(?:(\d{4})[\/\-.])?(\d{1,2})[\/\-.](\d{1,2})(?:\s+(.*))?$/);
  if (m) {
    const month = parseInt(m[2], 10);
    const day = parseInt(m[3], 10);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const ref = { year: m[1] ? parseInt(m[1], 10) : null, month: month, day: day };
    return { ref: ref, text: m[0].slice(0, m[0].length - (m[4] || '').length).trim(), rest: (m[4] || '').trim() };
  }
  return null;
}

function parseLine(line) {
  const t = normalizeText_(line);
  if (!t) return null;

  const dp = parseDatePrefix_(t);
  if (dp) {
    if (!dp.rest) {
      // 只有日期：看那天的小結
      const cmd = 'offset' in dp.ref ? { type: 'summary', offset: dp.ref.offset } : { type: 'summary', dateRef: dp.ref };
      return Object.assign(cmd, { dateOnly: true, dateRef: dp.ref, dateText: dp.text });
    }
    const cmd = parseCommand_(dp.rest);
    if (DATED_TYPES_.indexOf(cmd.type) < 0) {
      if (cmd.type === 'error' || cmd.type === 'unknown') return cmd;
      return { type: 'error', message: '日期只能加在飲食、身體數據、備註前面，例如：昨天 晚餐 滷肉飯' };
    }
    cmd.dateRef = dp.ref;
    cmd.dateText = dp.text;
    return cmd;
  }
  return parseCommand_(t);
}

/** 解析一行（已正規化、已去掉日期前綴）的指令 */
function parseCommand_(t) {
  if (/^(說明|help|指令|使用說明|教學|\?)$/i.test(t)) return { type: 'help' };
  if (/^(小結|今日小結|總結)$/.test(t)) return { type: 'summary', offset: 0 };
  if (/^(確定|確認|確定記錄|ok|yes)$/i.test(t)) return { type: 'confirm' };
  if (/^(取消確認|不要|算了|no)$/i.test(t)) return { type: 'cancelConfirm' };
  if (/^(撤銷|撤回|復原|取消|undo|刪除上一筆)$/i.test(t)) return { type: 'undo', word: t };
  if (/^(我的id|id|whoami)$/i.test(t)) return { type: 'whoami' };

  const admin = parseAdmin_(t);
  if (admin) return admin;

  if (/^刪除我的(資料|帳號|紀錄)$/.test(t)) return { type: 'deleteMe' };
  if (t === '確認刪除') return { type: 'confirmDelete' };
  if (t === '暫停') return { type: 'pause' };
  const ex = t.match(/^匯出\s*(.*)$/);
  if (ex) {
    const word = ex[1].trim();
    if (!word) return { type: 'export' };
    const item = EXPORT_WORDS_[word];
    if (item) return { type: 'export', item: item };
    return { type: 'error', message: '可以匯出：飲食、每日、食物庫、全部，例如：匯出 飲食' };
  }
  if (t === '恢復') return { type: 'resume' };

  let inv = t.match(/^邀請(?!列表)\s*(.*)$/);
  if (inv) {
    const rest = inv[1].trim();
    const shared = /共用食物庫/.test(rest);
    return { type: 'invite', name: rest.replace(/共用食物庫/g, '').trim().slice(0, 20), sharedFood: shared, text: t };
  }

  const edit = parseEdit_(t);
  if (edit) return edit;

  if (/^(圖表|圖|chart)$/i.test(t)) return { type: 'chartMenu' };

  const chart = parseChart_(t);
  if (chart) return chart;

  let m = t.match(/^目標(?:\s*(.+))?$/);
  if (m) {
    if (!m[1]) return { type: 'showGoals' };
    const goals = parseGoals_(m[1]);
    return goals ? { type: 'setGoals', goals } : { type: 'error', message: '目標格式看不懂，例如：目標 熱量 1800 蛋白 120 水 2500' };
  }

  m = t.match(/^(?:查|查詢|搜尋|找)\s+(.+)$/);
  if (m) return { type: 'search', keyword: m[1].trim() };

  m = t.match(/^備註\s*(.+)$/);
  if (m) return { type: 'note', text: m[1].trim() };

  m = t.match(/^(?:新增食物|加入食物|存食物)\s+(.+)$/);
  if (m) {
    const food = parseFoodBody_(m[1]);
    if (!food.name) return { type: 'error', message: '請寫食物名稱，例如：新增食物 茶葉蛋 70/6/5/1' };
    if (!food.nutrients) return { type: 'error', message: '請加上營養數值，例如：新增食物 茶葉蛋 70/6/5/1（熱量/蛋白質/脂肪/碳水）' };
    if (food.noSave) return { type: 'error', message: '「新增食物」本來就只存進食物庫，不能加「不存」。要記錄但不存，請用：晚餐 ' + food.name + ' 熱量/蛋白/脂肪/碳水 不存' };
    return { type: 'addFood', food };
  }

  const metrics = parseMetrics_(t);
  if (metrics) return { type: 'metrics', items: metrics };

  m = t.match(new RegExp('^(' + mealPattern_() + ')\\s*(.*)$'));
  if (m) {
    const meal = canonicalMeal_(m[1]);
    const rest = m[2].trim();
    if (!rest) return { type: 'error', message: '請在餐別後面寫吃了什麼，例如：' + meal + ' 鮪魚飯糰' };
    const food = parseFoodBody_(rest);
    if (!food.name) return { type: 'error', message: '請寫食物名稱，例如：' + meal + ' 大腸包小腸 550/17/30/58' };
    return { type: 'meal', meal, food };
  }

  const food = parseFoodBody_(t);
  if (food.name) return { type: 'askMeal', food, raw: t };
  return { type: 'unknown', text: t };
}

/**
 * 修改與刪除的文字指令：
 *   修改、修改 昨天、修改 12/9      顯示那天的列表
 *   改 2（修改 2）                   第 2 筆可以怎麼改
 *   改 2 x1.5／改 2 晚餐／改 2 昨天   改份量／餐別／日期
 *   刪除 2                          刪除第 2 筆
 *   清除 體重（可加日期前綴）          清空那天的某一項身體數據
 *   列表 文字／列表 卡片              修改列表的預設模式
 */
function parseEdit_(t) {
  let m = t.match(/^(?:修改|改)\s*(\d+)(?:\s+(.+))?$/);
  if (m) {
    const n = parseInt(m[1], 10);
    if (!m[2]) return { type: 'mealMenu', n: n };
    const how = m[2].trim();
    let x;
    if ((x = how.match(new RegExp('^[x×*](' + NUM_ + ')$', 'i'))) || (x = how.match(new RegExp('^(' + NUM_ + ')份$')))) {
      return { type: 'mealSet', n: n, mult: parseFloat(x[1]) };
    }
    if (how === '半份') return { type: 'mealSet', n: n, mult: 0.5 };
    const meal = canonicalMeal_(how);
    if (meal) return { type: 'mealSet', n: n, meal: meal };
    const dp = parseDatePrefix_(how);
    if (dp && !dp.rest) return { type: 'mealSet', n: n, toDateRef: dp.ref };
    return { type: 'error', message: '看不懂要怎麼改，例如：改 ' + n + ' x1.5、改 ' + n + ' 晚餐、改 ' + n + ' 昨天' };
  }
  m = t.match(/^修改(?:\s*(.+))?$/);
  if (m) {
    if (!m[1]) return { type: 'editList' };
    const dp = parseDatePrefix_(m[1].trim());
    if (dp && !dp.rest) return { type: 'editList', dateRef: dp.ref };
    return { type: 'error', message: '要修改哪一天？例如：修改、修改 昨天、修改 12/9' };
  }
  m = t.match(/^(?:刪除|刪)\s*(\d+)$/);
  if (m) return { type: 'mealDelete', n: parseInt(m[1], 10) };
  m = t.match(/^清除\s*(.+)$/);
  if (m) {
    const word = m[1].trim();
    if (word === '備註') return { type: 'clearMetric', key: 'note' };
    const metric = findByAlias_(CONFIG.METRICS, word);
    if (metric) return { type: 'clearMetric', key: metric.key };
    return { type: 'error', message: '可以清除的有：體重、體脂、飲水、睡眠、運動、備註，例如：清除 體重' };
  }
  m = t.match(/^列表\s*(文字|卡片)(?:模式)?$/);
  if (m) return { type: 'listMode', mode: m[1] === '文字' ? 'text' : 'card' };
  return null;
}

/**
 * 管理員指令（只有管理員能用，其他人會被當成看不懂）：
 *   邀請列表、取消邀請 K7QM4P、使用者列表
 *   暫停 媽媽、恢復 媽媽、移除 媽媽、設為管理員 阿明、取消管理員 阿明
 * 單獨的「暫停」「恢復」是使用者自己暫停，不在這裡。
 */
const ADMIN_ACTS_ = { 暫停: 'pause', 恢復: 'resume', 移除: 'remove', 設為管理員: 'setAdmin', 取消管理員: 'unsetAdmin' };

function parseAdmin_(t) {
  if (t === '邀請列表') return { type: 'admin', act: 'invites', text: t };
  if (/^使用者(列表|名單)?$/.test(t)) return { type: 'admin', act: 'users', text: t };
  let m = t.match(/^取消邀請\s*([A-Za-z0-9]+)$/);
  if (m) return { type: 'admin', act: 'cancelInvite', code: m[1].toUpperCase(), text: t };
  m = t.match(/^(暫停|恢復|移除|設為管理員|取消管理員)\s*(.+)$/);
  if (m) return { type: 'admin', act: ADMIN_ACTS_[m[1]], name: m[2].trim(), text: t };
  return null;
}

const EXPORT_WORDS_ = {
  飲食: 'meals', 飲食明細: 'meals', 吃的: 'meals',
  每日: 'daily', 每日紀錄: 'daily', 身體數據: 'daily',
  食物庫: 'foods', 食物: 'foods',
  全部: 'all', 所有: 'all',
};

const CHART_KINDS_ = {
  體重: 'weight', 體脂: 'weight', 熱量: 'kcal', 營養: 'macros', 營養素: 'macros', 三大營養素: 'macros',
  生活: 'life', 作息: 'life', 喝水: 'life', 睡眠: 'life', 運動: 'life',
};

function parseChart_(t) {
  const kinds = aliasPattern_(Object.keys(CHART_KINDS_));
  const days = '(?:\\s*(\\d+)\\s*天?)?';
  let m = t.match(new RegExp('^圖表?\\s*(' + kinds + ')' + days + '$'));
  if (!m) m = t.match(new RegExp('^(' + kinds + ')\\s*圖' + days + '$'));
  if (!m) return null;
  let d = m[2] ? parseInt(m[2], 10) : CONFIG.CHART_DEFAULT_DAYS;
  d = Math.max(7, Math.min(CONFIG.CHART_MAX_DAYS, d));
  return { type: 'chart', kind: CHART_KINDS_[m[1]], days: d };
}

/** 「體重 65.5」「水 500」「睡 7.5 運動 30」「體重 65 體脂 25%」 */
function parseMetrics_(t) {
  const allAliases = [];
  CONFIG.METRICS.forEach((x) => x.aliases.forEach((a) => allAliases.push(a)));
  const unit = '(kg|公斤|%|ml|cc|毫升|l|公升|h|hr|hrs|小時|min|mins|分鐘|分)?';
  const re = new RegExp('(' + aliasPattern_(allAliases) + ')\\s*([+=]?)\\s*(' + NUM_ + ')\\s*' + unit, 'gi');
  const items = [];
  let consumed = '';
  let m;
  while ((m = re.exec(t)) !== null) {
    const metric = findByAlias_(CONFIG.METRICS, m[1]);
    let value = parseFloat(m[3]);
    const u = (m[4] || '').toLowerCase();
    if (metric.key === 'water' && (u === 'l' || u === '公升')) value = value * 1000;
    if (metric.key === 'exercise' && (u === 'h' || u === 'hr' || u === 'hrs' || u === '小時')) value = value * 60;
    if (metric.key === 'sleep' && (u === 'min' || u === 'mins' || u === '分鐘' || u === '分')) value = value / 60;
    let mode = metric.mode;
    if (m[2] === '+') mode = 'add';
    if (m[2] === '=') mode = 'set';
    items.push({ key: metric.key, value: round1_(value), mode });
    consumed += m[0];
  }
  if (!items.length) return null;
  // 整行都要是數據指令才算，避免「水煮蛋 2」之類被誤判
  if (consumed.replace(/\s/g, '') !== t.replace(/\s/g, '')) return null;
  return items;
}

/** 「熱量 1800 蛋白 120 水 2500」 */
function parseGoals_(s) {
  const allAliases = [];
  CONFIG.GOAL_KEYS.forEach((x) => x.aliases.forEach((a) => allAliases.push(a)));
  const re = new RegExp('(' + aliasPattern_(allAliases) + ')\\s*[:=]?\\s*(' + NUM_ + ')\\s*(kcal|g|mg|ml|kg|小時|h|分鐘|分|min)?', 'gi');
  const goals = {};
  let consumed = '';
  let m;
  while ((m = re.exec(s)) !== null) {
    const g = findByAlias_(CONFIG.GOAL_KEYS, m[1]);
    goals[g.key] = round1_(m[2]);
    consumed += m[0];
  }
  if (!Object.keys(goals).length) return null;
  if (consumed.replace(/\s/g, '') !== s.replace(/\s/g, '')) return null;
  return goals;
}

/**
 * 解析「食物名稱 [營養數值] [份量]」
 *   鮪魚飯糰
 *   鮪魚飯糰 x2 / ×2 / *2 / 2份 / 半份
 *   大腸包小腸 550/17/30/58           （熱量/蛋白/脂肪/碳水[/鈉/纖維/糖]）
 *   大腸包小腸 熱量550 蛋白17 脂肪30 碳水58 鈉950
 *   大腸包小腸 熱量 550 蛋白 17
 *   朋友煮的咖哩 650/25/30/70 不存     （只記錄、不存進食物庫）
 * 回傳 { name, multiplier, nutrients|null, noSave? }
 */
function parseFoodBody_(s) {
  // 「489/24.1/ /5.5」斜線兩旁的空白去掉；「茶葉蛋x2」把黏在中文名稱後面的倍數拆開
  const attachedMult = new RegExp('^(.*[^\\x00-\\x7F])((?:[x×*]' + NUM_ + ')|(?:' + NUM_ + '份))$', 'i');
  const tokens = [];
  normalizeText_(s).replace(/\s*\/\s*/g, '/').split(' ').filter(Boolean).forEach((tok) => {
    const am = tok.match(attachedMult);
    if (am) tokens.push(am[1], am[2]);
    else tokens.push(tok);
  });
  const nutrientAliases = [];
  CONFIG.NUTRIENTS.forEach((n) => n.aliases.forEach((a) => nutrientAliases.push(a)));
  const aliasRe = aliasPattern_(nutrientAliases);
  const unitRe = '(?:kcal|大卡|卡|g|mg|克|毫克)?';
  const kwOne = new RegExp('(' + aliasRe + ')[:=]?(' + NUM_ + ')' + unitRe, 'gi');
  const kwChain = new RegExp('^(?:(?:' + aliasRe + ')[:=]?' + NUM_ + unitRe + ')+$', 'i');
  const numOnly = new RegExp('^(' + NUM_ + ')' + unitRe + '$', 'i');
  const slashRe = new RegExp('^(?:' + NUM_ + ')?(?:/(?:' + NUM_ + ')?)+$');

  const nameTokens = [];
  const nutrients = {};
  let hasNutrients = false;
  let multiplier = 1;
  let noSave = false;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    let m;

    if (NO_SAVE_WORDS_.indexOf(tok) >= 0) {
      noSave = true;
      continue;
    }
    if ((m = tok.match(new RegExp('^[x×*](' + NUM_ + ')$', 'i'))) || (m = tok.match(new RegExp('^(' + NUM_ + ')份$')))) {
      multiplier = parseFloat(m[1]);
      continue;
    }
    if (tok === '半份') {
      multiplier = 0.5;
      continue;
    }
    if (slashRe.test(tok)) {
      const parts = tok.split('/');
      parts.forEach((p, idx) => {
        if (p === '') return;
        const n = CONFIG.NUTRIENTS.find((x) => x.slash === idx);
        if (n) {
          nutrients[n.key] = parseFloat(p);
          hasNutrients = true;
        }
      });
      continue;
    }
    if (kwChain.test(tok)) {
      kwOne.lastIndex = 0;
      while ((m = kwOne.exec(tok)) !== null) {
        nutrients[findByAlias_(CONFIG.NUTRIENTS, m[1]).key] = parseFloat(m[2]);
        hasNutrients = true;
      }
      continue;
    }
    const alone = findByAlias_(CONFIG.NUTRIENTS, tok);
    if (alone && i + 1 < tokens.length && (m = tokens[i + 1].match(numOnly))) {
      nutrients[alone.key] = parseFloat(m[1]);
      hasNutrients = true;
      i++;
      continue;
    }
    nameTokens.push(tok);
  }

  if (!(multiplier > 0)) multiplier = 1;
  const out = { name: nameTokens.join(' '), multiplier, nutrients: hasNutrients ? nutrients : null };
  if (noSave) out.noSave = true;
  return out;
}

// 只記錄、不存進食物庫（規格三）；要是用空白隔開的獨立的詞
const NO_SAVE_WORDS_ = ['不存', '不存食物庫', '不存庫'];

/** 只填了蛋白質/脂肪/碳水沒填熱量時，用 4/9/4 估算熱量 */
function completeNutrients_(n) {
  const out = Object.assign({}, n);
  if (out.kcal == null && (out.protein != null || out.fat != null || out.carbs != null)) {
    out.kcal = round1_((out.protein || 0) * 4 + (out.fat || 0) * 9 + (out.carbs || 0) * 4);
  }
  return out;
}

function scaleNutrients_(n, k) {
  const out = {};
  Object.keys(n).forEach((key) => {
    if (n[key] != null) out[key] = round1_(n[key] * k);
  });
  return out;
}
