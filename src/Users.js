/**
 * 使用者設定與個人狀態（目標、撤銷紀錄）。
 *
 * 每位使用者一個指令碼屬性 user:<LINE User ID>，值是 JSON：
 *   {
 *     "name": "媽媽", "role": "member"（或 admin）, "status": "active"（或 paused）,
 *     "daily": "每日健康紀錄的ID或網址", "meal": "飲食明細的ID或網址", "food": "食物庫的ID或網址",
 *     "page": "上層頁面 ID（邀請開通的才有）", "sharedFood": false,
 *     "createdAt": "…", "consentAt": "…", "invitedBy": "U…", "lastActiveAt": "2026-12-11",
 *     "notionToken": "（舊設定才有）他自己的 Notion token"
 *   }
 * 沒有 notionToken 的人用指令碼屬性 NOTION_TOKEN。
 * 指令碼屬性 ADMIN_USER_IDS（多個用逗號分隔）裡的人一律是管理員，Bot 指令改不掉，作為救援用。
 *
 * 舊格式：指令碼屬性 USERS 是一段 JSON，{ "U1234…": { name, daily, meal, food, notionToken } }。
 * 讀取使用者時會自動拆成一人一筆，USERS 改名成 USERS_BACKUP_<日期> 保留。
 */

const USER_PREFIX_ = 'user:';

function getProps_() {
  return PropertiesService.getScriptProperties();
}

/**
 * 把舊格式 USERS 拆成一人一筆。
 * - 還沒有任何 user:* 時，USERS 裡的第一個人設成管理員
 * - 已經有 user:* 的人不會被覆蓋（照舊文件又在 USERS 加了人，也只會補上新的人）
 * - 加鎖並在鎖內重新讀取，同時來兩個請求也只轉換一次
 */
function migrateLegacyUsers_() {
  const props = getProps_();
  if (!props.getProperty('USERS')) return;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const raw = props.getProperty('USERS');
    if (!raw) return; // 另一個請求已經轉換好了
    let legacy;
    try {
      legacy = JSON.parse(raw);
    } catch (e) {
      throw new Error('指令碼屬性 USERS 不是正確的 JSON：' + e.message);
    }
    const firstTime = !listUserIds_().length;
    const now = new Date().toISOString();
    Object.keys(legacy).forEach((id, i) => {
      if (props.getProperty(USER_PREFIX_ + id)) return;
      const u = Object.assign({}, legacy[id], {
        role: firstTime && i === 0 ? 'admin' : 'member',
        status: 'active',
        createdAt: now,
      });
      props.setProperty(USER_PREFIX_ + id, JSON.stringify(u));
    });
    const base = 'USERS_BACKUP_' + Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyyMMdd');
    let backup = base;
    for (let n = 2; props.getProperty(backup); n++) backup = base + '_' + n;
    props.setProperty(backup, raw);
    props.deleteProperty('USERS');
    console.info('已把 USERS 轉成一人一筆，原本的內容備份在 ' + backup);
  } finally {
    lock.releaseLock();
  }
}

function listUserIds_() {
  return getProps_().getKeys()
    .filter((k) => k.indexOf(USER_PREFIX_) === 0)
    .map((k) => k.slice(USER_PREFIX_.length));
}

/** 某位使用者的設定；沒有開通回傳 null */
function getUser_(userId) {
  migrateLegacyUsers_();
  const raw = getProps_().getProperty(USER_PREFIX_ + userId);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new Error('指令碼屬性 ' + USER_PREFIX_ + userId + ' 不是正確的 JSON：' + e.message);
  }
}

function saveUser_(userId, user) {
  getProps_().setProperty(USER_PREFIX_ + userId, JSON.stringify(user));
}

/** 改部分欄位（加鎖，避免同時寫入互相覆蓋）；回傳改完的設定，沒有這個人回傳 null */
function updateUser_(userId, patch) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const u = getUser_(userId);
    if (!u) return null;
    Object.assign(u, patch);
    saveUser_(userId, u);
    return u;
  } finally {
    lock.releaseLock();
  }
}

/** 所有使用者，依開通時間排序：[{ id, name, role, status, … }] */
function listUsers_() {
  migrateLegacyUsers_();
  return listUserIds_()
    .map((id) => Object.assign({ id: id }, getUser_(id)))
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
}

/** 舊介面：{ userId: 設定 }，給 Setup.js 用 */
function getUsers_() {
  const out = {};
  listUsers_().forEach((u) => (out[u.id] = u));
  return out;
}

/** 指令碼屬性 ADMIN_USER_IDS 列出的管理員 */
function fixedAdminIds_() {
  return String(getProps_().getProperty('ADMIN_USER_IDS') || '')
    .split(/[\s,，]+/)
    .filter(Boolean);
}

function isAdmin_(userId, user) {
  const u = user === undefined ? getUser_(userId) : user;
  return !!u && (u.role === 'admin' || fixedAdminIds_().indexOf(userId) >= 0);
}

/** 記錄最後使用日期，同一天只寫一次 */
function touchUser_(userId, user) {
  const today = logicalDate_(0);
  if (user.lastActiveAt === today) return;
  updateUser_(userId, { lastActiveAt: today });
}

/** 取得某位使用者的執行環境；未開通回傳 null */
function getUserCtx_(userId) {
  const u = getUser_(userId);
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
    role: isAdmin_(userId, u) ? 'admin' : 'member',
    status: u.status || 'active',
    user: u,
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
