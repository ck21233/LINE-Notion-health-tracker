# 分享給家人朋友

這個 Bot 支援多人使用：每個人用自己的 LINE 帳號，資料寫進各自的三個 Notion 資料庫，目標設定和撤銷紀錄也是分開的。
LINE 的回覆訊息不計費，Notion API 和 Apps Script 也免費，所以多幾個人用不會多花錢。

## 推薦：邀請碼（不用碰任何設定）

第一次要先在指令碼屬性設定（之後就不用再動）：

| 屬性 | 值 |
|---|---|
| `USERS_PARENT_PAGE` | 一個 Notion 頁面網址，例如「家人的健康紀錄」。新使用者的資料會建在它底下。記得在頁面的「⋯ → 連線」加入你的 integration |
| `DATA_OWNER_NAME` | 你的名字。開通前會告訴對方「健康紀錄會存在○○的 Notion，○○看得到」 |
| `BOT_BASIC_ID`（選填） | Bot 的 Basic ID（LINE Developers 的 Messaging API 分頁，`@` 開頭），轉傳訊息會附上加好友連結 |
| `SETUP_GUIDE_URL`（選填） | 自己部署的教學網址。對方不想讓你看到資料、想自己架的時候會收到這個連結 |

之後每次邀請：

1. 傳 `邀請 媽媽` 給 Bot（只有管理員可以用），Bot 回一組 6 碼邀請碼和一段要轉傳的訊息
   - 想讓對方和你共用食物庫：`邀請 媽媽 共用食物庫`
   - 名字可以省略，會改用對方的 LINE 名稱
2. 把那段訊息轉傳給對方。對方加 Bot 好友後輸入邀請碼
3. Bot 會先告訴對方「資料存在誰的 Notion、誰看得到、怎麼匯出或刪除」，對方按「同意並開通」才會建立資料；也可以選「我想自己架」
4. 開通完成後，你的 Notion 頁面底下會多一個「媽媽 的健康紀錄」，裡面有三個資料庫

邀請碼 24 小時內有效、只能用一次；建立到一半失敗會自動清掉，對方再按一次就好。

---

以下是手動設定的方式，有三種：

| 方式 | 適合 | 對方要做的事 | 誰看得到資料 |
|---|---|---|---|
| **A. 共用你的 Bot，資料放你的 Notion** | 不熟電腦的家人 | 加 Bot 好友，把 ID 傳給你 | 你和對方 |
| **B. 共用你的 Bot，資料放對方的 Notion** | 有自己 Notion 的朋友 | 加好友、建 integration、把 token 給你 | 對方；你保管他的 token，技術上也能存取 |
| **C. 對方自己部署一份** | 會照教學操作的朋友 | 從 GitHub 下載，照 [SETUP.md](SETUP.md) 做一遍 | 只有對方 |

## A. 共用你的 Bot，資料放在你的 Notion

1. 請對方用 LINE 加你的 Bot 好友，Bot 會回覆他的 User ID（`U` 開頭），請他傳給你
2. 在你的 Notion 新增一個頁面，例如「媽媽的健康紀錄」，並在「⋯ → 連線」加入你的 integration
3. Apps Script → 專案設定 → 指令碼屬性，新增 `SETUP_PARENT_PAGE` = 這個頁面的網址
4. 編輯器選 `setupCreateDatabases` → 執行。執行紀錄會印出要新增的指令碼屬性，例如：

   ```
   屬性：user:換成對方的LINE_User_ID
   值：{"name":"（名字）","role":"member","status":"active","daily":"....","meal":"....","food":"...."}
   ```

5. 照著新增這個指令碼屬性：屬性名稱換成 `user:` 加對方的 User ID，`name` 填名字。一人一筆，不用和別人的設定合併

6. 刪掉 `SETUP_PARENT_PAGE`。對方傳「說明」就可以開始用了
7. 想讓對方也能在 Notion 看自己的資料：把那個頁面「分享」給對方的 Notion 帳號

> 想讓全家共用同一個「食物庫」？把每個人的 `food` 都填同一個食物庫 ID 即可。
>
> 還在用舊的 `USERS`（所有人寫在同一段 JSON）也沒關係，Bot 會自動拆成一人一筆，原本的內容改名成 `USERS_BACKUP_<日期>` 保留。

## B. 共用你的 Bot，資料放對方自己的 Notion

1. 對方照 [SETUP.md 第 1 步](SETUP.md#1-準備-notion) 在**他自己的** Notion 建 integration，並把 token 給你
2. 如果對方還沒有資料庫：
   - 請他建一個空白頁面並加入他的 integration，把頁面網址給你
   - 你暫時新增指令碼屬性 `SETUP_PARENT_PAGE`（他的頁面網址）和 `SETUP_NOTION_TOKEN`（他的 token），執行 `setupCreateDatabases`
3. 新增指令碼屬性 `user:朋友的User ID`，並多填 `notionToken`：

   ```json
   {"name": "阿明", "role": "member", "status": "active", "daily": "...", "meal": "...", "food": "...", "notionToken": "ntn_他的token"}
   ```

4. 刪掉 `SETUP_PARENT_PAGE`、`SETUP_NOTION_TOKEN`

## C. 對方自己部署一份

把 GitHub 網址給對方，照 [SETUP.md](SETUP.md) 從頭做。好處是完全獨立，壞處是對方要自己申請 LINE channel 和處理部署。

## 安全提醒

- 只有已開通（有 `user:<User ID>` 指令碼屬性）的人能讀寫 Notion；陌生人加 Bot 好友只會收到「尚未開通」和他自己的 ID
- Apps Script 無法驗證 LINE 的簽章，所以改用 Webhook 網址上的 `?key=` 擋掉偽造的請求。**不要把含 key 的 Webhook 網址貼到公開的地方**
- 圖表圖片存在你的 Google Drive，設定成「知道連結的人可檢視」（LINE 才抓得到），網址是隨機的，3 天後自動刪除
- 要移除某人：刪掉他的 `user:<User ID>` 指令碼屬性即可
