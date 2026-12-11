/**
 * 使用者設定與個人狀態（目標、撤銷紀錄）。
 *
 * 指令碼屬性 USERS 是一段 JSON，key 是 LINE User ID：
 * {
 *   "U1234...": { "name": "我", "daily": "每日健康紀錄的ID或網址", "meal": "飲食明細的ID或網址", "food": "食物庫的ID或網址" },
 *   "U5678...": { "name": "媽媽", "daily": "...", "meal": "...", "food": "...", "notionToken": "（選填）她自己的 Notion token" }
 * }
 * 沒填 notionToken 的人會用指令碼屬性 NOTION_TOKEN。
 */

function getProps_() {
  return PropertiesService.getScriptProperties();
}

function getUsers_() {
  const raw = getProps_().getProperty('USERS');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new Error('指令碼屬性 USERS 不是正確的 JSON：' + e.message);
  }
}

/** 取得某位使用者的執行環境；未開通回傳 null */
function getUserCtx_(userId) {
  const u = getUsers_()[userId];
  if (!u) return null;
  const token = u.notionToken || getProps_().getProperty('NOTION_TOKEN');
  if (!token) throw new Error('缺少 Notion token（指令碼屬性 NOTION_TOKEN）');
  return {
    userId: userId,
    name: u.name || '',
    token: token,
    dailyDb: normalizeNotionId_(u.daily),
    mealDb: normalizeNotionId_(u.meal),
    foodDb: normalizeNotionId_(u.food),
  };
}

function getGoals_(userId) {
  const raw = getProps_().getProperty('goals:' + userId);
  const saved = raw ? JSON.parse(raw) : {};
  return Object.assign({}, CONFIG.DEFAULT_GOALS, saved);
}

function setGoals_(userId, goals) {
  const raw = getProps_().getProperty('goals:' + userId);
  const saved = Object.assign(raw ? JSON.parse(raw) : {}, goals);
  getProps_().setProperty('goals:' + userId, JSON.stringify(saved));
  return Object.assign({}, CONFIG.DEFAULT_GOALS, saved);
}

/** 撤銷紀錄：每位使用者保留最近 N 筆動作 */
function pushUndo_(userId, action) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const key = 'undo:' + userId;
    const raw = getProps_().getProperty(key);
    const stack = raw ? JSON.parse(raw) : [];
    stack.push(action);
    while (stack.length > CONFIG.UNDO_DEPTH) stack.shift();
    getProps_().setProperty(key, JSON.stringify(stack));
  } finally {
    lock.releaseLock();
  }
}

function popUndo_(userId) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const key = 'undo:' + userId;
    const raw = getProps_().getProperty(key);
    const stack = raw ? JSON.parse(raw) : [];
    const action = stack.pop() || null;
    getProps_().setProperty(key, JSON.stringify(stack));
    return action;
  } finally {
    lock.releaseLock();
  }
}

/**
 * 待確認動作：需要「先問、再做」的指令（例如可疑的數值），先存起來等使用者回「確定」。
 * 每人同一時間只有一個，新的覆蓋舊的；CONFIRM_MINUTES 分鐘後失效。
 * pending = { cmd: 解析後的指令（已標記 confirmed）, date: 記錄日期 }
 */
function setPending_(userId, pending) {
  const value = Object.assign({}, pending, { expiresAt: Date.now() + CONFIG.CONFIRM_MINUTES * 60000 });
  CacheService.getScriptCache().put('confirm:' + userId, JSON.stringify(value), CONFIG.CONFIRM_MINUTES * 60);
}

function getPending_(userId) {
  const raw = CacheService.getScriptCache().get('confirm:' + userId);
  if (!raw) return null;
  const p = JSON.parse(raw);
  if (!(p.expiresAt > Date.now())) {
    clearPending_(userId);
    return null;
  }
  return p;
}

/** 取出並刪除待確認動作 */
function takePending_(userId) {
  const p = getPending_(userId);
  if (p) clearPending_(userId);
  return p;
}

function clearPending_(userId) {
  CacheService.getScriptCache().remove('confirm:' + userId);
}

/** 個人偏好，例如 { listMode: 'text' } */
function getPrefs_(userId) {
  const raw = getProps_().getProperty('prefs:' + userId);
  return raw ? JSON.parse(raw) : {};
}

function setPrefs_(userId, patch) {
  const prefs = Object.assign(getPrefs_(userId), patch);
  getProps_().setProperty('prefs:' + userId, JSON.stringify(prefs));
  return prefs;
}

/**
 * 最近一次顯示的飲食列表（小結或「修改」列表），讓「刪除 2」知道第 2 筆是哪一筆。
 * list = { date, ids: [飲食明細 ID…] }，EDIT_LIST_MINUTES 分鐘後失效。
 */
function setEditList_(userId, list) {
  const value = Object.assign({}, list, { expiresAt: Date.now() + CONFIG.EDIT_LIST_MINUTES * 60000 });
  CacheService.getScriptCache().put('editlist:' + userId, JSON.stringify(value), CONFIG.EDIT_LIST_MINUTES * 60);
}

function getEditList_(userId) {
  const raw = CacheService.getScriptCache().get('editlist:' + userId);
  if (!raw) return null;
  const list = JSON.parse(raw);
  return list.expiresAt > Date.now() ? list : null;
}
