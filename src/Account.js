/**
 * 使用者自助功能（規格二第 3 節）：暫停／恢復、刪除我的資料。
 */

// 暫停期間還能用的指令
const PAUSED_ALLOWED_ = ['resume', 'pause', 'export', 'deleteMe', 'confirmDelete', 'cancelConfirm', 'help', 'whoami'];

function pausedText_() {
  return '⏸ 目前暫停中，傳「恢復」就能繼續使用。\n（暫停期間可以用：恢復、匯出、刪除我的資料、說明）';
}

function pauseCommand_(ctx) {
  const quick = [qr_('▶️ 恢復', '恢復')];
  if (ctx.status === 'paused') return { text: '⏸ 已經是暫停狀態了，傳「恢復」就能繼續使用。', quick: quick };
  updateUser_(ctx.userId, { status: 'paused', pausedAt: new Date().toISOString(), pausedBy: ctx.userId });
  ctx.status = 'paused';
  return { text: '⏸ 已暫停，資料都會保留。\n暫停期間只能用：恢復、匯出、刪除我的資料、說明。\n傳「恢復」就能繼續使用。', quick: quick };
}

function resumeCommand_(ctx) {
  if (ctx.status !== 'paused') return { text: '▶️ 你現在就可以正常使用，不需要恢復。' };
  // 管理員代為暫停的，要由管理員恢復
  if (ctx.user.pausedBy && ctx.user.pausedBy !== ctx.userId) return { text: '⏸ 你的帳號是管理員暫停的，請聯絡管理員恢復。\n暫停期間還是可以用：匯出、刪除我的資料、說明。' };
  updateUser_(ctx.userId, { status: 'active', pausedAt: null, pausedBy: null });
  ctx.status = 'active';
  return { text: '▶️ 已恢復，歡迎回來！' };
}

// ---------- 刪除我的資料 ----------

/** 除了自己以外還有幾位管理員（已開通的） */
function otherAdminCount_(userId) {
  return listUsers_().filter((u) => u.id !== userId && isAdmin_(u.id, u)).length;
}

function lastAdminText_() {
  return '⚠️ 你是最後一位管理員，不能刪除。\n請先用「設為管理員 名字」指定另一位管理員，再刪除。';
}

function deleteMeCommand_(ctx, date) {
  if (isAdmin_(ctx.userId, ctx.user) && !otherAdminCount_(ctx.userId)) return { text: lastAdminText_() };
  setPending_(ctx.userId, { kind: 'deleteMe', cmd: { type: 'confirmDelete' }, date: date });
  const lines = [
    '⚠️ 這會刪除你所有的健康紀錄（飲食、體重、目標、設定），並取消開通。',
    '• Notion 的資料會移到垃圾桶，30 天內管理員還能救回，之後永久刪除',
  ];
  if (ctx.user.sharedFood) lines.push('• 共用的食物庫不會刪除（裡面也有別人的食物）');
  lines.push('• 建議先傳「匯出」備份', '', '要繼續請在 ' + CONFIG.CONFIRM_MINUTES + ' 分鐘內輸入：確認刪除', '不刪了就傳「取消」');
  // 不給按鈕，一定要親手輸入，避免誤觸
  return { text: lines.join('\n'), quick: [] };
}

function confirmDeleteCommand_(ctx) {
  const p = getPending_(ctx.userId);
  if (!p || p.kind !== 'deleteMe') {
    return { text: '沒有等待中的刪除。要刪除所有資料，請先傳「刪除我的資料」。' };
  }
  clearPending_(ctx.userId);
  if (isAdmin_(ctx.userId, ctx.user) && !otherAdminCount_(ctx.userId)) return { text: lastAdminText_() };
  try {
    archiveUserNotion_(ctx);
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    return { text: '⚠️ 刪除 Notion 資料時失敗了（' + (err && err.message ? err.message : err) + '）\n你的帳號和資料都還在，請稍後再傳「刪除我的資料」重試。' };
  }
  deleteUserState_(ctx.userId);
  return { text: '🗑 已刪除你的資料並取消開通，謝謝你使用。\n之後想再使用，請向管理員要新的邀請碼。', quick: [] };
}

/**
 * 把這個人的 Notion 資料移到垃圾桶。
 * - 邀請開通的人：封存上層頁面，裡面的資料庫一起進垃圾桶
 * - 舊使用者（手動建的，沒有上層頁面），或頁面裡有資料庫被別人共用：逐一封存資料庫
 * - 共用的食物庫（sharedFood，或有其他人指向同一個）不刪
 */
function archiveUserNotion_(ctx) {
  const u = ctx.user;
  const others = listUsers_().filter((o) => o.id !== ctx.userId);
  const usedByOthers = (id) => !!id && others.some((o) => ['daily', 'meal', 'food'].some((k) => normalizeNotionId_(o[k]) === id));
  const keepFood = !!u.sharedFood || usedByOthers(ctx.foodDb);

  const inPage = [ctx.dailyDb, ctx.mealDb].concat(u.sharedFood ? [] : [ctx.foodDb]);
  if (u.page && inPage.every((id) => !usedByOthers(id))) {
    notionFetch_(ctx.token, 'patch', '/pages/' + normalizeNotionId_(u.page), { archived: true });
    return;
  }
  [ctx.dailyDb, ctx.mealDb, keepFood ? null : ctx.foodDb].forEach((id) => {
    if (!id || usedByOthers(id)) return;
    // 資料庫也是一個 block，刪除 block 就會移到垃圾桶
    notionFetch_(ctx.token, 'delete', '/blocks/' + id);
  });
}

/** 刪除這個人在指令碼屬性、快取、Google Drive 的所有東西 */
function deleteUserState_(userId) {
  const props = getProps_();
  ['user:', 'goals:', 'undo:', 'prefs:'].forEach((prefix) => props.deleteProperty(prefix + userId));
  // 他產生、還沒用掉的邀請碼
  props.getKeys().filter((k) => k.indexOf(INVITE_PREFIX_) === 0).forEach((k) => {
    try {
      if (JSON.parse(props.getProperty(k)).createdBy === userId) props.deleteProperty(k);
    } catch (e) {
      props.deleteProperty(k);
    }
  });
  CacheService.getScriptCache().removeAll(['confirm:', 'editlist:', 'invitefail:'].map((p) => p + userId));
  deleteUserCharts_(userId);
}
