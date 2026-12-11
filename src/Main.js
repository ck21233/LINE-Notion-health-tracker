/**
 * Webhook 進入點。
 *
 * 注意：Apps Script 讀不到 HTTP header，所以無法驗證 LINE 的 X-Line-Signature。
 * 這裡用兩層保護取代：
 *   1. Webhook 網址加上 ?key=秘密字串（指令碼屬性 WEBHOOK_KEY），不對就忽略
 *   2. 只有已開通（指令碼屬性 user:<ID>）的 LINE 使用者能讀寫 Notion
 */

function doPost(e) {
  try {
    const key = getProps_().getProperty('WEBHOOK_KEY');
    if (key && (!e || !e.parameter || e.parameter.key !== key)) {
      console.warn('WEBHOOK_KEY 不符，忽略請求');
      return ContentService.createTextOutput('OK');
    }
    const body = JSON.parse(e.postData.contents);
    (body.events || []).forEach(handleEvent_);
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
  }
  return ContentService.createTextOutput('OK');
}

function doGet(e) {
  const p = (e && e.parameter) || {};
  // 匯出的下載連結：?export=<代碼>&file=meals（Export.js）
  if (p.export) return exportDownload_(p.export, p.file);
  return ContentService.createTextOutput('LINE 健康紀錄 Bot 運作中');
}

function handleEvent_(ev) {
  // 避免 LINE 重送時重複記錄
  if (ev.webhookEventId) {
    const cache = CacheService.getScriptCache();
    if (cache.get('ev_' + ev.webhookEventId)) return;
    cache.put('ev_' + ev.webhookEventId, '1', 600);
  }
  if (!ev.source || ev.source.type !== 'user') return; // 只處理一對一聊天
  const userId = ev.source.userId;

  try {
    const ctx = getUserCtx_(userId);
    if (!ctx) {
      // 還沒開通：輸入邀請碼、同意並開通（Invite.js）
      lineReply_(ev.replyToken, handleStranger_(ev));
      return;
    }

    touchUser_(userId, ctx.user);

    if (ev.type === 'follow') {
      lineReply_(ev.replyToken, [textMsg_('👋 歡迎' + (ctx.name ? '，' + ctx.name : '') + '！\n\n' + HELP_TEXT, defaultQuick_())]);
      return;
    }
    if (ev.type === 'postback') {
      lineReply_(ev.replyToken, handlePostback_(ctx, ev.postback && ev.postback.data));
      return;
    }
    if (ev.type === 'message' && ev.message.type === 'text') {
      lineReply_(ev.replyToken, handleText_(ctx, ev.message.text));
      return;
    }
    if (ev.type === 'message') {
      lineReply_(ev.replyToken, [textMsg_('目前只看得懂文字訊息喔！傳「說明」看看可以做什麼。', defaultQuick_())]);
    }
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    if (ev.replyToken) {
      lineReply_(ev.replyToken, [textMsg_('⚠️ 發生錯誤：' + (err && err.message ? err.message : err))]);
    }
  }
}
