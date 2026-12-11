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

/**
 * 解析整則訊息（可多行，一行一筆）。
 * 沒寫餐別的行，會沿用上一行的餐別，例如：
 *   早餐 茶葉蛋
 *   高纖豆漿300ml      ← 也算早餐
 */
function parseMessage(text) {
  const lines = String(text == null ? '' : text).split(/\r?\n/);
  const out = [];
  let lastMeal = null;
  for (const line of lines) {
    const cmd = parseLine(line);
    if (!cmd) continue;
    if (cmd.type === 'meal') lastMeal = cmd.meal;
    if (cmd.type === 'askMeal' && lastMeal) {
      out.push({ type: 'meal', meal: lastMeal, food: cmd.food });
      continue;
    }
    out.push(cmd);
  }
  return out;
}

function parseLine(line) {
  const t = normalizeText_(line);
  if (!t) return null;

  if (/^(說明|help|指令|使用說明|教學|\?)$/i.test(t)) return { type: 'help' };
  if (/^(今天|今日|小結|今日小結|總結)$/.test(t)) return { type: 'summary', offset: 0 };
  if (/^(昨天|昨日)$/.test(t)) return { type: 'summary', offset: -1 };
  if (/^(確定|確認|確定記錄|ok|yes)$/i.test(t)) return { type: 'confirm' };
  if (/^(取消確認|不要|算了|no)$/i.test(t)) return { type: 'cancelConfirm' };
  if (/^(撤銷|撤回|復原|取消|undo|刪除上一筆)$/i.test(t)) return { type: 'undo', word: t };
  if (/^(我的id|id|whoami)$/i.test(t)) return { type: 'whoami' };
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
 * 回傳 { name, multiplier, nutrients|null }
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

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    let m;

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
  return { name: nameTokens.join(' '), multiplier, nutrients: hasNutrients ? nutrients : null };
}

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
