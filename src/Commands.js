/**
 * 指令處理：記錄飲食、身體數據、今日小結、撤銷、目標、查詢食物庫。
 */

const HELP_TEXT = [
  '📖 使用說明',
  '',
  '🍽 記錄飲食（從食物庫帶入營養）',
  '早餐 鮪魚飯糰',
  '午餐 雞胸肉 x2　（×2、2份、半份 也可以）',
  '',
  '🆕 食物庫沒有的（會自動存進食物庫）',
  '點心 大腸包小腸 550/17/30/58',
  '　↳ 熱量/蛋白質/脂肪/碳水，可再接 /鈉/纖維/糖',
  '點心 大腸包小腸 熱量550 蛋白17 脂肪30 碳水58 鈉950',
  '',
  '📝 一次記多樣：一行一個，沒寫餐別的沿用上一行',
  '早餐 茶葉蛋',
  '高纖豆漿300ml',
  '',
  '⚖️ 身體數據',
  '體重 65.5　體脂 25',
  '水 500（累加）　睡 7.5　運動 30（累加）',
  '',
  '📝 只記錄、不存進食物庫：最後加「不存」',
  '晚餐 喜酒 1200/50/60/100 不存',
  '',
  '📅 補登：前面加日期（31 天內）',
  '昨天 晚餐 滷肉飯　12/9 體重 65',
  '',
  '📋 今天／昨天／12/9：查看小結與目標進度',
  '↩️ 撤銷：刪除上一筆紀錄',
  '✏️ 修改：列出今天的紀錄，可刪除、改份量／餐別／日期',
  '　也可以打：刪除 2　改 2 x1.5　改 2 晚餐　清除 體重',
  '🎯 目標：查看目標　目標 熱量 1800 蛋白 120',
  '🔍 查 雞胸：搜尋食物庫',
  '➕ 新增食物 茶葉蛋 70/6/5/1：只存食物庫、不記錄',
  '🗒 備註 今天聚餐',
  '📈 圖表：體重圖、熱量圖、營養圖、生活圖（可加天數，例如 體重圖 90）',
  '',
  '📦 匯出：下載自己的資料（CSV）',
  '⏸ 暫停／恢復：暫時停用，資料保留',
  '🗑 刪除我的資料：刪除所有紀錄並取消開通',
].join('\n');

/** 處理一整則文字訊息，回傳要回覆的 LINE 訊息陣列 */
function handleText_(ctx, text) {
  let cmds = parseMessage(text);
  if (!cmds.length) return [textMsg_(HELP_TEXT, defaultQuick_())];

  // 有待確認動作時，單獨一句「取消」是取消確認，不是撤銷上一筆
  if (cmds.length === 1 && cmds[0].type === 'undo' && cmds[0].word === '取消' && getPending_(ctx.userId)) {
    cmds = [{ type: 'cancelConfirm' }];
  }
  return runCommands_(ctx, cmds);
}

/**
 * 依序執行指令，把結果組成 LINE 訊息：圖片 → 文字 → Flex 卡片，Quick Reply 放在最後一則。
 * 指令處理函式回傳 { text, quick, images, messages（其他 LINE 訊息）, logged, confirm }。
 */
function runCommands_(ctx, cmds) {
  // 傳了「確定／取消」以外的指令，就放棄還在等確認的動作
  if (!cmds.every((c) => c.type === 'confirm' || c.type === 'cancelConfirm' || c.type === 'confirmDelete')) clearPending_(ctx.userId);

  const today = logicalDate_(0);
  const texts = [];
  const images = [];
  const extra = [];
  const logged = [];
  let quick = null;

  // 暫停中：只執行允許的指令，其他的提醒一次
  if (ctx.status === 'paused' && cmds.some((c) => PAUSED_ALLOWED_.indexOf(c.type) < 0)) {
    cmds = cmds.filter((c) => PAUSED_ALLOWED_.indexOf(c.type) >= 0);
    texts.push(pausedText_());
    quick = [qr_('▶️ 恢復', '恢復'), qr_('❓ 說明', '說明')];
  }

  cmds.forEach((cmd) => {
    let r;
    try {
      const d = commandDate_(cmd, today);
      r = d.error ? { text: '🤔 ' + d.error } : runCommand_(ctx, cmd, d.date);
    } catch (err) {
      console.error(err && err.stack ? err.stack : err);
      r = { text: '⚠️ ' + (err && err.message ? err.message : err) };
    }
    if (r.text) texts.push(r.text);
    if (r.confirm) {
      setPending_(ctx.userId, { cmd: Object.assign({}, r.confirm.cmd, { confirmed: true }), date: r.confirm.date });
      r.quick = confirmQuick_();
    }
    if (r.images) r.images.forEach((u) => images.push(u));
    if (r.messages) r.messages.forEach((m) => extra.push(m));
    if (r.quick) quick = r.quick;
    if (r.logged) logged.push(r.logged);
  });

  if (logged.length) {
    const dates = [];
    logged.forEach((l) => {
      if (dates.indexOf(l.date) < 0) dates.push(l.date);
    });
    dates.forEach((date) => {
      try {
        texts.push(progressText_(ctx, date, logged.filter((l) => l.date === date)));
      } catch (err) {
        console.error(err);
      }
    });
    if (!quick) quick = [qr_('↩️ 撤銷', '撤銷'), qr_('📋 今天', '今天'), qr_('📈 圖表', '圖表')];
  }

  const messages = images.slice(0, 4).map(imageMsg_);
  if (texts.length || !extra.length) messages.push(textMsg_(texts.join('\n\n') || 'OK'));
  extra.forEach((m) => messages.push(m));
  const out = messages.slice(-5);
  const items = (quick || defaultQuick_()).slice(0, 13);
  if (items.length) out[out.length - 1].quickReply = { items: items };
  return out;
}

/**
 * 這個指令要作用在哪一天：有日期前綴就換算（記錄類會檢查補登上限），小結用 offset，其餘是今天。
 * 回傳 { date } 或 { error }
 */
function commandDate_(cmd, today) {
  if (cmd.dateRef) return resolveDateRef_(cmd.dateRef, today, DATED_TYPES_.indexOf(cmd.type) >= 0);
  if (cmd.date) {
    // 按鈕（postback）帶的日期
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cmd.date) || cmd.date > today) return { error: '日期不正確' };
    return { date: cmd.date };
  }
  if (cmd.type === 'summary') return { date: addDays_(today, cmd.offset || 0) };
  return { date: today };
}

/** date：這個指令要作用的日期（yyyy-MM-dd），一般是今天，補登時是指定的那一天 */
function runCommand_(ctx, cmd, date) {
  switch (cmd.type) {
    case 'help':
      return { text: HELP_TEXT + (ctx.role === 'admin' ? '\n\n' + ADMIN_HELP_TEXT_ : '') };
    case 'whoami':
      return { text: '你的 LINE User ID：\n' + ctx.userId };
    case 'pause':
      return pauseCommand_(ctx);
    case 'resume':
      return resumeCommand_(ctx);
    case 'deleteMe':
      return deleteMeCommand_(ctx, date);
    case 'confirmDelete':
      return confirmDeleteCommand_(ctx);
    case 'export':
      return exportCommand_(ctx, cmd);
    case 'admin':
      if (ctx.role !== 'admin') return runCommand_(ctx, { type: 'unknown', text: cmd.text }, date);
      return adminCommand_(ctx, cmd, date);
    case 'invite':
      // 管理員指令：其他人傳了就當作看不懂
      if (ctx.role !== 'admin') return runCommand_(ctx, { type: 'unknown', text: cmd.text }, date);
      return inviteCommand_(ctx, cmd);
    case 'summary':
      return {
        text: summaryText_(ctx, date),
        quick: [qrPost_('✏️ 修改紀錄', { type: 'editList', date: date }, '修改 ' + shortDate_(date))].concat(defaultQuick_()),
      };
    case 'undo':
      return undo_(ctx);
    case 'confirm':
      return runPending_(ctx);
    case 'cancelConfirm':
      return takePending_(ctx.userId) ? { text: '👌 已取消，沒有記錄' } : { text: '沒有需要確認的動作' };
    case 'showGoals':
      return { text: goalsText_(getGoals_(ctx.userId)) };
    case 'setGoals': {
      const bad = checkGoals_(cmd.goals);
      if (bad) return { text: bad };
      return { text: '🎯 目標已更新\n\n' + goalsText_(setGoals_(ctx.userId, cmd.goals)) };
    }
    case 'search':
      return searchFoods_(ctx, cmd.keyword);
    case 'note':
      return addNote_(ctx, cmd.text, date);
    case 'addFood':
      return addFood_(ctx, cmd.food);
    case 'metrics':
      return logMetrics_(ctx, cmd, date);
    case 'meal':
      return logMeal_(ctx, cmd, date);
    case 'askMeal':
      return askMeal_(ctx, cmd, date);
    case 'chartMenu':
      return {
        text: '要看哪一種圖表？\n預設最近 ' + CONFIG.CHART_DEFAULT_DAYS + ' 天，也可以打「體重圖 90」看 90 天。',
        quick: [qr_('⚖️ 體重', '體重圖'), qr_('🔥 熱量', '熱量圖'), qr_('🥗 三大營養素', '營養圖'), qr_('💧 喝水睡眠運動', '生活圖'), qr_('⚖️ 體重 90 天', '體重圖 90')],
      };
    case 'chart':
      return makeChart_(ctx, cmd.kind, cmd.days);
    case 'editList':
      return editList_(ctx, date, cmd.mode);
    case 'listMode':
      return setListMode_(ctx, cmd.mode);
    case 'mealMenu':
      return mealMenu_(ctx, cmd);
    case 'mealDelete':
      return mealDelete_(ctx, cmd);
    case 'mealSet':
      return mealSet_(ctx, cmd);
    case 'dayMenu':
      return dayMenu_(ctx, date);
    case 'clearMetric':
      return clearMetric_(ctx, cmd.key, date);
    case 'error':
      return { text: '🤔 ' + cmd.message };
    default:
      return { text: '🤔 看不懂「' + cmd.text + '」\n傳「說明」可以看所有指令。' };
  }
}

// ---------- 待確認動作 ----------

/**
 * 指令處理函式回傳 { text, confirm: { cmd, date } } 時，handleText_ 會把 cmd 存成待確認動作，
 * 並附上「確定／取消」按鈕；使用者回「確定」就用 confirmed: true 再執行一次（跳過檢查）。
 */
function confirmQuick_() {
  return [qr_('✅ 確定', '確定'), qr_('❌ 取消', '取消確認')];
}

function runPending_(ctx) {
  const pending = getPending_(ctx.userId);
  // 刪除資料一定要親手輸入「確認刪除」，「確定」不算
  if (pending && pending.kind === 'deleteMe') return { text: '要刪除所有資料，請輸入：確認刪除', quick: [] };
  const p = takePending_(ctx.userId);
  if (!p) return { text: '沒有需要確認的動作（超過 ' + CONFIG.CONFIRM_MINUTES + ' 分鐘就會失效，請重新輸入）' };
  return runCommand_(ctx, p.cmd, p.date);
}

// ---------- 數值檢查 ----------

/** 幾天前的說法：1 天前、2 天前… */
function daysAgoText_(from, to) {
  const n = daysBetween_(from, to);
  return n === 1 ? '前一天' : n + ' 天前';
}

/**
 * 檢查身體數據。planned = [{ it, metric, next }]，next 是寫入後的值（累加的項目是當天總量）。
 * 回傳 { reject: [不合理的說明], warn: [可疑的說明] }
 */
function checkMetrics_(ctx, planned, date) {
  const L = CONFIG.LIMITS;
  const reject = [];
  const warn = [];
  const store = getStore_(ctx);
  planned.forEach((p) => {
    const it = p.it;
    const next = p.next;
    const add = it.mode === 'add';
    if (it.key === 'weight' || it.key === 'bodyFat') {
      const lim = L[it.key];
      const unit = p.metric.unit;
      if (next < lim.min || next > lim.max) {
        reject.push(p.metric.label + ' ' + next + ' ' + unit + ' 不合理（範圍 ' + lim.min + '～' + lim.max + ' ' + unit + '）');
        return;
      }
      const last = store.lastDayWith(it.key, date);
      if (last && typeof last[it.key] === 'number') {
        const diff = round1_(Math.abs(next - last[it.key]));
        const within = lim.jumpDays ? daysBetween_(last.date, date) <= lim.jumpDays : true;
        if (diff > lim.jump && within) {
          warn.push(p.metric.label + ' ' + next + ' ' + unit + ' 和上次（' + last[it.key] + ' ' + unit + '，' + daysAgoText_(last.date, date) + '）差了 ' + diff + ' ' + unit);
        }
      }
      return;
    }
    if (it.key === 'water' || it.key === 'exercise') {
      const lim = L[it.key];
      const unit = p.metric.unit;
      if (add && it.value > lim.max) {
        reject.push(p.metric.label + '一次 ' + it.value + ' ' + unit + ' 不合理（單次最多 ' + lim.max + ' ' + unit + '）');
      } else if (next > lim.dayMax) {
        reject.push(p.metric.label + '當天共 ' + next + ' ' + unit + ' 不合理（一天最多 ' + lim.dayMax + ' ' + unit + '）');
      } else if (add && it.value > lim.warn) {
        warn.push(p.metric.label + '一次 ' + it.value + ' ' + unit + '，比平常多很多');
      }
      return;
    }
    if (it.key === 'sleep') {
      const lim = L.sleep;
      if (next > lim.max) reject.push('睡眠 ' + next + ' 小時不合理（一天最多 ' + lim.max + ' 小時）');
      else if (next < lim.warnBelow || next > lim.warnAbove) warn.push('睡眠 ' + next + ' 小時，' + (next < lim.warnBelow ? '比平常少很多' : '比平常多很多'));
    }
  });
  return { reject: reject, warn: warn };
}

/**
 * 檢查一筆飲食：份量倍數、乘上份量後的熱量。
 * 不合理回傳拒絕的結果；可疑且還沒確認，回傳要確認的結果；沒問題回傳 null。
 */
function checkMealResult_(cmd, date, name, base, mult) {
  const L = CONFIG.LIMITS;
  const kcal = base.kcal != null ? round1_(base.kcal * mult) : null;
  const label = name + multSuffix_(mult);
  if (mult < L.multiplier.min || mult > L.multiplier.max) {
    return { text: '🚫 份量 ×' + mult + ' 不合理（範圍 ×' + L.multiplier.min + '～×' + L.multiplier.max + '），「' + name + '」沒有記錄。打錯了嗎？' };
  }
  if (kcal != null && kcal > L.mealKcal.max) {
    return { text: '🚫 「' + label + '」' + kcal + ' kcal 不合理（單筆最多 ' + L.mealKcal.max + ' kcal），沒有記錄。打錯了嗎？' };
  }
  if (cmd.confirmed) return null;
  const warn = [];
  if (mult > L.multiplier.warn) warn.push('份量 ×' + mult + '，比平常多很多');
  if (kcal != null && kcal > L.mealKcal.warn) warn.push('「' + label + '」' + kcal + ' kcal，熱量很高');
  if (!warn.length) return null;
  return { text: warn.map((s) => '🤔 ' + s).join('\n') + '\n確定要記錄嗎？', confirm: { cmd: cmd, date: date } };
}

/** 檢查目標；不合理回傳說明文字，沒問題回傳 null */
function checkGoals_(goals) {
  const L = CONFIG.LIMITS;
  if (goals.kcal != null && (goals.kcal < L.goalKcal.min || goals.kcal > L.goalKcal.max)) {
    return '🚫 目標熱量 ' + goals.kcal + ' kcal 不合理（範圍 ' + L.goalKcal.min + '～' + L.goalKcal.max + ' kcal），目標沒有更新';
  }
  if (goals.weight != null && (goals.weight < L.weight.min || goals.weight > L.weight.max)) {
    return '🚫 目標體重 ' + goals.weight + ' kg 不合理（範圍 ' + L.weight.min + '～' + L.weight.max + ' kg），目標沒有更新';
  }
  return null;
}

// ---------- 飲食 ----------

function nutrientLine_(n) {
  const parts = [];
  if (n.kcal != null) parts.push(n.kcal + ' kcal');
  if (n.protein != null) parts.push('蛋白 ' + n.protein + 'g');
  if (n.fat != null) parts.push('脂肪 ' + n.fat + 'g');
  if (n.carbs != null) parts.push('碳水 ' + n.carbs + 'g');
  return parts.join('｜');
}

function multSuffix_(mult) {
  return mult !== 1 ? ' ×' + mult : '';
}

function notFoundText_(meal, name, prefix, noSave) {
  const head = (prefix || '') + meal + ' ' + name;
  const tail = noSave ? ' 不存' : '';
  return [
    '🔍 食物庫找不到「' + name + '」',
    noSave ? '請補上營養數值（這次不會存進食物庫）：' : '第一次吃的話，請補上營養數值（會自動存進食物庫）：',
    '',
    head + ' 550/17/30/58' + tail,
    '（熱量/蛋白質/脂肪/碳水，可再接 /鈉/纖維/糖）',
    '',
    '或：' + head + ' 熱量550 蛋白17 脂肪30 碳水58' + tail,
  ].join('\n');
}

function logMeal_(ctx, cmd, date) {
  const meal = cmd.meal;
  const food = cmd.food;
  const mult = food.multiplier;
  let name = food.name;
  let base;
  let method;
  let createdFoodId = null;
  let extra = '';
  const store = getStore_(ctx);
  const today = logicalDate_(0);
  const prefix = datePrefix_(date, today);

  if (food.nutrients) {
    base = completeNutrients_(food.nutrients);
    method = CONFIG.METHOD_MANUAL;
    // 先檢查數值，打錯的不要存進食物庫
    const checked = checkMealResult_(cmd, date, name, base, mult);
    if (checked) return checked;
    if (store.findFoods(name, 'exact').length) {
      // 食物庫已經有同名的，本來就不會重複存
    } else if (food.noSave) {
      extra = '📝 沒有存進食物庫';
    } else {
      createdFoodId = store.createFood(name, base);
      extra = '📚 已存進食物庫，下次只要打「' + meal + ' ' + name + '」';
    }
  } else {
    const foods = store.findFoods(name, 'auto');
    if (!foods.length) return { text: notFoundText_(meal, name, prefix, food.noSave) };
    const exact = foods.find((f) => f.name === name);
    if (!exact && foods.length > 1) {
      const suffix = mult !== 1 ? ' x' + mult : '';
      return {
        text: '食物庫有 ' + foods.length + ' 個項目符合「' + name + '」，要記哪一個？',
        quick: foods.slice(0, 13).map((f) => qr_(f.name, prefix + meal + ' ' + f.name + suffix)),
      };
    }
    const f = exact || foods[0];
    if (!Object.keys(f.nutrients).length) {
      return { text: '「' + f.name + '」在食物庫裡沒有營養數值。\n請先到 Notion 補上，或直接輸入：\n' + prefix + meal + ' ' + f.name + ' 熱量/蛋白/脂肪/碳水' + (food.noSave ? ' 不存' : '') };
    }
    if (food.noSave) extra = '💡「不存」只對自己輸入營養值的新食物有用（「' + f.name + '」本來就在食物庫裡）';
    base = f.nutrients;
    name = f.name;
    method = CONFIG.METHOD_LIBRARY;
    const checked = checkMealResult_(cmd, date, name, base, mult);
    if (checked) return checked;
  }

  const n = scaleNutrients_(base, mult);
  const mealName = name + multSuffix_(mult);
  const id = store.createMeal({ name: mealName, meal: meal, date: date, nutrients: n, method: method, multiplier: mult });

  pushUndo_(ctx.userId, { type: 'meal', label: prefix + meal + ' ' + mealName, pages: [id], food: createdFoodId });

  const emoji = CONFIG.MEAL_EMOJI[meal] || '✅';
  const tag = date === today ? '' : '（' + prettyDate_(date) + ' 補登）';
  let text = '✅ ' + emoji + meal + tag + '：' + mealName + '\n' + nutrientLine_(n);
  if (extra) text += '\n' + extra;
  return { text: text, logged: { id: id, nutrients: n, date: date } };
}

/** 記錄後附上那一天的累計 */
function progressText_(ctx, date, logged) {
  const meals = getStore_(ctx).mealsInRange(date, date);
  const ids = {};
  meals.forEach((m) => (ids[m.id.replace(/-/g, '')] = true));
  logged.forEach((l) => {
    if (!ids[l.id.replace(/-/g, '')]) meals.push({ nutrients: l.nutrients }); // Notion 查詢偶爾會慢一步
  });
  const t = sumNutrients_(meals);
  const g = getGoals_(ctx.userId);
  const lines = [date === logicalDate_(0) ? '📊 今日累計' : '📊 ' + prettyDate_(date) + ' 累計'];
  lines.push('🔥 ' + t.kcal + ' / ' + g.kcal + ' kcal（' + pct_(t.kcal, g.kcal) + '%）');
  if (g.protein) lines.push('💪 蛋白質 ' + t.protein + ' / ' + g.protein + ' g');
  const left = round1_(g.kcal - t.kcal);
  lines.push(left >= 0 ? '👉 還可以吃 ' + left + ' kcal' : '⚠️ 已超過 ' + -left + ' kcal');
  return lines.join('\n');
}

function suggestedMealOrder_() {
  const h = Number(Utilities.formatDate(new Date(), CONFIG.TZ, 'H'));
  let first;
  if (h < CONFIG.DAY_START_HOUR) first = '宵夜';
  else if (h < 10) first = '早餐';
  else if (h < 14) first = '午餐';
  else if (h < 17) first = '點心';
  else if (h < 21) first = '晚餐';
  else first = '宵夜';
  return [first].concat(CONFIG.MEALS.filter((m) => m !== first));
}

/** 只打食物名稱時，先確認食物庫有，再跳出餐別按鈕（補登時按鈕會帶日期） */
function askMeal_(ctx, cmd, date) {
  const food = cmd.food;
  const today = logicalDate_(0);
  const prefix = datePrefix_(date, today);
  if (!food.nutrients && !getStore_(ctx).findFoods(food.name, 'auto').length) {
    return { text: '🤔 看不懂「' + cmd.raw + '」，食物庫裡也找不到。\n\n要記錄飲食請加上餐別，例如：\n' + prefix + '早餐 ' + food.name + ' 550/17/30/58' + (food.noSave ? ' 不存' : '') + '\n\n傳「說明」可以看所有指令。' };
  }
  const order = date === today ? suggestedMealOrder_() : CONFIG.MEALS;
  return {
    text: '要把「' + food.name + multSuffix_(food.multiplier) + '」記在' + (date === today ? '' : ' ' + prettyDate_(date) + ' 的') + '哪一餐？',
    quick: order.map((m) => qr_((CONFIG.MEAL_EMOJI[m] || '') + m, prefix + m + ' ' + cmd.raw)),
  };
}

function addFood_(ctx, food) {
  const store = getStore_(ctx);
  if (store.findFoods(food.name, 'exact').length) {
    return { text: '食物庫已經有「' + food.name + '」了。\n要修改數值請直接到 Notion 改。' };
  }
  const n = completeNutrients_(food.nutrients);
  const id = store.createFood(food.name, n);
  pushUndo_(ctx.userId, { type: 'food', label: '新增食物 ' + food.name, food: id });
  return { text: '📚 已存進食物庫：' + food.name + '\n' + nutrientLine_(n) };
}

function searchFoods_(ctx, keyword) {
  const foods = getStore_(ctx).findFoods(keyword, 'contains');
  if (!foods.length) return { text: '🔍 食物庫找不到包含「' + keyword + '」的項目' };
  const lines = ['🔍 食物庫「' + keyword + '」（' + foods.length + ' 筆）'];
  foods.slice(0, 15).forEach((f) => lines.push('• ' + f.name + '\n　' + (nutrientLine_(f.nutrients) || '（沒有營養數值）')));
  if (foods.length > 15) lines.push('…還有 ' + (foods.length - 15) + ' 筆，請打更精確的關鍵字');
  return { text: lines.join('\n'), quick: foods.slice(0, 13).map((f) => qr_(f.name, f.name)) };
}

// ---------- 身體數據與備註 ----------

function logMetrics_(ctx, cmd, date) {
  const items = cmd.items;
  const store = getStore_(ctx);
  const day = store.getDay(date) || {};
  const goals = getGoals_(ctx.userId);
  const today = logicalDate_(0);
  const patch = {};
  const prev = {};
  const lines = date === today ? [] : ['📅 ' + prettyDate_(date) + ' 補登'];
  const labels = [];

  // 先算出每一項寫入後的值，檢查過了才寫
  const planned = [];
  items.forEach((it) => {
    const metric = CONFIG.METRICS.find((m) => m.key === it.key);
    if (!store.canWriteDay(it.key)) {
      lines.push('⚠️ 「每日健康紀錄」沒有「' + [].concat(CONFIG.DAILY[it.key])[0] + '」數字欄位');
      return;
    }
    const old = day[it.key] == null ? null : day[it.key];
    const cur = it.key in patch ? patch[it.key] : old;
    const next = it.mode === 'add' ? round1_((cur || 0) + it.value) : it.value;
    patch[it.key] = next;
    if (!(it.key in prev)) prev[it.key] = old;
    planned.push({ it: it, metric: metric, next: next });
  });

  const check = checkMetrics_(ctx, planned, date);
  if (check.reject.length) {
    return { text: check.reject.map((s) => '🚫 ' + s).join('\n') + '\n\n這則沒有記錄，打錯了嗎？' };
  }
  if (check.warn.length && !cmd.confirmed) {
    return { text: check.warn.map((s) => '🤔 ' + s).join('\n') + '\n確定要記錄嗎？', confirm: { cmd: cmd, date: date } };
  }

  planned.forEach((p) => {
    labels.push(p.metric.label + ' ' + (p.it.mode === 'add' ? '+' : '') + p.it.value);
    lines.push(metricLine_(ctx, p.metric, p.it, p.next, goals, date));
  });

  if (Object.keys(patch).length) {
    store.updateDay(date, patch);
    pushUndo_(ctx.userId, { type: 'day', date: date, prev: prev, label: datePrefix_(date, today) + labels.join('、') });
  }
  return { text: lines.join('\n'), quick: [qr_('↩️ 撤銷', '撤銷'), qr_('📋 今天', '今天'), qr_('⚖️ 體重圖', '體重圖')] };
}

function metricLine_(ctx, metric, it, next, goals, date) {
  const head = metric.emoji + ' ' + metric.label + ' ';
  if (metric.key === 'weight' || metric.key === 'bodyFat') {
    let s = head + next + ' ' + metric.unit;
    const last = getStore_(ctx).lastDayWith(metric.key, date);
    if (last && typeof last[metric.key] === 'number') {
      const diff = round1_(next - last[metric.key]);
      s += '（上次 ' + last[metric.key] + '，' + (diff > 0 ? '+' : '') + diff + '）';
    }
    if (metric.key === 'weight' && goals.weight) {
      const togo = round1_(next - goals.weight);
      s += togo > 0 ? '\n🎯 離目標 ' + goals.weight + ' kg 還有 ' + togo + ' kg' : '\n🎉 已達成目標體重 ' + goals.weight + ' kg！';
    }
    return s;
  }
  const goal = goals[metric.key];
  if (it.mode === 'add') {
    const when = date === logicalDate_(0) ? '今天' : '當天';
    return head + '+' + it.value + ' ' + metric.unit + ' → ' + when + '共 ' + next + (goal ? ' / ' + goal : '') + ' ' + metric.unit + (goal ? '（' + pct_(next, goal) + '%）' : '');
  }
  return head + next + ' ' + metric.unit + (goal ? '（目標 ' + goal + '）' : '');
}

function addNote_(ctx, text, date) {
  const store = getStore_(ctx);
  if (!store.canWriteDay('note')) return { text: '⚠️ 「每日健康紀錄」沒有「' + CONFIG.DAILY.note + '」欄位' };
  const day = store.getDay(date) || {};
  const prev = day.note || '';
  const next = prev ? prev + '；' + text : text;
  store.updateDay(date, { note: next });
  const today = logicalDate_(0);
  pushUndo_(ctx.userId, { type: 'day', date: date, prev: { note: prev }, label: datePrefix_(date, today) + '備註' });
  return { text: '🗒 已加入' + (date === today ? '' : ' ' + prettyDate_(date) + ' 的') + '備註：' + text };
}

// ---------- 撤銷 ----------

/**
 * 撤銷紀錄的格式：
 *   { type: 'meal', label, pages: [飲食明細 ID], food: 一起新增的食物 ID 或 null }
 *   { type: 'food', label, food: 食物 ID }
 *   { type: 'day', label, date, prev: { water: 500, note: '' } }   每日紀錄改之前的值
 *   { type: 'mealDelete', label, id }                              刪除的飲食（撤銷＝還原）
 *   { type: 'mealEdit', label, id, prev: { meal, date, multiplier, nutrients, name } }  修改前的值
 *   { type: 'props', label, db, page, changes: [{ field, prev }] }  舊格式，仍可還原
 */
function undo_(ctx) {
  const a = popUndo_(ctx.userId);
  if (!a) return { text: '沒有可以撤銷的紀錄了' };
  const store = getStore_(ctx);
  try {
    if (a.type === 'meal') {
      a.pages.forEach((id) => store.archiveMeal(id));
      if (a.food) store.archiveFood(a.food);
      return { text: '↩️ 已撤銷：' + a.label + (a.food ? '\n（也從食物庫移除了）' : '') };
    }
    if (a.type === 'food') {
      store.archiveFood(a.food);
      return { text: '↩️ 已撤銷：' + a.label };
    }
    if (a.type === 'day') {
      store.updateDay(a.date, a.prev);
      return { text: '↩️ 已撤銷：' + a.label };
    }
    if (a.type === 'mealDelete') {
      store.archiveMeal(a.id, false);
      return { text: '↩️ 已撤銷：' + a.label + '（已復原）' };
    }
    if (a.type === 'mealEdit') {
      store.updateMeal(a.id, a.prev);
      return { text: '↩️ 已撤銷：' + a.label };
    }
    if (a.type === 'props') {
      store.restoreLegacyProps(a);
      return { text: '↩️ 已撤銷：' + a.label };
    }
  } catch (err) {
    return { text: '⚠️ 撤銷「' + a.label + '」失敗：' + err.message + '\n（可能已經在 Notion 裡刪掉了）' };
  }
  return { text: '沒有可以撤銷的紀錄了' };
}

// ---------- 小結與目標 ----------

function pct_(v, goal) {
  return goal ? Math.round((v / goal) * 100) : 0;
}

function bar_(v, goal) {
  const filled = Math.max(0, Math.min(10, Math.round((v / goal) * 10)));
  return '▓'.repeat(filled) + '░'.repeat(10 - filled) + ' ' + pct_(v, goal) + '%';
}

function summaryText_(ctx, date) {
  const store = getStore_(ctx);
  const meals = store.mealsInRange(date, date);
  const t = sumNutrients_(meals);
  const g = getGoals_(ctx.userId);
  const d = store.getDay(date) || {};

  const lines = ['📋 ' + prettyDate_(date) + ' 健康小結', ''];

  const rows = [
    ['🔥', '熱量', 'kcal', 'kcal'],
    ['💪', '蛋白質', 'protein', 'g'],
    ['🍚', '碳水', 'carbs', 'g'],
    ['🥑', '脂肪', 'fat', 'g'],
    ['🧂', '鈉', 'sodium', 'mg'],
    ['🥦', '膳食纖維', 'fiber', 'g'],
    ['🍬', '糖', 'sugar', 'g'],
  ];
  rows.forEach((r) => {
    const v = t[r[2]] || 0;
    if (g[r[2]]) {
      lines.push(r[0] + ' ' + r[1] + ' ' + v + ' / ' + g[r[2]] + ' ' + r[3]);
      lines.push('　' + bar_(v, g[r[2]]));
    } else if (v) {
      lines.push(r[0] + ' ' + r[1] + ' ' + v + ' ' + r[3]);
    }
  });

  // 編號和「修改」列表一致，所以看完小結可以直接打「刪除 2」
  const ordered = orderedMeals_(meals);
  setEditList_(ctx.userId, { date: date, ids: ordered.map((m) => m.id) });
  lines.push('');
  if (!ordered.length) {
    lines.push('🍽 還沒有飲食紀錄');
  } else {
    mealGroups_(ordered).forEach((g) => {
      const kcal = round1_(g.list.reduce((s, m) => s + (m.nutrients.kcal || 0), 0));
      lines.push((CONFIG.MEAL_EMOJI[g.meal] || '🍽') + ' ' + (g.meal || '未分類') + '（' + kcal + ' kcal）：' +
        g.list.map((m) => circled_(ordered.indexOf(m) + 1) + m.name).join('、'));
    });
  }

  lines.push('');
  if (d.weight != null) lines.push('⚖️ 體重 ' + d.weight + ' kg' + (d.bodyFat != null ? '｜體脂 ' + d.bodyFat + '%' : ''));
  lines.push('💧 飲水 ' + (d.water || 0) + ' / ' + g.water + ' ml（' + pct_(d.water || 0, g.water) + '%）');
  if (d.sleep != null) lines.push('😴 睡眠 ' + d.sleep + ' 小時');
  lines.push('🏃 運動 ' + (d.exercise || 0) + ' / ' + g.exercise + ' 分鐘');
  if (d.note) lines.push('🗒 ' + d.note);

  const left = round1_(g.kcal - t.kcal);
  lines.push('');
  lines.push(left >= 0 ? '👉 還可以吃 ' + left + ' kcal' : '⚠️ 已超過 ' + -left + ' kcal');
  return lines.join('\n');
}

function goalsText_(g) {
  const lines = ['🎯 每日目標'];
  CONFIG.GOAL_KEYS.forEach((k) => {
    if (g[k.key] != null) lines.push('• ' + k.label + '：' + g[k.key] + ' ' + k.unit);
  });
  lines.push('');
  lines.push('修改範例：\n目標 熱量 1800 蛋白 120 水 2500 體重 90');
  return lines.join('\n');
}
