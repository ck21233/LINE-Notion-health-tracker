/**
 * 圖表：用 Apps Script 內建的 Charts 服務畫 PNG（純程式繪圖，不需要 AI），
 * 存到 Google Drive 並開啟「知道連結的人可檢視」，再把圖片網址回傳給 LINE。
 *
 * 每張圖只有一個 Y 軸；單位不同的數據（例如體重和體脂）分成兩張圖。
 */

function makeChart_(ctx, kind, days) {
  lineLoading_(ctx.userId, 20);
  cleanupCharts_();
  const end = logicalDate_(0);
  const start = addDays_(end, -(days - 1));
  const goals = getGoals_(ctx.userId);
  const range = '最近 ' + days + ' 天';

  if (kind === 'weight') return weightCharts_(ctx, start, end, goals, range);
  if (kind === 'kcal') return kcalChart_(ctx, start, end, goals, range);
  if (kind === 'macros') return macroChart_(ctx, start, end, range);
  if (kind === 'life') return lifeCharts_(ctx, start, end, goals, range);
  return { text: '不認得這種圖表' };
}

function dayLabel_(dateStr) {
  const p = dateStr.split('-');
  return Number(p[1]) + '/' + Number(p[2]);
}

function avg_(arr) {
  return arr.length ? round1_(arr.reduce((s, v) => s + v, 0) / arr.length) : 0;
}

const NOT_ENOUGH_ = '📈 資料還不夠畫圖，至少要有 2 天的紀錄喔！';

function weightCharts_(ctx, start, end, goals, range) {
  const daily = getStore_(ctx).daysInRange(start, end);
  const C = CONFIG.CHART_COLORS;
  const w = daily.filter((d) => typeof d.weight === 'number');
  if (w.length < 2) return { text: NOT_ENOUGH_ + '\n（' + range + '只有 ' + w.length + ' 天有體重）' };

  const images = [renderChart_(ctx, {
    file: 'weight',
    title: '體重 (kg)｜' + range,
    labels: w.map((d) => dayLabel_(d.date)),
    series: [{ name: '體重', values: w.map((d) => d.weight), color: C.primary }],
    goal: goals.weight || null,
    goalName: '目標體重',
  })];

  const values = w.map((d) => d.weight);
  const diff = round1_(values[values.length - 1] - values[0]);
  const lines = [
    '⚖️ 體重｜' + range,
    '起：' + values[0] + ' kg → 最近：' + values[values.length - 1] + ' kg（' + (diff > 0 ? '+' : '') + diff + '）',
    '最低 ' + Math.min.apply(null, values) + '｜最高 ' + Math.max.apply(null, values) + '｜平均 ' + avg_(values),
  ];

  const f = daily.filter((d) => typeof d.bodyFat === 'number');
  if (f.length >= 2) {
    images.push(renderChart_(ctx, {
      file: 'bodyfat',
      title: '體脂 (%)｜' + range,
      labels: f.map((d) => dayLabel_(d.date)),
      series: [{ name: '體脂', values: f.map((d) => d.bodyFat), color: C.second }],
    }));
    const fv = f.map((d) => d.bodyFat);
    const fd = round1_(fv[fv.length - 1] - fv[0]);
    lines.push('📉 體脂：' + fv[0] + '% → ' + fv[fv.length - 1] + '%（' + (fd > 0 ? '+' : '') + fd + '）');
  }
  return { images: images, text: lines.join('\n') };
}

/** 依日期加總飲食明細 */
function mealTotalsByDate_(ctx, start, end) {
  const meals = getStore_(ctx).mealsInRange(start, end);
  const byDate = {};
  meals.forEach((m) => {
    (byDate[m.date] = byDate[m.date] || []).push(m);
  });
  return Object.keys(byDate).sort().map((date) => ({ date: date, t: sumNutrients_(byDate[date]) }));
}

function kcalChart_(ctx, start, end, goals, range) {
  const C = CONFIG.CHART_COLORS;
  const rows = mealTotalsByDate_(ctx, start, end);
  if (rows.length < 2) return { text: NOT_ENOUGH_ };
  const kcal = rows.map((r) => r.t.kcal);
  const over = kcal.filter((v) => v > goals.kcal).length;
  return {
    images: [renderChart_(ctx, {
      file: 'kcal',
      title: '每日熱量 (kcal)｜' + range,
      labels: rows.map((r) => dayLabel_(r.date)),
      series: [{ name: '熱量', values: kcal, color: C.primary }],
      goal: goals.kcal,
      goalName: '目標 ' + goals.kcal,
    })],
    text: [
      '🔥 熱量｜' + range + '（有紀錄 ' + rows.length + ' 天）',
      '平均 ' + avg_(kcal) + ' kcal／目標 ' + goals.kcal,
      '超標 ' + over + ' 天｜達標 ' + (rows.length - over) + ' 天',
    ].join('\n'),
  };
}

function macroChart_(ctx, start, end, range) {
  const C = CONFIG.CHART_COLORS;
  const rows = mealTotalsByDate_(ctx, start, end);
  if (rows.length < 2) return { text: NOT_ENOUGH_ };
  const p = rows.map((r) => r.t.protein || 0);
  const c = rows.map((r) => r.t.carbs || 0);
  const f = rows.map((r) => r.t.fat || 0);
  const pk = avg_(p) * 4;
  const ck = avg_(c) * 4;
  const fk = avg_(f) * 9;
  const total = pk + ck + fk || 1;
  return {
    images: [renderChart_(ctx, {
      file: 'macros',
      type: 'column',
      stacked: true,
      title: '三大營養素的熱量來源 (kcal)｜' + range,
      labels: rows.map((r) => dayLabel_(r.date)),
      series: [
        { name: '蛋白質', values: p.map((v) => round1_(v * 4)), color: C.primary },
        { name: '碳水', values: c.map((v) => round1_(v * 4)), color: C.second },
        { name: '脂肪', values: f.map((v) => round1_(v * 9)), color: C.third },
      ],
    })],
    text: [
      '🥗 三大營養素｜' + range + '（每日平均）',
      '💪 蛋白質 ' + avg_(p) + ' g（' + Math.round((pk / total) * 100) + '%）',
      '🍚 碳水 ' + avg_(c) + ' g（' + Math.round((ck / total) * 100) + '%）',
      '🥑 脂肪 ' + avg_(f) + ' g（' + Math.round((fk / total) * 100) + '%）',
    ].join('\n'),
  };
}

function lifeCharts_(ctx, start, end, goals, range) {
  const C = CONFIG.CHART_COLORS;
  const daily = getStore_(ctx).daysInRange(start, end);
  const defs = [
    { key: 'water', title: '飲水量 (ml)', color: C.primary, emoji: '💧', unit: 'ml' },
    { key: 'sleep', title: '睡眠 (小時)', color: C.second, emoji: '😴', unit: '小時' },
    { key: 'exercise', title: '運動 (分鐘)', color: C.third, emoji: '🏃', unit: '分鐘' },
  ];
  const images = [];
  const lines = ['📊 生活習慣｜' + range];
  defs.forEach((def) => {
    const rows = daily.filter((d) => typeof d[def.key] === 'number');
    if (!rows.length) {
      lines.push(def.emoji + ' 還沒有紀錄');
      return;
    }
    const values = rows.map((d) => d[def.key]);
    const goal = goals[def.key];
    const hit = goal ? values.filter((v) => v >= goal).length : 0;
    lines.push(def.emoji + ' 平均 ' + avg_(values) + ' ' + def.unit + (goal ? '｜達標 ' + hit + '/' + rows.length + ' 天' : ''));
    if (rows.length >= 2) {
      images.push(renderChart_(ctx, {
        file: def.key,
        type: 'column',
        title: def.title + '｜' + range,
        labels: rows.map((d) => dayLabel_(d.date)),
        series: [{ name: def.title, values: values, color: def.color }],
        goal: goal,
      }));
    }
  });
  if (!images.length) return { text: NOT_ENOUGH_ };
  return { images: images, text: lines.join('\n') };
}

/**
 * 畫一張圖並存到 Drive，回傳公開圖片網址。
 * spec: { file, title, labels[], series: [{ name, values[], color }], type: 'line'|'column', stacked, goal, goalName }
 * 柱狀圖的目標值寫在標題，折線圖的目標值畫成灰色虛線。
 */
function renderChart_(ctx, spec) {
  const C = CONFIG.CHART_COLORS;
  const isColumn = spec.type === 'column';
  const series = spec.series.slice();
  let title = spec.title;
  if (spec.goal) {
    if (isColumn) {
      title += '｜目標 ' + spec.goal;
    } else {
      series.push({ name: spec.goalName || '目標 ' + spec.goal, values: spec.labels.map(() => spec.goal), color: C.goal, isGoal: true });
    }
  }

  const table = Charts.newDataTable().addColumn(Charts.ColumnType.STRING, '日期');
  series.forEach((s) => table.addColumn(Charts.ColumnType.NUMBER, s.name));
  spec.labels.forEach((label, i) => table.addRow([label].concat(series.map((s) => s.values[i]))));

  const textStyle = (size, color) => ({ fontSize: size, color: color });
  const builder = isColumn ? Charts.newColumnChart() : Charts.newLineChart();
  builder
    .setDataTable(table.build())
    .setTitle(title)
    .setDimensions(1000, 620)
    .setColors(series.map((s) => s.color))
    .setBackgroundColor('#ffffff')
    .setLegendPosition(series.length > 1 ? Charts.Position.BOTTOM : Charts.Position.NONE)
    .setTitleTextStyle(Charts.newTextStyle().setFontSize(24).setColor(C.text).build())
    .setLegendTextStyle(Charts.newTextStyle().setFontSize(16).setColor(C.text).build());

  builder.setOption('chartArea', { left: 80, top: 70, width: '86%', height: '68%' });
  builder.setOption('hAxis', {
    textStyle: textStyle(14, C.muted),
    showTextEvery: Math.max(1, Math.ceil(spec.labels.length / 10)),
    slantedText: false,
  });
  builder.setOption('vAxis', {
    textStyle: textStyle(14, C.muted),
    gridlines: { color: C.grid },
    minorGridlines: { count: 0 },
    baselineColor: C.grid,
    viewWindowMode: 'pretty',
  });

  if (isColumn) {
    if (spec.stacked) builder.setStacked();
    builder.setOption('bar', { groupWidth: '70%' });
  } else {
    builder.setPointStyle(Charts.PointStyle.MEDIUM);
    const seriesOpt = {};
    series.forEach((s, i) => {
      seriesOpt[i] = s.isGoal ? { lineWidth: 2, lineDashStyle: [8, 6], pointSize: 0 } : { lineWidth: 3, pointSize: 7 };
    });
    builder.setOption('series', seriesOpt);
  }

  const blob = builder.build().getAs('image/png');
  // 檔名開頭帶使用者代號（User ID 的雜湊，不放原始 ID），刪除資料時才找得到
  const name = chartOwnerTag_(ctx.userId) + '_' + spec.file + '_' + Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyyMMdd_HHmmss') + '_' + Utilities.getUuid().slice(0, 8);
  return saveChartImage_(blob, name);
}

// ---------- Google Drive ----------

function chartFolder_() {
  const props = getProps_();
  const id = props.getProperty('CHART_FOLDER_ID');
  if (id) {
    try {
      const f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (e) {
      // 資料夾被刪掉了，重建
    }
  }
  const folder = DriveApp.createFolder(CONFIG.CHART_FOLDER_NAME);
  props.setProperty('CHART_FOLDER_ID', folder.getId());
  return folder;
}

function saveChartImage_(blob, name) {
  const file = chartFolder_().createFile(blob.setName(name + '.png'));
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return CONFIG.DRIVE_IMAGE_URL.replace('{id}', file.getId());
}

/** 圖表檔名用的使用者代號：u + SHA-256(User ID) 前 12 碼 */
function chartOwnerTag_(userId) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(userId), Utilities.Charset.UTF_8);
  return 'u' + bytes.slice(0, 6).map((b) => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
}

/** 刪掉某位使用者的所有圖表（丟到 Drive 垃圾桶） */
function deleteUserCharts_(userId) {
  try {
    const prefix = chartOwnerTag_(userId) + '_';
    const files = chartFolder_().getFiles();
    while (files.hasNext()) {
      const f = files.next();
      if (f.getName().indexOf(prefix) === 0) f.setTrashed(true);
    }
  } catch (e) {
    console.warn('刪除圖表失敗：' + e);
  }
}

/** 刪掉超過 CHART_KEEP_DAYS 天的舊圖（丟到 Drive 垃圾桶） */
function cleanupCharts_() {
  try {
    const cutoff = Date.now() - CONFIG.CHART_KEEP_DAYS * 86400000;
    const files = chartFolder_().getFiles();
    while (files.hasNext()) {
      const f = files.next();
      if (f.getDateCreated().getTime() < cutoff) f.setTrashed(true);
    }
  } catch (e) {
    console.warn('清理舊圖失敗：' + e);
  }
}
