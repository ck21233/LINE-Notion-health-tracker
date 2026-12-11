/**
 * LINE Messaging API：回覆訊息、Quick Reply 按鈕、載入動畫。
 * 只使用 reply（回覆使用者傳來的訊息），不會主動推播，所以不會用到每月免費則數。
 */

function lineToken_() {
  const t = getProps_().getProperty('LINE_CHANNEL_ACCESS_TOKEN');
  if (!t) throw new Error('缺少指令碼屬性 LINE_CHANNEL_ACCESS_TOKEN');
  return t;
}

function lineApi_(path, body) {
  const res = UrlFetchApp.fetch('https://api.line.me' + path, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + lineToken_() },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  if (code >= 300) console.error('LINE API ' + path + ' ' + code + '：' + res.getContentText());
  return code;
}

function lineReply_(replyToken, messages) {
  if (!replyToken || !messages || !messages.length) return;
  lineApi_('/v2/bot/message/reply', { replyToken: replyToken, messages: messages.slice(0, 5) });
}

/** 顯示「輸入中」的載入動畫（畫圖表比較久時用） */
function lineLoading_(userId, seconds) {
  try {
    lineApi_('/v2/bot/chat/loading/start', { chatId: userId, loadingSeconds: seconds || 10 });
  } catch (e) {
    console.warn(e);
  }
}

/** 使用者的 LINE 顯示名稱；拿不到回傳空字串 */
function lineDisplayName_(userId) {
  try {
    const res = UrlFetchApp.fetch('https://api.line.me/v2/bot/profile/' + encodeURIComponent(userId), {
      headers: { Authorization: 'Bearer ' + lineToken_() },
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) return '';
    return String(JSON.parse(res.getContentText()).displayName || '').slice(0, 20);
  } catch (e) {
    console.warn(e);
    return '';
  }
}

function textMsg_(text, quickItems) {
  const msg = { type: 'text', text: String(text).slice(0, 4900) };
  if (quickItems && quickItems.length) msg.quickReply = { items: quickItems.slice(0, 13) };
  return msg;
}

function imageMsg_(url) {
  return { type: 'image', originalContentUrl: url, previewImageUrl: url };
}

/** Quick Reply：按下去等於使用者傳出這段文字 */
function qr_(label, text) {
  return { type: 'action', action: { type: 'message', label: String(label).slice(0, 20), text: String(text || label).slice(0, 300) } };
}

/** Quick Reply（postback）：按下去不會變成使用者的文字指令，聊天室只顯示 displayText */
function qrPost_(label, data, displayText) {
  return {
    type: 'action',
    action: { type: 'postback', label: String(label).slice(0, 20), data: postbackData_(data), displayText: String(displayText || label).slice(0, 300) },
  };
}

/** postback 的資料：指令物件轉成 JSON（LINE 限制 300 字元） */
function postbackData_(cmd) {
  const s = JSON.stringify(cmd);
  if (s.length > 300) throw new Error('postback 資料太長：' + s);
  return s;
}

function flexMsg_(altText, contents) {
  return { type: 'flex', altText: String(altText).slice(0, 400), contents: contents };
}

function defaultQuick_() {
  return [qr_('📋 今天', '今天'), qr_('📈 圖表', '圖表'), qr_('↩️ 撤銷', '撤銷'), qr_('🎯 目標', '目標'), qr_('❓ 說明', '說明')];
}
