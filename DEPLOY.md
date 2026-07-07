# 部署說明：Apps Script 後端 + 帳密登入

改版重點：前端不再持有任何金鑰。改由一支 Google Apps Script（以你的身分執行）
代理 Google Sheets 與 ECOUNT，前端只用「帳號＋密碼」登入。

```
瀏覽器（github.io）──帳密登入──▶ Apps Script Web App（持有金鑰）──▶ Google Sheets / ECOUNT
        ▲  存 token（30 天）
```

---

## A. 建立後端（Apps Script）

1. 用**試算表擁有者**的 Google 帳號到 https://script.google.com → 「新增專案」。
2. 把 `backend/Code.gs` 的內容貼進預設的 `程式碼.gs`，覆蓋掉原本內容。
3. 顯示資訊清單檔：左側「專案設定（齒輪）」→ 勾選
   **「在編輯器中顯示『appsscript.json』資訊清單檔案」**。
4. 回到編輯器，打開 `appsscript.json`，貼上 `backend/appsscript.json` 的內容、存檔。
5. 在編輯器上方函式選單選 **`setup`** → 按「執行」。第一次會跳授權，
   選你的帳號 →「進階」→「前往（不安全）」→ 允許（這是你自己的腳本）。

## B. 設定帳號密碼與 ECOUNT 金鑰

執行 `setup()` 後，到「專案設定 → 指令碼屬性」會看到這些屬性，點編輯：

| 屬性 | 說明 |
|---|---|
| `ACCOUNTS` | 多個具名帳號的 JSON，例如 `{"eric":"密碼1","amy":"密碼2"}` |
| `ECOUNT_KEY` | **重新產生後**的 ECOUNT API 金鑰（舊的已外洩，務必換掉） |
| `ECOUNT_COM` / `ECOUNT_USER` / `ECOUNT_HOST` / `ECOUNT_ZONE` | ECOUNT 連線參數 |
| `TOKEN_SECRET` | token 簽章密鑰（自動產生，不用動；換掉會讓大家需重新登入） |

> 要新增/移除使用者或改密碼，直接編輯 `ACCOUNTS` 這個屬性即可，不用改程式。

## C. 部署成 Web App

1. 編輯器右上「部署」→「新增部署作業」→ 類型選 **「網頁應用程式」**。
2. 設定：
   - **執行身分**：「我（你的帳號）」
   - **誰可以存取**：**「任何人」**（這樣 github.io 才能匿名呼叫；安全由我們的帳密把關）
3. 「部署」→ 複製產生的 **網頁應用程式 URL**（結尾是 `/exec`）。

> 之後每次改 `Code.gs`，要到「部署 → 管理部署作業 → 編輯（鉛筆）→ 版本選『新版本』→ 部署」
> 才會生效（URL 不變）。

## D. 接上前端

1. 編輯 `app.js` 第一行的 `BACKEND_URL`，換成步驟 C 複製的 `/exec` 網址：
   ```js
   const BACKEND_URL = 'https://script.google.com/macros/s/AKfyc.../exec';
   ```
2. commit 並推到 GitHub，GitHub Pages 會自動重新部署（見 `.github/workflows/pages.yml`）。

## E. 驗證

- 打開任一頁（例如 `index.html`）→ 應跳出登入框 → 輸入剛設定的帳密 → 資料載入。
- 登入狀態存在該瀏覽器 30 天；右下角有「登出」鈕。
- 換另一台裝置／另一個人 → 各自登入一次即可（多裝置/多人）。

---

## 安全備註

- ✅ Google 私鑰、ECOUNT 金鑰都已移出前端，不再出現在公開網站。
- ⚠️ 仍請**重新產生 ECOUNT API 金鑰**（舊的曾公開在 GitHub 上）。
- ⚠️ 原本根目錄的 `env.sa`、`sa_key.json` 已不再被前端使用，且已被 `.gitignore` 忽略；
  確認用不到後可刪除本機檔案。
- `ACCOUNTS` 內的密碼以明文存在「指令碼屬性」，僅本專案擁有者可見；
  若要更嚴謹可改為雜湊比對（需要時可再加）。
