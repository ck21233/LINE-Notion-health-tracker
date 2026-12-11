/**
 * 管理員指令（規格二第 4 節）。只有管理員能用；管理員看得到名字、狀態、日期，看不到任何人的健康紀錄。
 *
 *   邀請列表、取消邀請 K7QM4P
 *   使用者列表
 *   暫停 媽媽／恢復 媽媽         代為暫停或恢復（不能暫停其他管理員）
 *   移除 媽媽                   取消開通但保留 Notion 資料，需要確認（不能移除其他管理員）
 *   設為管理員 阿明／取消管理員 阿明（不能取消最後一位；ADMIN_USER_IDS 裡的人改不掉）
 *
 * 名字重複時列出候選按鈕（postback 帶 User ID）。
 */

const ADMIN_HELP_TEXT_ = [
  '👑 管理員指令',
  '邀請 名字（後面加「共用食物庫」可共用）',
  '邀請列表　取消邀請 K7QM4P',
  '使用者列表',
  '暫停 名字　恢復 名字　移除 名字',
  '設為管理員 名字　取消管理員 名字',
].join('\n');

/** ISO 時間 → 12/11 */
function isoShortDate_(iso) {
  if (!iso) return '?';
  return shortDate_(Utilities.formatDate(new Date(iso), CONFIG.TZ, 'yyyy-MM-dd'));
}

function adminCommand_(ctx, cmd, date) {
  if (cmd.act === 'invites') return inviteListCommand_();
  if (cmd.act === 'cancelInvite') return cancelInviteCommand_(cmd.code);
  if (cmd.act === 'users') return userListCommand_();

  const t = resolveAdminTarget_(cmd);
  if (t.reply) return t.reply;
  const id = t.id;
  const u = t.user;
  const name = '「' + (u.name || '（沒有名字）') + '」';
  const self = id === ctx.userId;
  const admin = isAdmin_(id, u);

  switch (cmd.act) {
    case 'pause':
      if (self) return { text: '要暫停自己，直接傳「暫停」。' };
      if (admin) return { text: name + '是管理員，不能暫停。要先「取消管理員 ' + u.name + '」。' };
      if (u.status === 'paused') return { text: name + '已經是暫停狀態了。' };
      updateUser_(id, { status: 'paused', pausedAt: new Date().toISOString(), pausedBy: ctx.userId });
      return { text: '⏸ 已暫停' + name + '，資料保留。\n對方傳訊息會看到「暫停中」，要由管理員「恢復 ' + u.name + '」。' };
    case 'resume':
      if (u.status !== 'paused') return { text: name + '沒有暫停，不需要恢復。' };
      updateUser_(id, { status: 'active', pausedAt: null, pausedBy: null });
      return { text: '▶️ 已恢復' + name + '。' };
    case 'remove':
      if (self) return { text: '要刪除自己的資料，請傳「刪除我的資料」。' };
      if (admin) return { text: name + '是管理員，不能移除。要先「取消管理員 ' + u.name + '」。' };
      if (!cmd.confirmed) {
        return {
          text: '確定要移除' + name + '嗎？\n' +
            '• 會取消開通，對方之後傳訊息會看到「請輸入邀請碼」\n' +
            '• Notion 裡的資料會保留；要刪除請到 Notion 手動處理',
          confirm: { cmd: { type: 'admin', act: 'remove', target: id, text: cmd.text }, date: date },
        };
      }
      deleteUserState_(id);
      return { text: '🚫 已移除' + name + '，Notion 資料保留。' };
    case 'setAdmin':
      if (admin) return { text: name + '已經是管理員了。' };
      updateUser_(id, { role: 'admin' });
      return { text: '👑 已把' + name + '設為管理員。\n管理員可以邀請、管理使用者，但看不到任何人的健康紀錄。' };
    case 'unsetAdmin':
      if (fixedAdminIds_().indexOf(id) >= 0) return { text: name + '列在指令碼屬性 ADMIN_USER_IDS，永遠是管理員，Bot 指令改不掉。' };
      if (!admin) return { text: name + '本來就不是管理員。' };
      if (!otherAdminCount_(id)) return { text: '⚠️ ' + name + '是最後一位管理員，不能取消。請先設定另一位管理員。' };
      updateUser_(id, { role: 'member' });
      return { text: '已取消' + name + '的管理員。' };
    default:
      return { text: '🤔 看不懂「' + cmd.text + '」' };
  }
}

/**
 * 找出指令要作用的使用者：按鈕帶 target（User ID），文字指令用名字（也可以直接打 User ID）。
 * 回傳 { id, user } 或 { reply }
 */
function resolveAdminTarget_(cmd) {
  if (cmd.target) {
    const u = getUser_(cmd.target);
    return u ? { id: cmd.target, user: u } : { reply: { text: '找不到這位使用者，可能已經被移除了。' } };
  }
  const users = listUsers_();
  let found = users.filter((u) => u.name === cmd.name || u.id === cmd.name);
  if (!found.length) found = users.filter((u) => u.name && u.name.indexOf(cmd.name) >= 0);
  if (!found.length) return { reply: { text: '找不到「' + cmd.name + '」。傳「使用者列表」可以看所有人的名字。' } };
  if (found.length > 1) {
    return {
      reply: {
        text: '有 ' + found.length + ' 位符合「' + cmd.name + '」，要哪一位？',
        quick: found.slice(0, 13).map((u) => qrPost_(
          (u.name || '?') + '（' + isoShortDate_(u.createdAt) + ' 開通）',
          { type: 'admin', act: cmd.act, target: u.id },
          cmd.text
        )),
      },
    };
  }
  return { id: found[0].id, user: found[0] };
}

function userListCommand_() {
  const users = listUsers_();
  if (!users.length) return { text: '還沒有任何使用者。' };
  const lines = ['👥 使用者（' + users.length + ' 位）'];
  users.forEach((u, i) => {
    lines.push((i + 1) + '. ' + (u.name || '（沒有名字）') + (isAdmin_(u.id, u) ? ' 👑' : '') +
      '｜' + (u.status === 'paused' ? '⏸ 暫停中' : '✅ 使用中') +
      '｜' + isoShortDate_(u.createdAt) + ' 開通' +
      '｜最後使用 ' + (u.lastActiveAt ? shortDate_(u.lastActiveAt) : '—'));
  });
  lines.push('', '👑 = 管理員。管理員看不到任何人的健康紀錄，只有 Notion 擁有者看得到。');
  return { text: lines.join('\n') };
}

function inviteListCommand_() {
  purgeExpiredInvites_();
  const props = getProps_();
  const list = props.getKeys()
    .filter((k) => k.indexOf(INVITE_PREFIX_) === 0)
    .map((k) => Object.assign({ code: k.slice(INVITE_PREFIX_.length) }, getInvite_(k.slice(INVITE_PREFIX_.length))))
    .filter((x) => x.expiresAt)
    .sort((a, b) => a.expiresAt - b.expiresAt);
  if (!list.length) return { text: '目前沒有有效的邀請碼。傳「邀請 名字」產生一組。' };
  const lines = ['🎟 有效的邀請碼（' + list.length + ' 組）'];
  list.forEach((x) => {
    const inviter = getUser_(x.createdBy);
    const until = shortDate_(Utilities.formatDate(new Date(x.expiresAt), CONFIG.TZ, 'yyyy-MM-dd')) + ' ' +
      Utilities.formatDate(new Date(x.expiresAt), CONFIG.TZ, 'HH:mm');
    lines.push(x.code + '｜' + (x.name ? '給「' + x.name + '」' : '用對方的 LINE 名稱') +
      (x.sharedFood ? '｜共用食物庫' : '') +
      '｜到 ' + until +
      '｜' + (inviter && inviter.name ? inviter.name : '?') + ' 發的');
  });
  return { text: lines.join('\n'), quick: list.slice(0, 13).map((x) => qr_('❌ ' + x.code, '取消邀請 ' + x.code)) };
}

function cancelInviteCommand_(code) {
  if (!getInvite_(code)) return { text: '找不到有效的邀請碼「' + code + '」，可能已經過期或用掉了。' };
  getProps_().deleteProperty(INVITE_PREFIX_ + code);
  return { text: '❌ 已作廢邀請碼 ' + code + '。' };
}
