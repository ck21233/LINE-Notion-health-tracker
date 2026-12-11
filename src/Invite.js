/**
 * 邀請碼開通（規格二第 2 節）。
 *
 * 管理員傳「邀請 媽媽」產生邀請碼 → 對方加好友後輸入邀請碼 → 看完告知內容按「同意並開通」
 * → 在管理員的 Notion 建立「媽媽 的健康紀錄」頁面和三個資料庫，寫入 user:<ID>。
 *
 * 指令碼屬性：
 *   invite:<碼>         { name, createdBy, createdAt, expiresAt, sharedFood, claimedBy, claimedAt }
 *   USERS_PARENT_PAGE   新使用者的資料建在這個 Notion 頁面底下（必填，要在「連線」加入 integration）
 *   DATA_OWNER_NAME     Notion 擁有者的名字，開通前告知「○○看得到你的紀錄」（選填）
 *   BOT_BASIC_ID        Bot 的 Basic ID，例如 @123abcde，用來產生加好友連結（選填）
 *   SETUP_GUIDE_URL     自己部署的教學網址（選填）
 */

const INVITE_PREFIX_ = 'invite:';
// 按下「同意」後，這組邀請碼保留給這個人幾分鐘（建立資料庫中），避免重複建立
const INVITE_CLAIM_MINUTES_ = 5;

// ---------- 邀請碼 ----------

/** 隨機字串：用 UUID 的隨機位元組，拒絕取樣避免分布不均（邀請碼、匯出連結代碼共用） */
function randomString_(chars, length) {
  const limit = 256 - (256 % chars.length);
  let out = '';
  while (out.length < length) {
    const hex = Utilities.getUuid().replace(/-/g, '');
    for (let i = 0; i < 16 && out.length < length; i++) {
      if (i === 6 || i === 8) continue; // UUID 的版本與變體位元組不是隨機的
      const b = parseInt(hex.substr(i * 2, 2), 16);
      if (b < limit) out += chars[b % chars.length];
    }
  }
  return out;
}

function newInviteCode_() {
  return randomString_(CONFIG.INVITE_CHARS, CONFIG.INVITE_LENGTH);
}

/** 使用者輸入的文字看起來像邀請碼就回傳正規化的碼（大寫、去空白），否則回傳 null */
function normalizeInviteCode_(text) {
  const s = String(text)
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[\s\-－]/g, '')
    .toUpperCase();
  return new RegExp('^[A-Z0-9]{' + CONFIG.INVITE_LENGTH + '}$').test(s) ? s : null;
}

/** 還有效的邀請；過期的順便刪掉 */
function getInvite_(code) {
  const raw = getProps_().getProperty(INVITE_PREFIX_ + code);
  if (!raw) return null;
  const inv = JSON.parse(raw);
  if (!(inv.expiresAt > Date.now())) {
    getProps_().deleteProperty(INVITE_PREFIX_ + code);
    return null;
  }
  return inv;
}

function saveInvite_(code, inv) {
  getProps_().setProperty(INVITE_PREFIX_ + code, JSON.stringify(inv));
}

function purgeExpiredInvites_() {
  getProps_().getKeys()
    .filter((k) => k.indexOf(INVITE_PREFIX_) === 0)
    .forEach((k) => getInvite_(k.slice(INVITE_PREFIX_.length)));
}

function addFriendUrl_() {
  const id = String(getProps_().getProperty('BOT_BASIC_ID') || '').trim();
  if (!id) return '';
  return 'https://line.me/R/ti/p/' + encodeURIComponent(id.charAt(0) === '@' ? id : '@' + id);
}

function dataOwnerName_() {
  return String(getProps_().getProperty('DATA_OWNER_NAME') || '').trim() || 'Bot 管理員';
}

/** 管理員指令「邀請 [名字] [共用食物庫]」 */
function inviteCommand_(ctx, cmd) {
  const props = getProps_();
  const parent = normalizeNotionId_(props.getProperty('USERS_PARENT_PAGE'));
  if (!parent) {
    return { text: '⚠️ 還不能邀請：請先在指令碼屬性新增 USERS_PARENT_PAGE，填一個 Notion 頁面網址（新使用者的資料會建在它底下），並在那個頁面的「⋯ → 連線」加入 integration。' };
  }
  try {
    notionFetch_(props.getProperty('NOTION_TOKEN'), 'get', '/pages/' + parent);
  } catch (e) {
    return { text: '⚠️ 讀不到 USERS_PARENT_PAGE 那個 Notion 頁面：' + e.message + '\n請確認網址正確，並在頁面的「⋯ → 連線」加入 integration。' };
  }
  if (cmd.sharedFood && (ctx.user.notionToken || !ctx.foodDb)) {
    return { text: '⚠️ 你的食物庫不在這個 Bot 的 Notion 裡，沒辦法共用。請改傳「邀請' + (cmd.name ? ' ' + cmd.name : '') + '」' };
  }

  purgeExpiredInvites_();
  let code;
  do {
    code = newInviteCode_();
  } while (props.getProperty(INVITE_PREFIX_ + code));
  const expiresAt = Date.now() + CONFIG.INVITE_HOURS * 3600000;
  saveInvite_(code, {
    name: cmd.name || '',
    createdBy: ctx.userId,
    createdAt: new Date().toISOString(),
    expiresAt: expiresAt,
    sharedFood: !!cmd.sharedFood,
  });

  const until = shortDate_(Utilities.formatDate(new Date(expiresAt), CONFIG.TZ, 'yyyy-MM-dd')) + ' ' +
    Utilities.formatDate(new Date(expiresAt), CONFIG.TZ, 'HH:mm');
  const info = [
    '🎟 邀請碼：' + code,
    '（' + CONFIG.INVITE_HOURS + ' 小時內有效，到 ' + until + '，只能用一次）',
    cmd.name ? '給「' + cmd.name + '」用' : '開通時會用對方的 LINE 名稱',
  ];
  if (cmd.sharedFood) info.push('📚 對方會和你共用食物庫');

  const url = addFriendUrl_();
  const forward = url
    ? '請先加這個健康紀錄 Bot 好友：\n' + url + '\n加好友後輸入邀請碼：' + code
    : '請加健康紀錄 Bot 好友，然後輸入邀請碼：' + code;
  if (!url) info.push('（在指令碼屬性填 BOT_BASIC_ID，轉傳訊息就會附上加好友連結）');
  info.push('', '把下一則訊息轉傳給對方 👇');
  return { text: info.join('\n'), messages: [textMsg_(forward)] };
}

// ---------- 還沒開通的人 ----------

function greetingText_() {
  return '👋 你好！請輸入管理員給你的 ' + CONFIG.INVITE_LENGTH + ' 碼邀請碼。\n\n' +
    (getProps_().getProperty('SETUP_GUIDE_URL')
      ? '沒有邀請碼？可以自己架一個：\n' + getProps_().getProperty('SETUP_GUIDE_URL')
      : '沒有邀請碼？請向 Bot 管理員要一組。');
}

function selfHostText_() {
  const url = getProps_().getProperty('SETUP_GUIDE_URL');
  return '🔧 自己架一個，資料就只存在你自己的 Notion，別人看不到。\n' +
    (url ? '教學在這裡：\n' + url : '請向 Bot 管理員要部署教學的連結。') +
    '\n\n邀請碼在期限內還能用，改變心意可以再輸入一次。';
}

/** 處理還沒開通的人傳來的事件，回傳要回覆的 LINE 訊息 */
function handleStranger_(ev) {
  const userId = ev.source.userId;
  if (ev.type === 'follow') return [textMsg_(greetingText_())];
  if (ev.type === 'postback') {
    let d = null;
    try {
      d = JSON.parse(ev.postback && ev.postback.data);
    } catch (e) {
      d = null;
    }
    if (d && d.type === 'join' && typeof d.code === 'string') return joinWithInvite_(userId, d.code);
    if (d && d.type === 'selfHost') return [textMsg_(selfHostText_())];
    return [textMsg_(greetingText_())];
  }
  if (ev.type !== 'message') return [];
  if (ev.message.type !== 'text') return [textMsg_(greetingText_())];
  const text = ev.message.text.trim();
  // 只有自己問的時候才回 User ID，不主動告訴陌生人
  if (/^(我的id|id|whoami)$/i.test(text)) return [textMsg_('你的 LINE User ID：\n' + userId)];
  const code = normalizeInviteCode_(text);
  if (!code) return [textMsg_(greetingText_())];
  return checkInviteCode_(userId, code);
}

// ---------- 打錯次數限制 ----------

function inviteFails_(userId) {
  const raw = CacheService.getScriptCache().get('invitefail:' + userId);
  if (!raw) return { count: 0 };
  const f = JSON.parse(raw);
  return f.expiresAt > Date.now() ? f : { count: 0 };
}

/** 記一次打錯，回傳累計次數；達到上限時從現在起鎖 1 小時 */
function addInviteFail_(userId) {
  const f = inviteFails_(userId);
  const count = f.count + 1;
  const expiresAt = count >= CONFIG.INVITE_MAX_TRIES || !f.expiresAt ? Date.now() + 3600000 : f.expiresAt;
  const ttl = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
  CacheService.getScriptCache().put('invitefail:' + userId, JSON.stringify({ count: count, expiresAt: expiresAt }), ttl);
  return count;
}

function checkInviteCode_(userId, code) {
  if (inviteFails_(userId).count >= CONFIG.INVITE_MAX_TRIES) {
    return [textMsg_('🔒 邀請碼打錯太多次了，請 1 小時後再試。')];
  }
  const inv = getInvite_(code);
  if (!inv) {
    const left = CONFIG.INVITE_MAX_TRIES - addInviteFail_(userId);
    return [textMsg_('🤔 邀請碼不對，或已經過期、用過了。\n' +
      (left > 0 ? '還可以再試 ' + left + ' 次。請向管理員確認，或重新要一組。' : '🔒 打錯太多次了，請 1 小時後再試。'))];
  }
  return [consentMsg_(code, inv)];
}

/** 開通前的告知與同意 */
function consentMsg_(code, inv) {
  const owner = dataOwnerName_();
  const lines = [
    '📋 開通前請先看一下：',
    '',
    '• 你的飲食、體重等健康紀錄會存在' + owner + '的 Notion',
    '• ' + owner + '看得到你的紀錄',
    '• 你隨時可以傳「匯出」拿走自己的資料，或傳「刪除我的資料」全部刪除',
    '• 不想讓管理員看到？可以照教學自己架一個，資料就只有你自己看得到',
  ];
  if (inv.sharedFood) lines.push('• 食物庫是和' + owner + '共用的，你新增的食物大家都看得到（飲食紀錄還是分開的）');
  return textMsg_(lines.join('\n'), [
    qrPost_('✅ 同意並開通', { type: 'join', code: code }, '同意並開通'),
    qrPost_('🔧 我想自己架', { type: 'selfHost' }, '我想自己架'),
  ]);
}

// ---------- 同意並開通 ----------

function withScriptLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function joinWithInvite_(userId, code) {
  if (getUser_(userId)) return [textMsg_('✅ 你已經開通了，直接開始記錄吧！', defaultQuick_())];

  // 先在鎖裡「佔住」這組邀請碼，再慢慢建立資料庫（建立要好幾秒，不能一直鎖著）
  const claim = withScriptLock_(() => {
    const inv = getInvite_(code);
    if (!inv) return { error: '🤔 這組邀請碼已經過期或用過了，請向管理員重新要一組。' };
    if (inv.claimedBy && inv.claimedAt > Date.now() - INVITE_CLAIM_MINUTES_ * 60000) {
      return { error: inv.claimedBy === userId ? '⏳ 正在幫你開通，請稍等一下…' : '🤔 這組邀請碼已經有人在使用了，請向管理員重新要一組。' };
    }
    inv.claimedBy = userId;
    inv.claimedAt = Date.now();
    saveInvite_(code, inv);
    return { inv: inv };
  });
  if (claim.error) return [textMsg_(claim.error)];
  const inv = claim.inv;

  lineLoading_(userId, 30);
  const props = getProps_();
  const token = props.getProperty('NOTION_TOKEN');
  let pageId = null;
  let name = '';
  try {
    const parent = normalizeNotionId_(props.getProperty('USERS_PARENT_PAGE'));
    if (!parent) throw new Error('管理員還沒設定 USERS_PARENT_PAGE');
    if (!token) throw new Error('缺少 NOTION_TOKEN');
    name = inv.name || lineDisplayName_(userId) || '新朋友';
    const inviter = getUser_(inv.createdBy);
    const sharedFoodDb = inv.sharedFood && inviter && !inviter.notionToken ? normalizeNotionId_(inviter.food) : '';

    const page = notionFetch_(token, 'post', '/pages', {
      parent: { type: 'page_id', page_id: parent },
      properties: { title: { title: [{ type: 'text', text: { content: name + ' 的健康紀錄' } }] } },
    });
    pageId = page.id;
    const dbs = createHealthDatabases_(token, pageId, { foodDb: sharedFoodDb });

    const now = new Date().toISOString();
    withScriptLock_(() => {
      saveUser_(userId, {
        name: name,
        role: 'member',
        status: 'active',
        daily: dbs.daily,
        meal: dbs.meal,
        food: dbs.food,
        page: normalizeNotionId_(pageId),
        sharedFood: !!sharedFoodDb,
        createdAt: now,
        consentAt: now,
        invitedBy: inv.createdBy,
        lastActiveAt: logicalDate_(0),
      });
      props.deleteProperty(INVITE_PREFIX_ + code);
    });
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    // 建到一半的頁面封存起來（裡面的資料庫會一起進垃圾桶），邀請碼釋放給下一次
    if (pageId) {
      try {
        notionFetch_(token, 'patch', '/pages/' + pageId, { archived: true });
      } catch (e) {
        console.error(e);
      }
    }
    withScriptLock_(() => {
      const cur = getInvite_(code);
      if (cur && cur.claimedBy === userId) {
        delete cur.claimedBy;
        delete cur.claimedAt;
        saveInvite_(code, cur);
      }
    });
    return [textMsg_('⚠️ 開通失敗了（' + (err && err.message ? err.message : err) + '）\n邀請碼還能用，請再按一次「同意並開通」。', [
      qrPost_('✅ 同意並開通', { type: 'join', code: code }, '同意並開通'),
    ])];
  }

  return [textMsg_(
    '🎉 開通完成，' + name + '！先試試這 3 句：\n' +
    '早餐 茶葉蛋 70/6/5/1\n' +
    '體重 65\n' +
    '今天\n\n' +
    '第一次吃的食物要附上「熱量/蛋白質/脂肪/碳水」，之後只要打「早餐 茶葉蛋」就好。\n' +
    '傳「說明」可以看所有指令。',
    [qr_('早餐 茶葉蛋', '早餐 茶葉蛋 70/6/5/1'), qr_('體重 65', '體重 65'), qr_('📋 今天', '今天'), qr_('❓ 說明', '說明')]
  )];
}
