/**
 * 設定與測試工具：在 Apps Script 編輯器上方選擇函式後按「執行」，結果看「執行紀錄」。
 *
 *   setupCheck             檢查 token、資料庫、欄位名稱是否都對得上
 *   setupAddMissingColumns 在「飲食明細」「食物庫」補上缺少的營養素欄位（例如飽和脂肪、添加糖）和「份量」欄位
 *   setupCreateDatabases   在 Notion 建好三個資料庫；自己部署時會順便把 ADMIN_USER_IDS 的人登記成管理員
 *   testMessage            模擬傳一則 LINE 訊息，不必真的用手機測
 */

// testMessage 要模擬的訊息，可以自己改
const TEST_TEXT = '今天';

function testMessage() {
  const uid = Object.keys(getUsers_())[0];
  if (!uid) throw new Error('還沒有任何使用者（指令碼屬性 user:<LINE User ID>，或舊格式的 USERS）');
  const out = handleText_(getUserCtx_(uid), TEST_TEXT);
  console.log(JSON.stringify(out, null, 2));
}

function setupCheck() {
  const props = getProps_();
  const out = ['=== 指令碼屬性 ==='];
  ['LINE_CHANNEL_ACCESS_TOKEN', 'NOTION_TOKEN', 'WEBHOOK_KEY'].forEach((k) => {
    out.push((props.getProperty(k) ? '✅ ' : '❌ ') + k);
  });
  const fixed = fixedAdminIds_();
  if (fixed.length) out.push('ℹ️ ADMIN_USER_IDS：' + fixed.length + ' 位固定管理員');

  out.push('', '=== LINE ===');
  try {
    const res = UrlFetchApp.fetch('https://api.line.me/v2/bot/info', {
      headers: { Authorization: 'Bearer ' + lineToken_() },
      muteHttpExceptions: true,
    });
    out.push(res.getResponseCode() === 200
      ? '✅ Channel access token 有效，Bot 名稱：' + JSON.parse(res.getContentText()).displayName
      : '❌ Channel access token 無效（HTTP ' + res.getResponseCode() + '）');
  } catch (e) {
    out.push('❌ ' + e.message);
  }

  const users = getUsers_(); // 舊格式 USERS 會在這裡自動轉成一人一筆
  if (!Object.keys(users).length) out.push('', '❌ 還沒有任何使用者，請參考 docs/SETUP.md 填寫');
  const admins = Object.keys(users).filter((uid) => isAdmin_(uid, users[uid]));
  if (Object.keys(users).length && !admins.length) out.push('', '⚠️ 沒有任何管理員：把自己的 User ID 填進指令碼屬性 ADMIN_USER_IDS');
  Object.keys(users).forEach((uid) => {
    const u = users[uid];
    out.push('', '=== 使用者「' + (u.name || '') + '」' + uid + ' ===');
    out.push((isAdmin_(uid, u) ? '👑 管理員' : '👤 一般使用者') + '　' + (u.status === 'paused' ? '⏸ 暫停中' : '✅ 使用中') +
      (u.lastActiveAt ? '　最後使用：' + u.lastActiveAt : ''));
    let ctx;
    try {
      ctx = getUserCtx_(uid);
    } catch (e) {
      out.push('❌ ' + e.message);
      return;
    }
    clearSchemaCache_([ctx.dailyDb, ctx.mealDb, ctx.foodDb]);
    const dailyFields = [CONFIG.DAILY.date, CONFIG.DAILY.note].concat(CONFIG.METRICS.map((m) => CONFIG.DAILY[m.key]));
    const mealFields = [CONFIG.MEAL.date, CONFIG.MEAL.meal, CONFIG.MEAL.relation, CONFIG.MEAL.method, CONFIG.MEAL.note]
      .concat(CONFIG.NUTRIENTS.map((n) => n.meal));
    checkDb_(ctx, ctx.dailyDb, '每日健康紀錄', dailyFields, out);
    checkDb_(ctx, ctx.mealDb, '飲食明細', mealFields, out);
    checkDb_(ctx, ctx.foodDb, '食物庫', CONFIG.NUTRIENTS.map((n) => n.food), out);
  });

  out.push('', '=== Google Drive ===');
  try {
    out.push('✅ 圖表資料夾：' + chartFolder_().getUrl());
  } catch (e) {
    out.push('❌ ' + e.message);
  }

  out.push('', '⚠️ = 找不到這個欄位，相關功能會自動略過；要用的話請在 Notion 新增，或修改 Config.js 的欄位名稱。');
  console.log(out.join('\n'));
}

function checkDb_(ctx, dbId, label, fields, out) {
  let schema;
  try {
    schema = getSchema_(ctx, dbId);
  } catch (e) {
    out.push('❌ ' + label + '：' + e.message);
    out.push('   → 確認 ID 正確，並在 Notion 頁面右上角「⋯ → 連線」加入你的 integration');
    return;
  }
  out.push('✅ ' + label + '（標題欄位：' + schema.title + '）');
  fields.forEach((f) => {
    const name = resolveProp_(schema, f);
    out.push(name ? '   ✅ ' + name + '（' + schema.types[name] + '）' : '   ⚠️ 找不到「' + [].concat(f).join('／') + '」');
  });
}

/** 在「飲食明細」「食物庫」補上 Config 裡有、但 Notion 還沒有的營養素數字欄位，以及飲食明細的「份量」 */
function setupAddMissingColumns() {
  const users = getUsers_();
  Object.keys(users).forEach((uid) => {
    const ctx = getUserCtx_(uid);
    [[ctx.mealDb, 'meal', '飲食明細'], [ctx.foodDb, 'food', '食物庫']].forEach((x) => {
      clearSchemaCache_([x[0]]);
      const schema = getSchema_(ctx, x[0]);
      const add = {};
      CONFIG.NUTRIENTS.forEach((n) => {
        if (!resolveProp_(schema, n[x[1]])) add[[].concat(n[x[1]])[0]] = { number: { format: 'number' } };
      });
      // 飲食明細的「份量」：修改份量時用來重算營養值
      if (x[1] === 'meal' && !resolveProp_(schema, CONFIG.MEAL.multiplier)) add[CONFIG.MEAL.multiplier] = { number: { format: 'number' } };
      if (Object.keys(add).length) {
        notionFetch_(ctx.token, 'patch', '/databases/' + x[0], { properties: add });
        console.log('「' + (users[uid].name || uid) + '」' + x[2] + ' 新增欄位：' + Object.keys(add).join('、'));
      } else {
        console.log('「' + (users[uid].name || uid) + '」' + x[2] + ' 欄位都齊全');
      }
      clearSchemaCache_([x[0]]);
    });
  });
  console.log('提醒：「每日健康紀錄」的總飽和脂肪、總糖等 rollup，請在 Notion 裡確認它們加總的是飲食明細的對應欄位。');
}

/**
 * 幫新使用者建立三個資料庫（含關聯與加總）。
 * 步驟：
 * 自己部署時：先在 ADMIN_USER_IDS 填自己的 User ID，執行後會直接把你登記成管理員。
 * 幫別人手動建立時（一般請改用邀請碼，見 docs/SHARING.md）：
 *   1. 請對方在自己的 Notion 建一個空白頁面，並在「⋯ → 連線」加入 integration
 *      （如果是對方自己的 Notion，請他建立自己的 integration，把 token 給你放進設定的 notionToken）
 *   2. 把該頁面網址填進指令碼屬性 SETUP_PARENT_PAGE（若用對方的 token，再填 SETUP_NOTION_TOKEN）
 *   3. 執行這個函式，執行紀錄會印出要新增的指令碼屬性 user:<ID>
 */
function setupCreateDatabases() {
  const props = getProps_();
  const parent = normalizeNotionId_(props.getProperty('SETUP_PARENT_PAGE'));
  if (!parent) throw new Error('請先在指令碼屬性填 SETUP_PARENT_PAGE（Notion 頁面網址）');
  const token = props.getProperty('SETUP_NOTION_TOKEN') || props.getProperty('NOTION_TOKEN');
  const dbs = createHealthDatabases_(token, parent);

  // 自己部署：ADMIN_USER_IDS 填了、而且這個人還沒登記，就直接把他登記成管理員，不用手動貼設定
  const adminId = fixedAdminIds_()[0];
  if (!props.getProperty('SETUP_NOTION_TOKEN') && adminId && !getUser_(adminId)) {
    saveUser_(adminId, {
      name: props.getProperty('DATA_OWNER_NAME') || '我',
      role: 'admin',
      status: 'active',
      daily: dbs.daily,
      meal: dbs.meal,
      food: dbs.food,
      createdAt: new Date().toISOString(),
    });
    console.log('✅ 三個資料庫都建好了，也已經把 ' + adminId + ' 登記成管理員！\n' +
      '完成後可以刪掉 SETUP_PARENT_PAGE。接著照 SETUP.md 第 6 步部署。');
    return;
  }

  const entry = { name: '（名字）', role: 'member', status: 'active', daily: dbs.daily, meal: dbs.meal, food: dbs.food };
  if (props.getProperty('SETUP_NOTION_TOKEN')) entry.notionToken = '（對方的 Notion token）';
  console.log('✅ 三個資料庫都建好了！新增一個指令碼屬性：\n' +
    '  屬性：user:換成對方的LINE_User_ID\n' +
    '  值：' + JSON.stringify(entry) +
    '\n\n（name 換成名字）完成後可以刪掉 SETUP_PARENT_PAGE／SETUP_NOTION_TOKEN。');
}

/**
 * 在 Notion 頁面 parentPageId 底下建立三個資料庫（含關聯與加總），回傳 { daily, meal, food } 的 ID。
 * opts.foodDb：共用既有的食物庫，不另外建立。
 * setupCreateDatabases 和邀請碼開通都用這個。
 */
function createHealthDatabases_(token, parentPageId, opts) {
  opts = opts || {};
  const parent = parentPageId;
  const create = (title, properties) => notionFetch_(token, 'post', '/databases', {
    parent: { type: 'page_id', page_id: parent },
    title: [{ type: 'text', text: { content: title } }],
    is_inline: true,
    properties: properties,
  });
  const first = (x) => [].concat(x)[0];
  const num = { number: { format: 'number' } };

  let foodId = opts.foodDb || null;
  if (!foodId) {
    const foodProps = { 食物名稱: { title: {} }, 分類: { select: { options: [] } } };
    CONFIG.NUTRIENTS.forEach((n) => (foodProps[first(n.food)] = num));
    foodProps['品牌'] = { rich_text: {} };
    foodProps['重量(g)'] = num;
    foodProps['資料來源'] = { url: {} };
    foodId = create('食物庫', foodProps).id;
  }

  const dailyProps = { Title: { title: {} } };
  dailyProps[first(CONFIG.DAILY.date)] = { date: {} };
  CONFIG.METRICS.forEach((m) => (dailyProps[first(CONFIG.DAILY[m.key])] = num));
  dailyProps[first(CONFIG.DAILY.note)] = { rich_text: {} };
  const daily = create('每日健康紀錄', dailyProps);

  const mealProps = { '吃了啥?': { title: {} } };
  mealProps[CONFIG.MEAL.date] = { date: {} };
  mealProps[CONFIG.MEAL.meal] = { select: { options: CONFIG.MEALS.map((m) => ({ name: m })) } };
  CONFIG.NUTRIENTS.forEach((n) => (mealProps[first(n.meal)] = num));
  mealProps[CONFIG.MEAL.multiplier] = num;
  mealProps[CONFIG.MEAL.method] = { select: { options: [{ name: CONFIG.METHOD_LIBRARY }, { name: CONFIG.METHOD_MANUAL }] } };
  mealProps[CONFIG.MEAL.relation] = { relation: { database_id: daily.id, type: 'dual_property', dual_property: {} } };
  mealProps['食物照片'] = { url: {} };
  mealProps[CONFIG.MEAL.note] = { rich_text: {} };
  const meal = create('飲食明細', mealProps);

  // 把每日紀錄那一側自動產生的關聯欄位改名為「當日飲食」，再加上加總欄位
  const dailyDb = notionFetch_(token, 'get', '/databases/' + daily.id);
  const relName = Object.keys(dailyDb.properties).find((k) => dailyDb.properties[k].type === 'relation');
  const rename = {};
  rename[relName] = { name: '當日飲食' };
  notionFetch_(token, 'patch', '/databases/' + daily.id, { properties: rename });

  const rollups = {};
  const totalName = { kcal: '總熱量', protein: '總蛋白質 (g)', carbs: '總碳水 (g)', fat: '總脂肪 (g)', sodium: '總鈉 (mg)', fiber: '總膳食纖維 (g)', satFat: '總飽和脂肪 (g)', sugar: '總糖 (g)' };
  CONFIG.NUTRIENTS.forEach((n) => {
    if (!totalName[n.key]) return;
    rollups[totalName[n.key]] = { rollup: { relation_property_name: '當日飲食', rollup_property_name: first(n.meal), function: 'sum' } };
  });
  notionFetch_(token, 'patch', '/databases/' + daily.id, { properties: rollups });

  return { daily: daily.id, meal: meal.id, food: foodId };
}
