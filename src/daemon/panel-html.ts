/**
 * Zero-dependency, offline-capable Web Control Panel served directly by BotDaemonServer.
 * Consumes /state, /telemetry, /events (SSE), and /tools/:name with Bearer token auth.
 */
export const CONTROL_PANEL_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>mc-gemini-acp Control Panel</title>
  <style>
    :root {
      --bg: #0f1219; --card: #171c28; --border: #263045; --text: #e6ecf5;
      --muted: #8b9bb4; --accent: #5fa8ff; --ok: #46d18a; --warn: #f5b942; --danger: #f06277;
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); }
    header { display: flex; align-items: center; justify-content: space-between; padding: 12px 20px; border-bottom: 1px solid var(--border); background: #131824; }
    header h1 { margin: 0; font-size: 16px; display: flex; align-items: center; gap: 10px; }
    .badge { font-size: 12px; padding: 3px 8px; border-radius: 999px; background: var(--border); color: var(--text); }
    .badge.ok { background: rgba(70,209,138,.18); color: var(--ok); }
    .badge.off { background: rgba(240,98,119,.18); color: var(--danger); }
    main { display: grid; grid-template-columns: 320px 1fr 340px; gap: 14px; padding: 14px; max-width: 1480px; margin: 0 auto; }
    @media (max-width: 1080px) { main { grid-template-columns: 1fr; } }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 14px; }
    .card h2 { margin: 0 0 10px; font-size: 13px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); }
    .bar { height: 10px; border-radius: 6px; background: #0b0e14; overflow: hidden; margin: 4px 0 10px; }
    .bar > div { height: 100%; transition: width .25s ease; }
    .hp { background: var(--danger); }
    .food { background: var(--warn); }
    .kv { display: flex; justify-content: space-between; font-size: 13px; margin: 4px 0; }
    .kv span:first-child { color: var(--muted); }
    canvas { width: 100%; height: 240px; background: #0b0e14; border-radius: 8px; border: 1px solid var(--border); display: block; }
    .btns { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin-top: 10px; }
    button { background: #222b3e; color: var(--text); border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; font-size: 13px; cursor: pointer; }
    button:hover { border-color: var(--accent); }
    button.danger { background: rgba(240,98,119,.18); border-color: var(--danger); color: #ffd4dc; }
    .chat-row { display: flex; gap: 8px; margin-top: 10px; }
    input { flex: 1; background: #0b0e14; border: 1px solid var(--border); color: var(--text); border-radius: 8px; padding: 8px 10px; font-size: 13px; }
    .list { max-height: 220px; overflow-y: auto; font-size: 12px; display: flex; flex-direction: column; gap: 6px; }
    .pill { display: inline-block; padding: 3px 8px; margin: 2px; border-radius: 6px; background: #101522; border: 1px solid var(--border); font-size: 12px; }
    .log-item { padding: 6px 8px; border-radius: 6px; background: #101522; border-left: 3px solid var(--accent); word-break: break-word; }
    .step-done { color: var(--ok); text-decoration: line-through; }
    .step-in_progress { color: var(--accent); font-weight: 600; }
    #authOverlay { position: fixed; inset: 0; background: rgba(10,13,20,.92); display: none; align-items: center; justify-content: center; z-index: 20; }
    #authBox { width: 380px; background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 20px; }
  </style>
</head>
<body>
  <div id="authOverlay">
    <div id="authBox">
      <h2 style="margin-top:0;color:var(--text)">输入 Daemon Token</h2>
      <p style="font-size:13px;color:var(--muted)">从启动日志或 .env 的 DAEMON_TOKEN 复制到下方即可连接控制面板。</p>
      <div class="chat-row">
        <input id="tokenInput" type="password" placeholder="Bearer Token" />
        <button onclick="saveToken()">连接</button>
      </div>
    </div>
  </div>

  <header>
    <h1>
      <span>mc-gemini-acp 控制面板</span>
      <span id="connBadge" class="badge off">未连接</span>
      <span id="backendBadge" class="badge">-</span>
      <span id="engineBadge" class="badge">Engine: -</span>
    </h1>
    <button onclick="clearToken()">切换 Token</button>
  </header>

  <main>
    <section class="card">
      <h2>玩家状态</h2>
      <div class="kv"><span>ID / 版本</span><span id="idVer">-</span></div>
      <div class="kv"><span>坐标 / 维度</span><span id="posDim">-</span></div>
      <div class="kv"><span>时间 / 情绪</span><span id="timeMood">-</span></div>
      <div class="kv"><span>生命值</span><span id="hpText">0 / 20</span></div>
      <div class="bar"><div id="hpBar" class="hp" style="width:0%"></div></div>
      <div class="kv"><span>饱食度</span><span id="foodText">0 / 20</span></div>
      <div class="bar"><div id="foodBar" class="food" style="width:0%"></div></div>
      <div class="kv"><span>当前任务</span><span id="taskText">空闲</span></div>
      <div class="kv"><span>手持物品</span><span id="heldText">空</span></div>

      <h2 style="margin-top:16px">快捷操控</h2>
      <div class="btns">
        <button onclick="callTool('mc_store_shared', {radius:24})">分类存共享箱</button>
        <button onclick="callTool('mc_equip_best_gear', {})">一键换最强装</button>
        <button onclick="callTool('mc_sleep', {})">找床睡觉</button>
        <button onclick="callTool('mc_set_mode', {mode:'guard',enabled:true,guardRadius:12})">开启守卫</button>
        <button onclick="callTool('mc_go_to_surface', {})">安全回地表</button>
        <button class="danger" onclick="callTool('mc_stop', {})">紧急停止</button>
      </div>

      <div class="chat-row">
        <input id="chatInput" placeholder="以 Bot 身份公屏说话..." onkeydown="if(event.key==='Enter')sendChat()" />
        <button onclick="sendChat()">发送</button>
      </div>
    </section>

    <section class="card">
      <h2>实时雷达 (32m)</h2>
      <canvas id="radar" width="520" height="240"></canvas>

      <h2 style="margin-top:14px">多步自主计划 (mc_plan)</h2>
      <div id="planBox" class="list"><span style="color:var(--muted)">暂无进行中的多步计划</span></div>

      <h2 style="margin-top:14px">背包物品</h2>
      <div id="invBox" style="max-height:170px;overflow-y:auto"></div>

      <h2 style="margin-top:14px">共享箱仓库</h2>
      <div id="chestBox" class="list"></div>
    </section>

    <section class="card">
      <h2>实时事件流 (SSE)</h2>
      <div id="eventLog" class="list" style="max-height:520px"></div>
    </section>
  </main>

  <script>
    const qs = new URLSearchParams(location.search);
    if (qs.get('token')) {
      localStorage.setItem('mc_acp_token', qs.get('token'));
      history.replaceState(null, '', location.pathname);
    }
    let token = localStorage.getItem('mc_acp_token') || '';
    let es = null;
    let pollTimer = null;

    function stopLiveConnections() {
      if (es) { es.close(); es = null; }
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    }

    function showAuth() {
      stopLiveConnections();
      document.getElementById('authOverlay').style.display = 'flex';
    }
    function hideAuth() { document.getElementById('authOverlay').style.display = 'none'; }
    function saveToken() {
      token = document.getElementById('tokenInput').value.trim();
      if (!token) return;
      localStorage.setItem('mc_acp_token', token);
      hideAuth();
      boot();
    }
    function clearToken() {
      localStorage.removeItem('mc_acp_token');
      token = '';
      showAuth();
    }

    async function api(path, opts = {}) {
      const res = await fetch(path, {
        ...opts,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(opts.headers || {}) },
      });
      if (res.status === 401) { showAuth(); throw new Error('Unauthorized'); }
      return res.json();
    }

    async function callTool(name, args) {
      try {
        const res = await api('/tools/' + encodeURIComponent(name), { method: 'POST', body: JSON.stringify(args) });
        pushLog('[Tool] ' + name + ' -> ' + (res.message || JSON.stringify(res)));
        await refresh();
      } catch (e) {
        pushLog('[Error] ' + e.message);
      }
    }

    async function sendChat() {
      const input = document.getElementById('chatInput');
      const msg = input.value.trim();
      if (!msg) return;
      input.value = '';
      await callTool('mc_chat', { message: msg });
    }

    function pushLog(text) {
      const box = document.getElementById('eventLog');
      const el = document.createElement('div');
      el.className = 'log-item';
      el.textContent = new Date().toLocaleTimeString() + ' ' + text;
      box.prepend(el);
      while (box.children.length > 60) box.lastChild.remove();
    }

    function escapeHtml(value) {
      return String(value).replace(/[&<>"']/g, function (ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
      });
    }

    function drawRadar(state) {
      const c = document.getElementById('radar');
      const ctx = c.getContext('2d');
      const w = c.width, h = c.height, cx = w / 2, cy = h / 2, scale = 3.2;
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = '#1f293d';
      [10, 20, 32].forEach(r => { ctx.beginPath(); ctx.arc(cx, cy, r * scale, 0, Math.PI * 2); ctx.stroke(); });

      const origin = state.position || { x: 0, z: 0 };
      const normDim = (d) => String(d || 'overworld').replace(/^minecraft:/, '').toLowerCase();
      const curDim = normDim(state.dimension);
      const dot = (x, z, color, label) => {
        if (!Number.isFinite(x) || !Number.isFinite(z)) return;
        const px = cx + (x - origin.x) * scale;
        const py = cy + (z - origin.z) * scale;
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(px, py, 4.5, 0, Math.PI * 2); ctx.fill();
        if (label) { ctx.fillStyle = '#cbd5e1'; ctx.font = '11px sans-serif'; ctx.fillText(label, px + 6, py + 4); }
      };

      (state.sharedChests || []).filter(ch => normDim(ch.dimension) === curDim).forEach(ch => dot(ch.x, ch.z, '#f5b942', ch.category));
      (state.waypoints || []).filter(wp => normDim(wp.dimension) === curDim).forEach(wp => dot(wp.x, wp.z, '#46d18a', wp.name));
      (state.nearbyHostiles || []).forEach(m => m && m.position && dot(m.position.x, m.position.z, '#f06277', m.name));
      (state.nearbyPlayers || []).forEach(p => p && p.position && dot(p.position.x, p.position.z, '#5fa8ff', p.name));

      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(cx, cy, 5.5, 0, Math.PI * 2); ctx.fill();
    }

    function renderState(s, telemetry) {
      const badge = document.getElementById('connBadge');
      badge.textContent = s.connected ? '在线' : '离线';
      badge.className = 'badge ' + (s.connected ? 'ok' : 'off');
      document.getElementById('backendBadge').textContent = (s.backend || 'mineflayer') + (s.modLoader ? ' / ' + s.modLoader : '');
      if (telemetry) {
        document.getElementById('engineBadge').textContent =
          'Engine: ' + (telemetry.lastEngine || 'idle') + ' (fast:' + (telemetry.fastCommandHits || 0) + ' fb:' + (telemetry.fallbackTurns || 0) + ')';
      }
      document.getElementById('idVer').textContent = s.username + ' (' + s.version + ')';
      document.getElementById('posDim').textContent = '(' + Math.round(s.position.x) + ', ' + Math.round(s.position.y) + ', ' + Math.round(s.position.z) + ') · ' + s.dimension;
      document.getElementById('timeMood').textContent = s.dayPhase + ' · ' + (s.mood ? s.mood.mood : 'energetic');
      document.getElementById('hpText').textContent = s.health + ' / 20';
      document.getElementById('hpBar').style.width = Math.min(100, Math.max(0, (s.health / 20) * 100)) + '%';
      document.getElementById('foodText').textContent = s.food + ' / 20';
      document.getElementById('foodBar').style.width = Math.min(100, Math.max(0, (s.food / 20) * 100)) + '%';
      document.getElementById('taskText').textContent = s.activeTask ? s.activeTask.name : '空闲';
      document.getElementById('heldText').textContent = s.heldItem || '空';

      const planBox = document.getElementById('planBox');
      if (s.activePlan && s.activePlan.steps.length) {
        planBox.innerHTML = '<div style="font-weight:600;margin-bottom:4px">' + escapeHtml(s.activePlan.goal) + '</div>' +
          s.activePlan.steps.map((st, i) => '<div class="step-' + escapeHtml(st.status) + '">' + (i + 1) + '. [' + escapeHtml(st.status) + '] ' + escapeHtml(st.text) + '</div>').join('');
      } else {
        planBox.innerHTML = '<span style="color:var(--muted)">暂无进行中的多步计划</span>';
      }

      const invBox = document.getElementById('invBox');
      invBox.innerHTML = (s.inventory || []).length
        ? s.inventory.map(it => '<span class="pill">' + escapeHtml(it.name) + ' ×' + escapeHtml(it.count) + '</span>').join('')
        : '<span style="color:var(--muted);font-size:12px">背包为空</span>';

      const chestBox = document.getElementById('chestBox');
      chestBox.innerHTML = (s.sharedChests || []).length
        ? s.sharedChests.map(c => '<div class="pill">[' + escapeHtml(c.category) + '] (' + escapeHtml(c.x) + ',' + escapeHtml(c.y) + ',' + escapeHtml(c.z) + ') · ' + Object.keys(c.items || {}).length + ' 种物品</div>').join('')
        : '<span style="color:var(--muted);font-size:12px">暂未登记共享箱</span>';

      drawRadar(s);
    }

    async function refresh() {
      const [st, tel] = await Promise.all([api('/state'), api('/telemetry').catch(() => ({ telemetry: null }))]);
      if (st.state) renderState(st.state, tel.telemetry);
    }

    function boot() {
      stopLiveConnections();
      if (!token) { showAuth(); return; }
      refresh().catch(() => {});
      es = new EventSource('/events?token=' + encodeURIComponent(token));
      es.addEventListener('bot_event', (e) => {
        try {
          const ev = JSON.parse(e.data);
          pushLog('[' + ev.type + '] ' + ev.summary);
          refresh().catch(() => {});
        } catch {}
      });
      pollTimer = setInterval(() => { if (token) refresh().catch(() => {}); }, 4000);
    }
    boot();
  </script>
</body>
</html>
`;
