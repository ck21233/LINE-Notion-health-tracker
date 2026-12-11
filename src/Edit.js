/**
 * 修改與刪除：某一天的紀錄列表（卡片／文字兩種模式），以及刪除、改份量、改餐別、改日期、清除身體數據。
 *
 * 按鈕都用 postback，資料直接帶 Notion 頁面 ID，不怕列表編號變動；
 * 文字指令（刪除 2、改 2 x1.5…）的編號指的是最近一次顯示的列表（小結或修改列表），EDIT_LIST_MINUTES 分鐘內有效。
 */

/** 按鈕（postback）可以執行的指令 */
const POSTBACK_TYPES_ = ['editList', 'mealMenu', 'mealDelete', 'mealSet', 'dayMenu', 'clearMetric', 'admin'];

/** 處理按鈕（postback），回傳要回覆的 LINE 訊息陣列 */
function handlePostback_(ctx, data) {
  let cmd = null;
  try {
    cmd = JSON.parse(data);
  } catch (e) {
    cmd = null;
  }
  if (cmd && cmd.type === 'join') return [textMsg_('✅ 你已經開通了，直接開始記錄吧！', defaultQuick_())];
  if (cmd && cmd.type === 'selfHost') return [textMsg_(selfHostText_(), defaultQuick_())];
  if (!cmd || POSTBACK_TYPES_.indexOf(cmd.type) < 0) {
    return [textMsg_('這個按鈕已經失效了，請重新操作', defaultQuick_())];
  }
  return runCommands_(ctx, [cmd]);
}

// ---------- 排序與顯示 ----------

/** 依餐別順序（早餐、午餐…、其他、未分類）排好，同餐別維持原本順序 */
function orderedMeals_(meals) {
  return [].concat.apply([], mealGroups_(meals).map((g) => g.list));
}

/** 依餐別分組：[{ meal, list }] */
function mealGroups_(meals) {
  const order = CONFIG.MEALS.slice();
  meals.forEach((m) => {
    if (m.meal && order.indexOf(m.meal) < 0) order.push(m.meal);
  });
  return order.concat([null])
    .map((meal) => ({ meal: meal, list: meals.filter((m) => (m.meal || null) === meal) }))
    .filter((g) => g.list.length);
}

/** ①②③…⑳，超過 20 用 (21) */
function circled_(n) {
  return n >= 1 && n <= 20 ? String.fromCharCode(0x2460 + n - 1) : '(' + n + ')';
}

function mealLabel_(m) {
  return (CONFIG.MEAL_EMOJI[m.meal] || '🍽') + ' ' + (m.meal || '未分類') + ' ' + m.name;
}

function kcalText_(m) {
  return m.nutrients.kcal != null ? round1_(m.nutrients.kcal) + ' kcal' : '—';
}

/** 身體數據一行，例如「⚖️ 體重 65.2 kg｜💧 飲水 1250 ml」；沒有就回傳空字串 */
function metricsLine_(day) {
  const parts = [];
  CONFIG.METRICS.forEach((m) => {
    if (day[m.key] != null) parts.push(m.emoji + ' ' + m.label + ' ' + day[m.key] + ' ' + m.unit);
  });
  if (day.note) parts.push('🗒 ' + day.note);
  return parts.join('｜');
}

// ---------- 修改列表 ----------

/** 「修改」：顯示某一天的列表。mode 沒給就用個人預設（列表 文字／列表 卡片） */
function editList_(ctx, date, mode) {
  const store = getStore_(ctx);
  const meals = orderedMeals_(store.mealsInRange(date, date));
  const day = store.getDay(date) || {};
  setEditList_(ctx.userId, { date: date, ids: meals.map((m) => m.id) });

  const listMode = mode || getPrefs_(ctx.userId).listMode || CONFIG.EDIT_LIST_MODE;
  const title = '✏️ ' + prettyDate_(date) + ' 的紀錄';
  const metrics = metricsLine_(day);
  if (!meals.length && !metrics) {
    return { text: '📭 ' + prettyDate_(date) + ' 還沒有任何紀錄', quick: [qr_('📋 今天', '今天'), qr_('❓ 說明', '說明')] };
  }
  const quickBack = [qr_('↩️ 撤銷', '撤銷'), qr_('📋 今天', '今天')];
  if (listMode === 'text') return editListText_(date, title, meals, metrics);
  return {
    messages: [flexMsg_(shortDate_(date) + ' 的紀錄，共 ' + meals.length + ' 筆飲食', editListFlex_(date, title, meals, metrics))],
    quick: quickBack,
  };
}

/** 文字模式：編號列表＋Quick Reply（前 11 筆、身體數據、切換卡片，最多 13 個） */
function editListText_(date, title, meals, metrics) {
  const lines = [title];
  meals.forEach((m, i) => lines.push((i + 1) + '. ' + mealLabel_(m) + ' ' + kcalText_(m)));
  if (!meals.length) lines.push('🍽 還沒有飲食紀錄');
  if (metrics) lines.push(metrics);
  lines.push('');
  lines.push(meals.length ? '點下方按鈕，或打「刪除 1」「改 1 x1.5」「改 1 晚餐」' : '點下方按鈕修改身體數據');
  if (meals.length > 11) lines.push('（按鈕只列前 11 筆，其他請用文字指令或卡片模式）');

  const quick = meals.slice(0, 11).map((m, i) =>
    qrPost_('✏️ ' + (i + 1) + ' ' + m.baseName, { type: 'mealMenu', id: m.id }, '修改 ' + m.name));
  quick.push(qrPost_('⚖️ 身體數據', { type: 'dayMenu', date: date }, '修改 ' + shortDate_(date) + ' 身體數據'));
  quick.push(qrPost_('🗂 卡片模式', { type: 'editList', date: date, mode: 'card' }, '卡片模式'));
  return { text: lines.join('\n'), quick: quick };
}

/** 卡片模式：Flex Message，每一筆整行可以點；超過 15 筆分成多張卡片 */
function editListFlex_(date, title, meals, metrics) {
  const row = (m, n) => ({
    type: 'box',
    layout: 'horizontal',
    spacing: 'sm',
    paddingTop: 'sm',
    paddingBottom: 'sm',
    action: { type: 'postback', label: '編輯', data: postbackData_({ type: 'mealMenu', id: m.id }), displayText: '修改 ' + m.name },
    contents: [
      { type: 'text', text: circled_(n) + ' ' + mealLabel_(m), size: 'sm', wrap: true, flex: 6 },
      { type: 'text', text: kcalText_(m), size: 'xs', color: '#666666', align: 'end', gravity: 'center', flex: 3 },
      { type: 'text', text: '編輯', size: 'sm', color: CONFIG.CHART_COLORS.primary, weight: 'bold', align: 'end', gravity: 'center', flex: 2 },
    ],
  });
  const metricsRow = {
    type: 'box',
    layout: 'horizontal',
    spacing: 'sm',
    paddingTop: 'sm',
    action: { type: 'postback', label: '編輯', data: postbackData_({ type: 'dayMenu', date: date }), displayText: '修改 ' + shortDate_(date) + ' 身體數據' },
    contents: [
      { type: 'text', text: metrics || '⚖️ 還沒有身體數據', size: 'sm', wrap: true, flex: 9, color: metrics ? '#191919' : '#999999' },
      { type: 'text', text: '編輯', size: 'sm', color: CONFIG.CHART_COLORS.primary, weight: 'bold', align: 'end', gravity: 'center', flex: 2 },
    ],
  };
  const footer = {
    type: 'box',
    layout: 'vertical',
    contents: [{
      type: 'button',
      style: 'link',
      height: 'sm',
      action: { type: 'postback', label: '📝 文字模式', data: postbackData_({ type: 'editList', date: date, mode: 'text' }), displayText: '文字模式' },
    }],
  };

  const PER = 15;
  const chunks = [];
  for (let i = 0; i < Math.max(meals.length, 1); i += PER) chunks.push(meals.slice(i, i + PER));
  const bubbles = chunks.slice(0, 12).map((chunk, ci) => {
    const contents = [{ type: 'text', text: title + (chunks.length > 1 ? '（' + (ci + 1) + '/' + chunks.length + '）' : ''), weight: 'bold', size: 'md', wrap: true }, { type: 'separator', margin: 'md' }];
    if (!chunk.length) contents.push({ type: 'text', text: '🍽 還沒有飲食紀錄', size: 'sm', color: '#999999', margin: 'md' });
    chunk.forEach((m, i) => contents.push(row(m, ci * PER + i + 1)));
    if (ci === chunks.length - 1) {
      contents.push({ type: 'separator', margin: 'md' });
      contents.push(metricsRow);
    }
    return { type: 'bubble', body: { type: 'box', layout: 'vertical', spacing: 'xs', contents: contents }, footer: footer };
  });
  return bubbles.length === 1 ? bubbles[0] : { type: 'carousel', contents: bubbles };
}

/** 「列表 文字」「列表 卡片」：改個人預設 */
function setListMode_(ctx, mode) {
  setPrefs_(ctx.userId, { listMode: mode });
  return { text: '👌 之後「修改」列表預設用' + (mode === 'text' ? '文字' : '卡片') + '模式', quick: [qr_('✏️ 修改紀錄', '修改')] };
}

// ---------- 找到要改的那一筆 ----------

/**
 * cmd.id（按鈕）或 cmd.n（最近一次列表的第幾筆）→ { meal } 或 { reply: 要直接回覆的結果 }
 */
function findMealForEdit_(ctx, cmd) {
  let id = cmd.id;
  if (!id) {
    const list = getEditList_(ctx.userId);
    if (!list) {
      const r = editList_(ctx, logicalDate_(0));
      r.text = '⏰ 列表已超過 ' + CONFIG.EDIT_LIST_MINUTES + ' 分鐘，編號可能變了。請看這份今天的列表再操作' + (r.text ? '\n\n' + r.text : '');
      return { reply: r };
    }
    if (!(cmd.n >= 1 && cmd.n <= list.ids.length)) {
      return { reply: { text: '🤔 列表只有 ' + list.ids.length + ' 筆，沒有第 ' + cmd.n + ' 筆', quick: [qr_('✏️ 修改紀錄', '修改')] } };
    }
    id = list.ids[cmd.n - 1];
  }
  const m = getStore_(ctx).getMeal(id);
  if (!m) return { reply: { text: '🤔 找不到這筆紀錄，可能已經在 Notion 裡刪掉了' } };
  if (m.archived) return { reply: { text: '「' + m.name + '」已經刪除了', quick: [qr_('↩️ 撤銷', '撤銷'), qr_('✏️ 修改紀錄', '修改')] } };
  return { meal: m };
}

/** 這筆在最近一次列表裡是第幾筆（找不到回傳 0） */
function listNumber_(ctx, id) {
  const list = getEditList_(ctx.userId);
  return list ? list.ids.indexOf(id) + 1 : 0;
}

function afterEditQuick_(date) {
  return [
    qr_('↩️ 撤銷', '撤銷'),
    qrPost_('✏️ 繼續修改', { type: 'editList', date: date }, '修改 ' + shortDate_(date)),
    qr_('📋 今天', '今天'),
  ];
}

// ---------- 單筆飲食 ----------

const MULTIPLIER_CHOICES_ = [0.5, 1, 1.5, 2];

/** 「改 2」或按「編輯」：顯示這筆可以怎麼改 */
function mealMenu_(ctx, cmd) {
  const f = findMealForEdit_(ctx, cmd);
  if (f.reply) return f.reply;
  const m = f.meal;
  const today = logicalDate_(0);
  const n = listNumber_(ctx, m.id);
  const lines = [
    '✏️ ' + m.name,
    prettyDate_(m.date) + ' ' + (m.meal || '未分類') + '｜' + (nutrientLine_(m.nutrients) || '沒有營養數值'),
    '',
    '要怎麼改？',
  ];
  if (n) lines.push('（也可以打：刪除 ' + n + '、改 ' + n + ' x1.5、改 ' + n + ' 晚餐、改 ' + n + ' 昨天）');

  const quick = [qrPost_('🗑 刪除', { type: 'mealDelete', id: m.id }, '刪除 ' + m.name)];
  MULTIPLIER_CHOICES_.filter((x) => x !== m.multiplier).forEach((x) => {
    quick.push(qrPost_('×' + x, { type: 'mealSet', id: m.id, mult: x }, m.baseName + ' 改成 ×' + x));
  });
  CONFIG.MEALS.filter((x) => x !== m.meal).forEach((x) => {
    quick.push(qrPost_((CONFIG.MEAL_EMOJI[x] || '') + '改' + x, { type: 'mealSet', id: m.id, meal: x }, m.baseName + ' 改到' + x));
  });
  const prev = addDays_(m.date, -1);
  if (daysBetween_(prev, today) <= CONFIG.BACKFILL_MAX_DAYS) {
    quick.push(qrPost_('📅 改到前一天', { type: 'mealSet', id: m.id, toDate: prev }, m.baseName + ' 改到 ' + shortDate_(prev)));
  }
  if (m.date < today) {
    const next = addDays_(m.date, 1);
    quick.push(qrPost_('📅 改到後一天', { type: 'mealSet', id: m.id, toDate: next }, m.baseName + ' 改到 ' + shortDate_(next)));
  }
  return { text: lines.join('\n'), quick: quick };
}

/** 「刪除 2」或按「刪除」：移到 Notion 垃圾桶，可以撤銷 */
function mealDelete_(ctx, cmd) {
  const f = findMealForEdit_(ctx, cmd);
  if (f.reply) return f.reply;
  const m = f.meal;
  const today = logicalDate_(0);
  getStore_(ctx).archiveMeal(m.id);
  const label = datePrefix_(m.date, today) + (m.meal || '') + ' ' + m.name;
  pushUndo_(ctx.userId, { type: 'mealDelete', id: m.id, label: '刪除 ' + label });
  return { text: '🗑 已刪除：' + label + '\n傳「撤銷」可以復原', quick: afterEditQuick_(m.date) };
}

/**
 * 「改 2 x1.5」「改 2 晚餐」「改 2 昨天」或按鈕。
 * cmd 有 mult（份量）、meal（餐別）、toDate（按鈕帶的日期）或 toDateRef（文字指令的日期）其中一個。
 */
function mealSet_(ctx, cmd) {
  const f = findMealForEdit_(ctx, cmd);
  if (f.reply) return f.reply;
  const m = f.meal;
  const today = logicalDate_(0);
  const patch = {};
  const prev = {};
  let desc;
  let logged = null;

  if (cmd.mult != null) {
    const mult = Number(cmd.mult);
    if (!(mult > 0)) return { text: '🤔 份量要大於 0' };
    if (mult === m.multiplier) return { text: '「' + m.name + '」本來就是 ×' + mult + '，沒有變更', quick: afterEditQuick_(m.date) };
    // 數值檢查：用「一份」的營養值和新份量來算
    const checked = checkMealResult_(cmd, m.date, m.baseName, scaleNutrients_(m.nutrients, 1 / m.multiplier), mult);
    if (checked) return checked;
    patch.multiplier = mult;
    patch.nutrients = scaleNutrients_(m.nutrients, mult / m.multiplier);
    patch.name = m.baseName + multSuffix_(mult);
    prev.multiplier = m.multiplier;
    prev.nutrients = m.nutrients;
    prev.name = m.name;
    desc = m.name + ' → ' + patch.name + '\n' + nutrientLine_(patch.nutrients);
    logged = { id: m.id, nutrients: patch.nutrients, date: m.date };
  } else if (cmd.meal) {
    if (cmd.meal === m.meal) return { text: '「' + m.name + '」本來就是' + m.meal + '，沒有變更', quick: afterEditQuick_(m.date) };
    patch.meal = cmd.meal;
    prev.meal = m.meal;
    desc = m.name + '：' + (m.meal || '未分類') + ' → ' + cmd.meal;
  } else if (cmd.toDate || cmd.toDateRef) {
    const d = cmd.toDateRef ? resolveDateRef_(cmd.toDateRef, today, true) : resolveDateRef_(dateRefOf_(cmd.toDate), today, true);
    if (d.error) return { text: '🤔 ' + d.error };
    if (d.date === m.date) return { text: '「' + m.name + '」本來就在 ' + prettyDate_(m.date) + '，沒有變更', quick: afterEditQuick_(m.date) };
    patch.date = d.date;
    prev.date = m.date;
    desc = m.name + '：' + prettyDate_(m.date) + ' → ' + prettyDate_(d.date);
  } else {
    return mealMenu_(ctx, cmd);
  }

  getStore_(ctx).updateMeal(m.id, patch);
  pushUndo_(ctx.userId, { type: 'mealEdit', id: m.id, prev: prev, label: '修改 ' + m.name });
  const r = { text: '✏️ 已修改：' + desc, quick: afterEditQuick_(patch.date || m.date) };
  if (logged) r.logged = logged;
  return r;
}

/** yyyy-MM-dd → 解析器格式的日期 */
function dateRefOf_(date) {
  const p = date.split('-').map(Number);
  return { year: p[0], month: p[1], day: p[2] };
}

// ---------- 身體數據 ----------

/** 按「身體數據」的編輯：列出數值，提供清除按鈕；要改數值直接打「體重 =65」 */
function dayMenu_(ctx, date) {
  const day = getStore_(ctx).getDay(date) || {};
  const today = logicalDate_(0);
  const prefix = datePrefix_(date, today);
  const lines = ['⚖️ ' + prettyDate_(date) + ' 的身體數據'];
  const quick = [];
  CONFIG.METRICS.forEach((m) => {
    if (day[m.key] == null) return;
    lines.push(m.emoji + ' ' + m.label + ' ' + day[m.key] + ' ' + m.unit);
    quick.push(qrPost_('🧹 清除' + m.label, { type: 'clearMetric', key: m.key, date: date }, prefix + '清除 ' + m.label));
  });
  if (day.note) {
    lines.push('🗒 ' + day.note);
    quick.push(qrPost_('🧹 清除備註', { type: 'clearMetric', key: 'note', date: date }, prefix + '清除 備註'));
  }
  if (lines.length === 1) lines.push('（還沒有身體數據）');
  lines.push('');
  lines.push('要改數值請直接打，例如：');
  lines.push(prefix + '體重 =65');
  lines.push(prefix + '水 =2000');
  if (quick.length) lines.push('或按下面的按鈕清除');
  quick.push(qrPost_('✏️ 回到列表', { type: 'editList', date: date }, '修改 ' + shortDate_(date)));
  return { text: lines.join('\n'), quick: quick };
}

/** 「清除 體重」「昨天 清除 睡眠」：把那一天的某一項清空（不是設成 0），可以撤銷 */
function clearMetric_(ctx, key, date) {
  const store = getStore_(ctx);
  const metric = CONFIG.METRICS.find((m) => m.key === key);
  const label = metric ? metric.label : '備註';
  if (!store.canWriteDay(key)) return { text: '⚠️ 「每日健康紀錄」沒有「' + [].concat(CONFIG.DAILY[key])[0] + '」欄位' };
  const day = store.getDay(date) || {};
  const today = logicalDate_(0);
  const when = date === today ? '今天' : prettyDate_(date);
  if (day[key] == null || day[key] === '') return { text: when + '本來就沒有記錄' + label };
  const patch = {};
  const prev = {};
  patch[key] = null;
  prev[key] = day[key];
  store.updateDay(date, patch);
  pushUndo_(ctx.userId, { type: 'day', date: date, prev: prev, label: datePrefix_(date, today) + '清除 ' + label });
  return { text: '🧹 已清除' + when + '的' + label + '（原本是 ' + day[key] + (metric ? ' ' + metric.unit : '') + '）', quick: afterEditQuick_(date) };
}
