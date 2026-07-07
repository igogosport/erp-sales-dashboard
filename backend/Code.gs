/**
 * ERP Sales Dashboard — backend (Google Apps Script Web App)
 *
 * 取代原本「在瀏覽器裡用 Service Account 私鑰簽 JWT」的做法：
 *   - 私鑰 / ECOUNT 金鑰都留在伺服器（這支腳本以擁有者身分執行）
 *   - 前端只用「帳號 + 密碼」登入，拿到一個有簽章、會過期的 token
 *   - 所有 Google Sheets 讀取與 ECOUNT 成本查詢都由這支腳本代理
 *
 * 部署方式請見 DEPLOY.md。第一次請先在編輯器執行一次 setup()。
 */

/* ───────────── 進入點 ───────────── */
function doPost(e) { return handle(e); }
function doGet(e)  { return handle(e); } // 提供健康檢查 / 簡單測試

function handle(e) {
  try {
    var body = {};
    if (e && e.postData && e.postData.contents) {
      body = JSON.parse(e.postData.contents);
    } else if (e && e.parameter && e.parameter.action) {
      body = e.parameter;
    }
    var action = body.action || 'ping';

    if (action === 'ping')  return out({ ok: true, time: new Date().toISOString() });
    if (action === 'login') return out(doLogin(body.username, body.password));

    // 以下動作都需要有效 token
    var user = verifyToken(body.token);
    if (!user) return out({ error: '登入已過期，請重新登入', code: 'AUTH' });

    if (action === 'proxy')  return out(proxyGoogle(body.url));
    if (action === 'ecount') return out({ costs: ecountCosts() });

    return out({ error: '未知動作：' + action });
  } catch (err) {
    return out({ error: String(err && err.message ? err.message : err) });
  }
}

function out(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ───────────── 設定（第一次執行一次） ───────────── */
// 執行後請到「專案設定 → 指令碼屬性」修改帳號密碼與 ECOUNT 金鑰，
// 或直接改下面的值再重跑一次 setup()。
function setup() {
  var props = PropertiesService.getScriptProperties();
  // 只在「尚未設定」時才寫入預設值，重跑 setup() 不會蓋掉你改過的帳密/金鑰
  function init(key, val) { if (props.getProperty(key) == null) props.setProperty(key, val); }

  // token 簽章用的秘密（只產生一次，換掉會讓所有人需重新登入）
  init('TOKEN_SECRET', Utilities.getUuid() + Utilities.getUuid());

  // 多個具名帳號：{ "帳號": "密碼" }。只有本專案擁有者看得到這些屬性。
  init('ACCOUNTS', JSON.stringify({ 'eric': '請到指令碼屬性改成真正的密碼' }));

  // 服務帳戶（讀 Google Sheets 用）。SA_PRIVATE_KEY 請到指令碼屬性貼上 env.sa 的私鑰。
  init('SA_CLIENT_EMAIL', 'igogosport-sheets@igogosport-erp.iam.gserviceaccount.com');
  init('SA_PRIVATE_KEY',  '請到指令碼屬性貼上私鑰(含\\n)');

  // ECOUNT ERP（請填「重新產生後」的新金鑰，不要再用外洩那把）
  init('ECOUNT_HOST', 'oapiib.ecount.com');
  init('ECOUNT_COM',  '703642');
  init('ECOUNT_USER', 'ERIC');
  init('ECOUNT_KEY',  '請改成新的ECOUNT_API金鑰');
  init('ECOUNT_ZONE', 'ib');

  Logger.log('setup 完成。請到「專案設定 → 指令碼屬性」把 ACCOUNTS 與 ECOUNT_KEY 改成真正的值。');
}

function prop(k, d) {
  var v = PropertiesService.getScriptProperties().getProperty(k);
  return v == null ? d : v;
}
function getSecret() { return prop('TOKEN_SECRET', 'INSECURE_DEFAULT_請執行setup'); }
function getAccounts() {
  try { return JSON.parse(prop('ACCOUNTS', '{}')); } catch (e) { return {}; }
}

/* ───────────── 登入 / Token ───────────── */
function doLogin(username, password) {
  if (!username || !password) return { error: '請輸入帳號與密碼' };
  var acc = getAccounts();
  if (Object.prototype.hasOwnProperty.call(acc, username) &&
      String(acc[username]) === String(password)) {
    return { token: makeToken(username), user: username };
  }
  return { error: '帳號或密碼錯誤' };
}

var TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 天

function sign(data) {
  var raw = Utilities.computeHmacSha256Signature(data, getSecret());
  return Utilities.base64EncodeWebSafe(raw);
}
function makeToken(user) {
  var payload = Utilities.base64EncodeWebSafe(
    JSON.stringify({ u: user, exp: Date.now() + TOKEN_TTL_MS })
  );
  return payload + '.' + sign(payload);
}
function verifyToken(token) {
  if (!token || token.indexOf('.') < 0) return null;
  var parts = token.split('.');
  if (parts.length !== 2) return null;
  if (sign(parts[0]) !== parts[1]) return null; // 簽章不符
  try {
    var json = Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString();
    var payload = JSON.parse(json);
    if (!payload || Date.now() > payload.exp) return null;
    return payload.u;
  } catch (e) {
    return null;
  }
}

/* ───────────── 代理 Google Sheets ─────────────
 * 前端照舊送完整的 Google Sheets REST 網址，後端用「服務帳戶」的
 * token 去抓，回傳與 Google 一模一樣的 JSON（前端解析不用改）。
 * 用服務帳戶（非使用者 OAuth）→ 不需要同意畫面、不會被敏感權限封鎖。
 */
function proxyGoogle(url) {
  if (!url || url.indexOf('https://sheets.googleapis.com/') !== 0) {
    return { error: '不允許的網址' };
  }
  var token = getSaToken();
  var res = UrlFetchApp.fetch(url, {
    headers: { Authorization: 'Bearer ' + token },
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  var text = res.getContentText();
  if (code >= 400) return { error: 'Sheets API ' + code, detail: text };
  return JSON.parse(text);
}

/* 以服務帳戶私鑰簽 JWT 換 access token（快取 50 分鐘） */
function b64urlBytes(bytes) {
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, '');
}
function b64urlStr(str) {
  return Utilities.base64EncodeWebSafe(Utilities.newBlob(str).getBytes()).replace(/=+$/, '');
}
function getSaToken() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('sa_token');
  if (hit) return hit;

  var email = prop('SA_CLIENT_EMAIL', '');
  var key = String(prop('SA_PRIVATE_KEY', '')).replace(/\\n/g, '\n');
  if (!email || key.indexOf('PRIVATE KEY') < 0) {
    throw new Error('服務帳戶未設定（SA_CLIENT_EMAIL / SA_PRIVATE_KEY）');
  }
  var now = Math.floor(Date.now() / 1000);
  var header = b64urlStr(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  var claim = b64urlStr(JSON.stringify({
    iss: email,
    scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  }));
  var signatureInput = header + '.' + claim;
  var sig = Utilities.computeRsaSha256Signature(signatureInput, key);
  var jwt = signatureInput + '.' + b64urlBytes(sig);

  var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
    method: 'post',
    payload: {
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt
    },
    muteHttpExceptions: true
  });
  var data = JSON.parse(res.getContentText() || '{}');
  if (!data.access_token) {
    throw new Error('取得服務帳戶 token 失敗：' + res.getContentText());
  }
  cache.put('sa_token', data.access_token, 3000);
  return data.access_token;
}

/* ───────────── 代理 ECOUNT 成本查詢 ───────────── */
function ecountCosts() {
  var host = prop('ECOUNT_HOST', 'oapiib.ecount.com');
  var login = UrlFetchApp.fetch('https://' + host + '/OAPI/V2/OAPILogin', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({
      COM_CODE:     prop('ECOUNT_COM', ''),
      USER_ID:      prop('ECOUNT_USER', ''),
      API_CERT_KEY: prop('ECOUNT_KEY', ''),
      LAN_TYPE:     'zh-TW',
      ZONE:         prop('ECOUNT_ZONE', 'ib')
    }),
    muteHttpExceptions: true
  });
  var ld = JSON.parse(login.getContentText() || '{}');
  var sid = (ld.Data && ld.Data.Datas && ld.Data.Datas.SESSION_ID) ||
            (ld.Data && ld.Data.SESSION_ID);
  if (!sid) return {};

  var prodRes = UrlFetchApp.fetch(
    'https://' + host + '/OAPI/V2/InventoryBasic/GetBasicProductsList?SESSION_ID=' + sid, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ FROM_PROD_CD: 'A00000000', TO_PROD_CD: 'Z99999999' }),
    muteHttpExceptions: true
  });
  var pd = JSON.parse(prodRes.getContentText() || '{}');
  var items = (pd.Data && pd.Data.Result) || [];
  var map = {};
  items.forEach(function (x) {
    var c = parseFloat(x.IN_PRICE || 0);
    if (x.PROD_CD && c > 0) map[x.PROD_CD] = c;
  });
  return map;
}
