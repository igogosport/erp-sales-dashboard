/* ─────────────────────────────────────────────────────────────
 * ERP Dashboard 共用前端登入 / API 用戶端
 *
 * 取代每頁原本的 Service Account 私鑰流程：
 *   - 帳號密碼登入 → 後端回傳 token，存在 localStorage（30 天）
 *   - apiGet(googleSheetsUrl)  →  後端代理，回傳與 Google 相同的 JSON
 *   - ERP.ecountCosts()        →  後端代理 ECOUNT，回傳 { PROD_CD: cost }
 *
 * 部署後端後，把下面的 BACKEND_URL 換成你的 Web App /exec 網址。
 * ───────────────────────────────────────────────────────────── */
const BACKEND_URL = 'PASTE_YOUR_APPS_SCRIPT_WEB_APP_URL_HERE';

const ERP = (function () {
  const TOKEN_KEY = 'erp_token';
  const USER_KEY  = 'erp_user';
  let pendingReady = null;

  const getToken = () => localStorage.getItem(TOKEN_KEY) || '';
  const getUser  = () => localStorage.getItem(USER_KEY) || '';
  const isConfigured = () => BACKEND_URL && BACKEND_URL.indexOf('PASTE_') !== 0;
  const isLoggedIn = () => !!getToken();

  function setSession(token, user) {
    localStorage.setItem(TOKEN_KEY, token);
    if (user) localStorage.setItem(USER_KEY, user);
  }
  function clearSession() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  }

  /* 與後端通訊：用 text/plain 避免 CORS preflight */
  async function call(payload) {
    if (!isConfigured()) {
      throw new Error('尚未設定後端網址（app.js 的 BACKEND_URL）');
    }
    const res = await fetch(BACKEND_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow'
    });
    let data;
    try { data = await res.json(); }
    catch (e) { throw new Error('後端回應格式錯誤（HTTP ' + res.status + '）'); }
    if (data && data.error) {
      if (data.code === 'AUTH') {          // token 失效 → 重新登入
        clearSession();
        showLogin(() => location.reload());
      }
      throw new Error(data.error);
    }
    return data;
  }

  async function login(username, password) {
    const d = await call({ action: 'login', username, password });
    setSession(d.token, d.user);
    return d;
  }
  function logout() { clearSession(); location.reload(); }

  /* 舊頁面用的 apiGet(googleUrl) 的直接替代品 */
  async function apiGet(url) {
    return call({ action: 'proxy', token: getToken(), url });
  }
  async function ecountCosts() {
    const d = await call({ action: 'ecount', token: getToken() });
    return (d && d.costs) || {};
  }

  /* 需要登入才能繼續：已登入就直接跑 onReady，否則先顯示登入框 */
  function requireLogin(onReady) {
    if (isLoggedIn()) { mountLogoutButton(); onReady && onReady(); }
    else showLogin(onReady);
  }

  /* ── 登入畫面（注入式，與頁面原有 markup 無關） ── */
  function ensureOverlay() {
    if (document.getElementById('erp-login-overlay')) return;
    const wrap = document.createElement('div');
    wrap.id = 'erp-login-overlay';
    wrap.innerHTML =
      '<div id="erp-login-card">' +
        '<div id="erp-login-title">ERP 銷售儀表板</div>' +
        '<div id="erp-login-sub">請登入</div>' +
        '<input id="erp-user" type="text" placeholder="帳號" autocomplete="username">' +
        '<input id="erp-pass" type="password" placeholder="密碼" autocomplete="current-password">' +
        '<button id="erp-login-btn" type="button">登入</button>' +
        '<div id="erp-login-msg"></div>' +
      '</div>';
    const style = document.createElement('style');
    style.textContent =
      '#erp-login-overlay{position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;' +
        'background:rgba(15,18,24,.78);backdrop-filter:blur(4px);font-family:system-ui,-apple-system,"Segoe UI",sans-serif}' +
      '#erp-login-card{width:300px;max-width:88vw;background:#1c2128;border:1px solid #30363d;border-radius:14px;' +
        'padding:28px 24px;box-shadow:0 12px 40px rgba(0,0,0,.5);text-align:center}' +
      '#erp-login-title{font-size:16px;font-weight:600;color:#e6edf3;margin-bottom:4px}' +
      '#erp-login-sub{font-size:12px;color:#8b949e;margin-bottom:18px}' +
      '#erp-login-overlay input{width:100%;box-sizing:border-box;margin-bottom:12px;padding:10px 12px;font-size:14px;' +
        'background:#0d1117;border:1px solid #30363d;border-radius:8px;color:#e6edf3;outline:none}' +
      '#erp-login-overlay input:focus{border-color:#388bfd}' +
      '#erp-login-btn{width:100%;padding:10px;font-size:14px;font-weight:600;color:#fff;cursor:pointer;' +
        'background:#2563eb;border:none;border-radius:8px}' +
      '#erp-login-btn:disabled{opacity:.6;cursor:default}' +
      '#erp-login-msg{min-height:16px;margin-top:10px;font-size:12px;color:#f87171}' +
      '#erp-logout-btn{position:fixed;right:14px;bottom:14px;z-index:9998;padding:7px 12px;font-size:12px;' +
        'color:#8b949e;background:rgba(28,33,40,.9);border:1px solid #30363d;border-radius:8px;cursor:pointer}' +
      '#erp-logout-btn:hover{color:#e6edf3}';
    document.head.appendChild(style);
    document.body.appendChild(wrap);

    const submit = async () => {
      const u = document.getElementById('erp-user').value.trim();
      const p = document.getElementById('erp-pass').value;
      const btn = document.getElementById('erp-login-btn');
      const msg = document.getElementById('erp-login-msg');
      msg.textContent = '';
      if (!u || !p) { msg.textContent = '請輸入帳號與密碼'; return; }
      btn.disabled = true; btn.textContent = '登入中…';
      try {
        await login(u, p);
        hideLogin();
        mountLogoutButton();
        const cb = pendingReady; pendingReady = null;
        cb && cb();
      } catch (e) {
        msg.textContent = e.message || '登入失敗';
      } finally {
        btn.disabled = false; btn.textContent = '登入';
      }
    };
    document.getElementById('erp-login-btn').addEventListener('click', submit);
    document.getElementById('erp-pass').addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
    document.getElementById('erp-user').addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('erp-pass').focus(); });
  }
  function showLogin(onReady) {
    pendingReady = onReady || pendingReady;
    ensureOverlay();
    document.getElementById('erp-login-overlay').style.display = 'flex';
    if (!isConfigured()) {
      document.getElementById('erp-login-msg').textContent = '尚未設定後端網址（app.js 的 BACKEND_URL）';
    }
    setTimeout(() => { const u = document.getElementById('erp-user'); u && u.focus(); }, 50);
  }
  function hideLogin() {
    const el = document.getElementById('erp-login-overlay');
    if (el) el.style.display = 'none';
  }
  function mountLogoutButton() {
    if (document.getElementById('erp-logout-btn')) return;
    const b = document.createElement('button');
    b.id = 'erp-logout-btn';
    b.type = 'button';
    b.textContent = '登出（' + (getUser() || '使用者') + '）';
    b.addEventListener('click', logout);
    document.body.appendChild(b);
  }

  return {
    apiGet, ecountCosts, login, logout,
    requireLogin, showLogin, isLoggedIn, getUser, getToken
  };
})();

/* 讓舊頁面的 apiGet(...) 直接沿用，不必改呼叫處 */
window.apiGet = ERP.apiGet;
