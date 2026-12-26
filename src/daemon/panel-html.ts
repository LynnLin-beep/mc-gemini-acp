/**
 * Zero-dependency, offline-capable Web Control Panel served directly by BotDaemonServer.
 * Provides live server chat, bot activity/radar, Minecraft server probe (online-mode & modpack),
 * modpack upload -> companion bridge ZIP generator, dynamic server join/disconnect management,
 * and shared ACP AI prompt + Persona/Gem preset manager.
 */
export const CONTROL_PANEL_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>mc-gemini-acp Control Panel</title>
  <style>
    :root {
      --bg: #0c1018; --panel: #131926; --card: #182032; --border: #27334c; --text: #eaf0fa;
      --muted: #8ea0bc; --accent: #5fa8ff; --accent2: #8c7dff; --ok: #46d18a; --warn: #f5b942; --danger: #f06277;
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; background: var(--bg); color: var(--text); }
    header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 20px; border-bottom: 1px solid var(--border); background: var(--panel); position: sticky; top: 0; z-index: 10; }
    header h1 { margin: 0; font-size: 16px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .badge { font-size: 12px; padding: 3px 9px; border-radius: 999px; background: var(--border); color: var(--text); font-weight: 500; }
    .badge.ok { background: rgba(70,209,138,.18); color: var(--ok); }
    .badge.off { background: rgba(240,98,119,.18); color: var(--danger); }
    .badge.warn { background: rgba(245,185,66,.2); color: var(--warn); }
    .badge.info { background: rgba(95,168,255,.18); color: var(--accent); }
    nav.tabs { display: flex; gap: 6px; padding: 10px 20px; background: #101521; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
    nav.tabs button { background: transparent; border: 1px solid transparent; color: var(--muted); padding: 7px 14px; border-radius: 8px; cursor: pointer; font-size: 13px; font-weight: 500; }
    nav.tabs button:hover { color: var(--text); background: rgba(255,255,255,.04); }
    nav.tabs button.active { background: rgba(95,168,255,.16); border-color: rgba(95,168,255,.45); color: var(--text); }
    .wrap { max-width: 1520px; margin: 0 auto; padding: 14px 18px 28px; }
    .tab-pane { display: none; }
    .tab-pane.active { display: block; }
    .grid-3 { display: grid; grid-template-columns: 330px 1fr 370px; gap: 14px; }
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
    @media (max-width: 1120px) { .grid-3, .grid-2 { grid-template-columns: 1fr; } }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 14px; }
    .card + .card { margin-top: 14px; }
    .card h2 { margin: 0 0 10px; font-size: 13px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .hero-task { padding: 12px 14px; border-radius: 10px; background: linear-gradient(135deg, rgba(95,168,255,.14), rgba(140,125,255,.12)); border: 1px solid rgba(95,168,255,.32); margin-bottom: 12px; }
    .hero-task .title { font-size: 15px; font-weight: 600; color: var(--text); }
    .hero-task .sub { font-size: 12px; color: var(--muted); margin-top: 4px; }
    .bar { height: 9px; border-radius: 6px; background: #0a0d14; overflow: hidden; margin: 4px 0 10px; }
    .bar > div { height: 100%; transition: width .25s ease; }
    .hp { background: var(--danger); }
    .food { background: var(--warn); }
    .kv { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; margin: 5px 0; }
    .kv span:first-child { color: var(--muted); }
    canvas { width: 100%; height: 230px; background: #0a0d14; border-radius: 8px; border: 1px solid var(--border); display: block; }
    .btns { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin-top: 10px; }
    .mode-pills { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .mode-pill { font-size: 12px; padding: 5px 9px; border-radius: 999px; border: 1px solid var(--border); background: #101624; color: var(--muted); cursor: pointer; }
    .mode-pill.on { background: rgba(70,209,138,.18); border-color: rgba(70,209,138,.5); color: var(--ok); }
    button { background: #222c42; color: var(--text); border: 1px solid var(--border); border-radius: 8px; padding: 8px 11px; font-size: 13px; cursor: pointer; }
    button:hover { border-color: var(--accent); }
    button.primary { background: rgba(95,168,255,.22); border-color: var(--accent); color: #eef6ff; font-weight: 600; }
    button.ok { background: rgba(70,209,138,.2); border-color: var(--ok); color: #dcfce7; font-weight: 600; }
    button.danger { background: rgba(240,98,119,.18); border-color: var(--danger); color: #ffd4dc; }
    .row { display: flex; gap: 8px; margin-top: 8px; align-items: center; }
    .form-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
    @media (max-width: 680px) { .form-grid { grid-template-columns: 1fr; } }
    label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
    input, select, textarea { width: 100%; background: #0a0d14; border: 1px solid var(--border); color: var(--text); border-radius: 8px; padding: 8px 10px; font-size: 13px; font-family: inherit; }
    textarea { resize: vertical; min-height: 92px; }
    .list { max-height: 260px; overflow-y: auto; font-size: 12px; display: flex; flex-direction: column; gap: 6px; }
    .chat-feed { max-height: 330px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
    .chat-msg { padding: 7px 10px; border-radius: 8px; background: #101624; border-left: 3px solid var(--accent); word-break: break-word; }
    .chat-msg.whisper { border-left-color: var(--accent2); background: rgba(140,125,255,.1); }
    .chat-msg .meta { font-size: 11px; color: var(--muted); margin-bottom: 2px; display: flex; justify-content: space-between; }
    .pill { display: inline-block; padding: 3px 8px; margin: 2px; border-radius: 6px; background: #101624; border: 1px solid var(--border); font-size: 12px; }
    .log-item { padding: 6px 8px; border-radius: 6px; background: #101624; border-left: 3px solid var(--accent); word-break: break-word; }
    .step-done { color: var(--ok); text-decoration: line-through; }
    .step-in_progress { color: var(--accent); font-weight: 600; }
    .dropzone { border: 2px dashed var(--border); border-radius: 12px; padding: 24px 16px; text-align: center; background: #101624; cursor: pointer; transition: border-color .2s; }
    .dropzone:hover, .dropzone.drag { border-color: var(--accent); background: rgba(95,168,255,.07); }
    .banner { margin: 10px 18px 0; padding: 10px 14px; border-radius: 10px; background: rgba(245,185,66,.14); border: 1px solid rgba(245,185,66,.45); color: #fef3c7; font-size: 13px; display: none; }
    .item-card { padding: 10px; border-radius: 9px; background: #101624; border: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center; gap: 10px; }
    .item-card.active { border-color: var(--ok); background: rgba(70,209,138,.08); }
    .ai-feed { max-height: 360px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; margin-bottom: 10px; }
    .ai-bubble { padding: 9px 12px; border-radius: 10px; font-size: 13px; white-space: pre-wrap; word-break: break-word; }
    .ai-bubble.user { background: rgba(95,168,255,.16); border: 1px solid rgba(95,168,255,.35); align-self: flex-end; max-width: 88%; }
    .ai-bubble.bot { background: #101624; border: 1px solid var(--border); align-self: flex-start; max-width: 92%; }
    #authOverlay { position: fixed; inset: 0; background: rgba(10,13,20,.92); display: none; align-items: center; justify-content: center; z-index: 30; }
    #authBox { width: 380px; max-width: 92vw; background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 20px; }
  </style>
</head>
<body>
  <div id="authOverlay">
    <div id="authBox">
      <h2 style="margin-top:0;color:var(--text)">输入 Daemon Token</h2>
      <p style="font-size:13px;color:var(--muted)">从启动日志或 .env 的 DAEMON_TOKEN 复制到下方即可连接控制面板。</p>
      <div class="row">
        <input id="tokenInput" type="password" placeholder="Bearer Token" onkeydown="if(event.key==='Enter')saveToken()" />
        <button class="primary" onclick="saveToken()">连接</button>
      </div>
    </div>
  </div>

  <header>
    <h1>
      <span>mc-gemini-acp 控制面板</span>
      <span id="connBadge" class="badge off">未连接</span>
      <span id="backendBadge" class="badge">-</span>
      <span id="engineBadge" class="badge">Engine: -</span>
      <span id="sessionBadge" class="badge info" style="display:none">ACP: -</span>
    </h1>
    <div style="display:flex;gap:8px;align-items:center">
      <button class="danger" onclick="callTool('mc_stop', {})">紧急停止</button>
      <button onclick="clearToken()">切换 Token</button>
    </div>
  </header>

  <nav class="tabs">
    <button class="active" data-tab="live" onclick="switchTab('live')">实时监控 &amp; 服内聊天</button>
    <button data-tab="ai" onclick="switchTab('ai')">AI 对话指挥 &amp; 人格预设 (Gems)</button>
    <button data-tab="servers" onclick="switchTab('servers')">服务器探测 &amp; 加入/退出管理</button>
    <button data-tab="modpack" onclick="switchTab('modpack')">整合包上传 &amp; 生成伴生 Bridge</button>
  </nav>

  <div id="msaBanner" class="banner"></div>
  <div id="kickBanner" class="banner" style="background:rgba(240,98,119,.14);border-color:rgba(240,98,119,.45);color:#ffd4dc"></div>

  <div class="wrap">
    <!-- ==================== TAB 1: LIVE MONITOR & SERVER CHAT ==================== -->
    <div id="tab-live" class="tab-pane active">
      <div class="grid-3">
        <div>
          <section class="card">
            <h2>Bot 正在做什么</h2>
            <div class="hero-task">
              <div class="title" id="taskText">空闲待命中</div>
              <div class="sub" id="taskDetail">等待玩家聊天、AI 指令或定时事件</div>
            </div>
            <div class="kv"><span>ID / 版本</span><span id="idVer">-</span></div>
            <div class="kv"><span>目标服务器</span><span id="targetServer">-</span></div>
            <div class="kv"><span>坐标 / 维度</span><span id="posDim">-</span></div>
            <div class="kv"><span>时间 / 情绪</span><span id="timeMood">-</span></div>
            <div class="kv"><span>手持物品</span><span id="heldText">空</span></div>
            <div class="kv"><span>生命值</span><span id="hpText">0 / 20</span></div>
            <div class="bar"><div id="hpBar" class="hp" style="width:0%"></div></div>
            <div class="kv"><span>饱食度</span><span id="foodText">0 / 20</span></div>
            <div class="bar"><div id="foodBar" class="food" style="width:0%"></div></div>

            <h2 style="margin-top:12px">后台自主模式（点击开关）</h2>
            <div id="modePills" class="mode-pills"></div>

            <h2 style="margin-top:14px">快捷动作</h2>
            <div class="btns">
              <button onclick="callTool('mc_store_shared', {radius:24})">分类存共享箱</button>
              <button onclick="callTool('mc_equip_best_gear', {})">一键换最强装</button>
              <button onclick="callTool('mc_sleep', {})">找床睡觉</button>
              <button onclick="callTool('mc_set_mode', {mode:'guard',enabled:true,guardRadius:12})">开启守卫</button>
              <button onclick="callTool('mc_go_to_surface', {})">安全回地表</button>
              <button class="danger" onclick="callTool('mc_stop', {})">停止当前动作</button>
            </div>
          </section>
        </div>

        <div>
          <section class="card">
            <h2>服务器实时聊天 <span id="chatCount" class="badge">0 条</span></h2>
            <div id="chatFeed" class="chat-feed">
              <span style="color:var(--muted);font-size:12px">暂无聊天记录（进服后服内公屏/私聊消息会实时出现在这里）</span>
            </div>
            <div class="row">
              <input id="whisperTarget" placeholder="私聊对象（留空发公屏）" style="max-width:155px" />
              <input id="chatInput" placeholder="以 Bot 身份在服里说话..." onkeydown="if(event.key==='Enter')sendChat()" />
              <button class="primary" onclick="sendChat()">发送</button>
            </div>
          </section>

          <section class="card">
            <h2>实时雷达 (32m)</h2>
            <canvas id="radar" width="560" height="230"></canvas>
            <h2 style="margin-top:12px">多步自主计划 (mc_plan)</h2>
            <div id="planBox" class="list" style="max-height:140px"><span style="color:var(--muted)">暂无进行中的多步计划</span></div>
          </section>
        </div>

        <div>
          <section class="card">
            <h2>背包 &amp; 共享箱仓库</h2>
            <div id="invBox" style="max-height:150px;overflow-y:auto;margin-bottom:10px"></div>
            <div id="chestBox" class="list" style="max-height:110px"></div>
          </section>

          <section class="card">
            <h2>实时事件流 (SSE)</h2>
            <div id="eventLog" class="list" style="max-height:360px"></div>
          </section>
        </div>
      </div>
    </div>

    <!-- ==================== TAB 2: AI COMMAND & PERSONAS (GEMS) ==================== -->
    <div id="tab-ai" class="tab-pane">
      <div class="grid-2">
        <section class="card">
          <h2>网页端直接指挥 Bot（共用容器内同一 ACP 会话）<span id="aiSessionLabel" class="badge info">检查中...</span></h2>
          <p style="font-size:12px;color:var(--muted);margin-top:0">
            在这里发出的指令会直接进入容器内同一个 <code>gemini --acp</code> 会话窗口，并自动带上你当前启用的「人格预设 (Gem)」。
            如果你用 Open WebUI / LobeChat 等外部网页 MCP 客户端，也可连接 <code>/mcp</code> 并读取 <code>minecraft://memory</code> 自动同步当前人格与记忆。
          </p>
          <div id="aiFeed" class="ai-feed">
            <div class="ai-bubble bot">准备就绪～在下方输入你想让 Bot 做的事（例如：“帮我去挖 16 个铁矿然后烧成铁锭” 或 “先看下周围有什么模组方块”）。</div>
          </div>
          <div class="row">
            <input id="aiPromptInput" placeholder="输入给 Gemini / Bot 的指令..." onkeydown="if(event.key==='Enter')sendAiPrompt()" />
            <button id="aiSendBtn" class="primary" onclick="sendAiPrompt()">发送指令</button>
          </div>
        </section>

        <section class="card">
          <h2>人格提示词预设 (Gems / Persona)</h2>
          <p style="font-size:12px;color:var(--muted);margin-top:0">
            可以把你在 Gemini 网页版注册好的 Gem 人格提示词直接粘贴到这里保存，一键切换后会立即同步到 WebUI 指挥台和 <code>minecraft://memory</code>。
          </p>
          <div id="personaList" class="list" style="max-height:220px;margin-bottom:12px"></div>
          <div class="form-grid" style="grid-template-columns:1fr">
            <label>人格名称（如：元气女仆 / 建筑大师 / 红石专家）
              <input id="personaName" placeholder="输入预设名称" />
            </label>
            <label>人格提示词 (System Prompt / Gem 指令)
              <textarea id="personaPrompt" placeholder="粘贴你在 Gemini 里写好的人格设定、口癖、行为准则..."></textarea>
            </label>
          </div>
          <div class="row">
            <button class="ok" onclick="savePersona(true)">保存并立即启用</button>
            <button onclick="savePersona(false)">仅保存预设</button>
          </div>
        </section>
      </div>
    </div>

    <!-- ==================== TAB 3: SERVER PROBE & JOIN/LEAVE ==================== -->
    <div id="tab-servers" class="tab-pane">
      <div class="grid-2">
        <section class="card">
          <h2>服务器一键探测（正版验证 / Mod服 / 版本 / 延迟）</h2>
          <div class="form-grid">
            <label>服务器地址 (Host / IP)
              <input id="probeHost" placeholder="如 host.docker.internal 或 play.example.com" />
            </label>
            <label>端口 (Port)
              <input id="probePort" type="number" value="25565" />
            </label>
          </div>
          <div class="row">
            <button id="probeBtn" class="primary" onclick="runProbe()">开始探测</button>
            <button onclick="applyProbeToConnect()">将探测结果填入右侧连接表单</button>
          </div>
          <div id="probeResult" style="margin-top:12px;font-size:13px;color:var(--muted)">
            输入任意 Minecraft Java 服务器地址即可探测是否在线、延迟、版本号、是否开启正版验证 (online-mode) 以及是否为 Forge / NeoForge / Fabric 模组服。
          </div>
        </section>

        <section class="card">
          <h2>管理 Bot 加入 / 退出指定服务器</h2>
          <div class="form-grid">
            <label>连接后端模式
              <select id="connBackend">
                <option value="mineflayer">mineflayer（原版/插件服直连）</option>
                <option value="mod_bridge">mod_bridge（重度 Mod 整合包桥接）</option>
              </select>
            </label>
            <label>认证模式（mineflayer）
              <select id="connAuth">
                <option value="offline">offline（离线/外置服）</option>
                <option value="microsoft">microsoft（微软正版登录）</option>
              </select>
            </label>
            <label>服务器地址
              <input id="connHost" placeholder="host.docker.internal" />
            </label>
            <label>端口
              <input id="connPort" type="number" value="25565" />
            </label>
            <label>Bot 游戏 ID / 账号标识
              <input id="connUser" placeholder="GeminiPlayer" />
            </label>
            <label>指定版本（可选，留空自动识别）
              <input id="connVersion" placeholder="如 1.21.1" />
            </label>
            <label>主人玩家（逗号分隔，自动兼容 Geyser BE 前缀）
              <input id="connOwners" placeholder="Steve,Alex" />
            </label>
            <label>顺便保存为常用服名称（可选）
              <input id="connSaveName" placeholder="如：我的 NeoForge 生存服" />
            </label>
          </div>
          <div class="row" style="margin-top:12px">
            <button class="ok" onclick="connectServer()">加入 / 切换服务器</button>
            <button class="danger" onclick="disconnectServer()">退出当前服务器</button>
          </div>

          <h2 style="margin-top:16px">常用服务器书签</h2>
          <div id="savedServersList" class="list" style="max-height:190px"></div>
        </section>
      </div>
    </div>

    <!-- ==================== TAB 4: MODPACK UPLOAD & BRIDGE GENERATOR ==================== -->
    <div id="tab-modpack" class="tab-pane">
      <div class="grid-2">
        <section class="card">
          <h2>上传整合包 / 清单自动识别</h2>
          <div id="dropzone" class="dropzone" onclick="document.getElementById('modpackFile').click()">
            <div style="font-size:15px;font-weight:600;margin-bottom:6px">点击或拖拽上传整合包 / 清单文件</div>
            <div style="font-size:12px;color:var(--muted)">
              支持 Modrinth <code>.mrpack</code>、CurseForge <code>.zip</code>、Prism <code>mmc-pack.json</code>、<code>manifest.json</code>、<code>mods.zip</code> 或单个模组 <code>.jar</code>（上限 25MB）
            </div>
            <input id="modpackFile" type="file" style="display:none" onchange="handleModpackFile(this.files[0])" />
          </div>
          <div id="modpackAnalysis" style="margin-top:12px;font-size:13px;color:var(--muted)">
            上传后将自动解析 MC 版本、加载器（NeoForge / Forge / Fabric）、模组列表，并一键预填右侧伴生 Bridge 生成参数。
          </div>
        </section>

        <section class="card">
          <h2>生成定制伴生 Bridge 包（含预填配置 + 一键构建脚本）</h2>
          <div class="form-grid">
            <label>模组加载器 (Loader)
              <select id="bridgeLoader">
                <option value="neoforge">NeoForge (1.20.4 / 1.21.1 / 1.21.4)</option>
                <option value="fabric">Fabric (1.19.2 ~ 1.21.4)</option>
                <option value="forge">Forge (1.19.2 / 1.20.1)</option>
              </select>
            </label>
            <label>Minecraft 版本
              <select id="bridgeMcVer">
                <option value="1.21.4">1.21.4 (Java 21)</option>
                <option value="1.21.1" selected>1.21.1 (Java 21)</option>
                <option value="1.20.4">1.20.4 (Java 17)</option>
                <option value="1.20.1">1.20.1 (Java 17)</option>
                <option value="1.19.2">1.19.2 (Java 17)</option>
              </select>
            </label>
            <label>WebSocket 回调地址 (wsUrl)
              <input id="bridgeWsUrl" placeholder="ws://192.168.10.40:38476/ws" />
            </label>
            <label>被控/监听角色名 (botUsername)
              <input id="bridgeBotUser" placeholder="LynnLin_beep" />
            </label>
          </div>
          <div class="row" style="margin-top:12px">
            <button id="genBundleBtn" class="primary" onclick="downloadBridgeBundle()">生成并下载伴生 Bridge ZIP</button>
          </div>
          <div style="margin-top:10px;font-size:12px;color:var(--muted);line-height:1.6">
            下载的压缩包里已经自动打包好了：<br/>
            1. 预填好当前地址与密钥的 <code>config/mc-gemini-bridge.json</code><br/>
            2. 对应加载器的完整伴生 Mod 源码（<code>mod-bridge/common</code> + <code>mod-bridge/&lt;loader&gt;</code>）<br/>
            3. 一键编译脚本 <code>build-bridge.sh</code> / <code>build-bridge.bat</code> 与安装说明
          </div>
        </section>
      </div>
    </div>
  </div>

  <script>
    const qs = new URLSearchParams(location.search);
    if (qs.get('token')) {
      localStorage.setItem('mc_acp_token', qs.get('token'));
      history.replaceState(null, '', location.pathname);
    }
    let token = localStorage.getItem('mc_acp_token') || '';
    let es = null;
    let pollTimer = null;
    let lastProbe = null;
    let lastConnection = null;
    let connectionFormInit = false;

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

    function switchTab(name) {
      document.querySelectorAll('nav.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
      document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.id === 'tab-' + name));
      if (name === 'servers') refreshConnection().catch(() => {});
      if (name === 'ai') refreshPersonas().catch(() => {});
    }

    async function api(path, opts = {}) {
      const headers = { Authorization: 'Bearer ' + token, ...(opts.headers || {}) };
      if (!headers['Content-Type'] && !(opts.body instanceof Blob) && !(opts.body instanceof ArrayBuffer) && !(opts.body instanceof File)) {
        headers['Content-Type'] = 'application/json';
      }
      const res = await fetch(path, { ...opts, headers });
      if (res.status === 401) { showAuth(); throw new Error('Unauthorized'); }
      return res.json();
    }

    function escapeHtml(value) {
      return String(value ?? '').replace(/[&<>"']/g, function (ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
      });
    }

    function pushLog(text) {
      const box = document.getElementById('eventLog');
      const el = document.createElement('div');
      el.className = 'log-item';
      el.textContent = new Date().toLocaleTimeString() + ' ' + text;
      box.prepend(el);
      while (box.children.length > 80) box.lastChild.remove();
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
      const target = document.getElementById('whisperTarget').value.trim();
      const msg = input.value.trim();
      if (!msg) return;
      input.value = '';
      if (target) {
        await callTool('mc_whisper', { username: target, message: msg });
      } else {
        await callTool('mc_chat', { message: msg });
      }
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

    function renderModes(modes) {
      const el = document.getElementById('modePills');
      if (!modes) { el.innerHTML = ''; return; }
      const items = [
        ['self_defense', '自卫反击', Boolean(modes.self_defense)],
        ['auto_eat', '自动进食', Boolean(modes.auto_eat)],
        ['auto_armor', '自动穿甲', Boolean(modes.auto_armor)],
        ['cowardice', '低血撤退', Boolean(modes.cowardice)],
      ];
      el.innerHTML = items.map(([k, label, on]) =>
        '<button class="mode-pill ' + (on ? 'on' : '') + '" onclick="callTool(\\'mc_set_mode\\', {mode:\\'' + k + '\\', enabled:' + (!on) + '})">' +
        (on ? '● ' : '○ ') + label + '</button>'
      ).join('') +
      (modes.followTarget ? '<span class="pill">跟随: ' + escapeHtml(modes.followTarget) + '</span>' : '') +
      (modes.guardPosition ? '<span class="pill">守卫半径: ' + escapeHtml(modes.guardRadius) + 'm</span>' : '');
    }

    function renderChat(recentChat) {
      const feed = document.getElementById('chatFeed');
      const list = Array.isArray(recentChat) ? recentChat : [];
      document.getElementById('chatCount').textContent = list.length + ' 条';
      if (!list.length) {
        feed.innerHTML = '<span style="color:var(--muted);font-size:12px">暂无聊天记录（进服后服内公屏/私聊消息会实时出现在这里）</span>';
        return;
      }
      const nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40;
      feed.innerHTML = list.map(c => {
        const time = c.timestamp ? new Date(c.timestamp).toLocaleTimeString() : '';
        const tag = c.whisper ? '<span class="badge info" style="font-size:10px;padding:1px 6px">私聊</span> ' : '';
        return '<div class="chat-msg ' + (c.whisper ? 'whisper' : '') + '">' +
          '<div class="meta"><span>' + tag + '<strong>' + escapeHtml(c.sender) + '</strong></span><span>' + escapeHtml(time) + '</span></div>' +
          '<div>' + escapeHtml(c.message) + '</div></div>';
      }).join('');
      if (nearBottom) feed.scrollTop = feed.scrollHeight;
    }

    function renderState(s, telemetry) {
      const badge = document.getElementById('connBadge');
      badge.textContent = s.connected ? '在线' : '离线';
      badge.className = 'badge ' + (s.connected ? 'ok' : 'off');
      document.getElementById('backendBadge').textContent = (s.backend || 'mineflayer') + (s.modLoader ? ' / ' + s.modLoader : '');

      if (telemetry) {
        document.getElementById('engineBadge').textContent =
          'Engine: ' + (telemetry.lastEngine || 'idle') + ' (fast:' + (telemetry.fastCommandHits || 0) + ' fb:' + (telemetry.fallbackTurns || 0) + ')';
        const sb = document.getElementById('sessionBadge');
        const aiLbl = document.getElementById('aiSessionLabel');
        if (telemetry.acpSessionId) {
          sb.style.display = 'inline-block';
          sb.textContent = 'ACP: ' + String(telemetry.acpSessionId).slice(0, 14) + (telemetry.acpSessionResumed ? ' (续接)' : '');
          aiLbl.textContent = '已连接 ACP 会话: ' + telemetry.acpSessionId;
          aiLbl.className = 'badge ok';
        } else {
          sb.style.display = 'none';
          aiLbl.textContent = 'Daemon 模式（支持 API 回退或 MCP 接入）';
          aiLbl.className = 'badge warn';
        }
      }

      if (s.activeTask) {
        const sec = Math.max(0, Math.round((Date.now() - (s.activeTask.startedAt || Date.now())) / 1000));
        document.getElementById('taskText').textContent = '正在执行：' + s.activeTask.name + ' (' + sec + 's)';
        document.getElementById('taskDetail').textContent = s.activeTask.detail || ('状态: ' + s.activeTask.status);
      } else if (s.modes && s.modes.followTarget) {
        document.getElementById('taskText').textContent = '正在跟随玩家：' + s.modes.followTarget;
        document.getElementById('taskDetail').textContent = '持续跟随模式开启中';
      } else if (s.modes && s.modes.guardPosition) {
        document.getElementById('taskText').textContent = '正在守卫区域（半径 ' + s.modes.guardRadius + 'm）';
        document.getElementById('taskDetail').textContent = '自动警戒附近敌对生物';
      } else {
        document.getElementById('taskText').textContent = s.connected ? '在线空闲待命中' : '尚未进入 Minecraft 服务器';
        document.getElementById('taskDetail').textContent = s.connected
          ? '可在服内聊天、AI 指挥台或 MCP 客户端随时下达任务'
          : '前往「服务器探测 & 加入/退出管理」配置或连接服务器';
      }

      document.getElementById('idVer').textContent = s.username + ' (' + s.version + ')';
      document.getElementById('posDim').textContent = '(' + Math.round(s.position.x) + ', ' + Math.round(s.position.y) + ', ' + Math.round(s.position.z) + ') · ' + s.dimension;
      document.getElementById('timeMood').textContent = s.dayPhase + ' · ' + (s.mood ? s.mood.mood : 'energetic');
      document.getElementById('hpText').textContent = s.health + ' / 20';
      document.getElementById('hpBar').style.width = Math.min(100, Math.max(0, (s.health / 20) * 100)) + '%';
      document.getElementById('foodText').textContent = s.food + ' / 20';
      document.getElementById('foodBar').style.width = Math.min(100, Math.max(0, (s.food / 20) * 100)) + '%';
      document.getElementById('heldText').textContent = s.heldItem || '空';

      renderModes(s.modes);
      renderChat(s.recentChat);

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

    function renderConnection(conn, servers) {
      lastConnection = conn;
      document.getElementById('targetServer').textContent =
        conn.backend === 'mod_bridge'
          ? 'ModBridge (' + (conn.modBridgeWsUrl || ':38476/ws') + ')'
          : conn.host + ':' + conn.port + ' (' + conn.auth + ')';

      const msa = document.getElementById('msaBanner');
      if (conn.lastAuthPrompt && conn.lastAuthPrompt.user_code) {
        msa.style.display = 'block';
        msa.innerHTML = '需要微软正版验证：请打开 <a href="' + escapeHtml(conn.lastAuthPrompt.verification_uri) + '" target="_blank" style="color:#fff;font-weight:700">' +
          escapeHtml(conn.lastAuthPrompt.verification_uri) + '</a> 并输入代码 <strong style="font-size:15px;letter-spacing:2px">' + escapeHtml(conn.lastAuthPrompt.user_code) + '</strong>';
      } else {
        msa.style.display = 'none';
      }

      const kb = document.getElementById('kickBanner');
      if (conn.lastKickReason && !conn.connected) {
        kb.style.display = 'block';
        kb.textContent = '最近连接提示：' + conn.lastKickReason;
      } else {
        kb.style.display = 'none';
      }

      if (!connectionFormInit) {
        connectionFormInit = true;
        document.getElementById('connBackend').value = conn.backend || 'mineflayer';
        document.getElementById('connAuth').value = conn.auth || 'offline';
        document.getElementById('connHost').value = conn.host || '127.0.0.1';
        document.getElementById('connPort').value = conn.port || 25565;
        document.getElementById('connUser').value = conn.username || 'GeminiPlayer';
        document.getElementById('connVersion').value = conn.version || '';
        document.getElementById('connOwners').value = (conn.owners || []).join(', ');
        document.getElementById('probeHost').value = conn.host || 'host.docker.internal';
        document.getElementById('probePort').value = conn.port || 25565;
        document.getElementById('bridgeWsUrl').value = 'ws://' + location.hostname + ':38476/ws';
        document.getElementById('bridgeBotUser').value = conn.username || 'GeminiPlayer';
      }

      const listEl = document.getElementById('savedServersList');
      const list = Array.isArray(servers) ? servers : [];
      if (!list.length) {
        listEl.innerHTML = '<span style="color:var(--muted)">暂无保存的服务器书签，连接时填写“常用服名称”即可保存。</span>';
        return;
      }
      listEl.innerHTML = list.map(sv =>
        '<div class="item-card">' +
          '<div><div style="font-weight:600">' + escapeHtml(sv.name) + ' <span class="badge">' + escapeHtml(sv.backend) + '</span></div>' +
          '<div style="color:var(--muted);font-size:11px">' + escapeHtml(sv.host) + ':' + escapeHtml(sv.port) + ' · ' + escapeHtml(sv.username) + ' (' + escapeHtml(sv.auth) + ')</div></div>' +
          '<div style="display:flex;gap:6px">' +
            '<button class="ok" onclick="quickJoinSaved(' + escapeHtml(JSON.stringify(sv)) + ')">连接</button>' +
            '<button class="danger" onclick="deleteSavedServer(\\'' + escapeHtml(sv.id) + '\\')">删</button>' +
          '</div>' +
        '</div>'
      ).join('');
    }

    async function refreshConnection() {
      const data = await api('/api/connection');
      if (data.connection) renderConnection(data.connection, data.servers);
    }

    async function runProbe() {
      const host = document.getElementById('probeHost').value.trim();
      const port = Number(document.getElementById('probePort').value || 25565);
      const btn = document.getElementById('probeBtn');
      const box = document.getElementById('probeResult');
      if (!host) return;
      btn.disabled = true;
      box.innerHTML = '正在向 <strong>' + escapeHtml(host) + ':' + port + '</strong> 发送 Minecraft SLP + 登录握手探测...';
      try {
        const res = await api('/api/probe', { method: 'POST', body: JSON.stringify({ host, port }) });
        const p = res.probe;
        lastProbe = p;
        if (!p.online) {
          box.innerHTML = '<div class="item-card" style="border-color:var(--danger)"><div><strong>服务器不可达</strong><div style="color:var(--muted);margin-top:4px">' +
            escapeHtml(p.recommendation) + '<br/>错误：' + escapeHtml(p.error || '') + '</div></div></div>';
          return;
        }
        const authBadge = p.onlineMode === true
          ? '<span class="badge warn">已开启正版验证 (microsoft)</span>'
          : p.onlineMode === false
            ? '<span class="badge ok">离线/免正版验证 (offline)</span>'
            : '<span class="badge">正版状态未知</span>';
        const modBadge = p.modded
          ? '<span class="badge info">Mod 服 · ' + escapeHtml(p.modLoader.toUpperCase()) + (p.modLoaderVersion ? ' ' + escapeHtml(p.modLoaderVersion) : '') + '</span>'
          : '<span class="badge ok">' + (p.modLoader === 'plugin' ? '插件服' : '原版/兼容服') + '</span>';
        box.innerHTML =
          '<div class="item-card active" style="display:block">' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">' +
              '<span class="badge ok">在线 · ' + escapeHtml(p.latencyMs) + 'ms</span>' +
              authBadge + modBadge +
              (p.geyserDetected ? '<span class="badge info">检测到 Geyser BE</span>' : '') +
            '</div>' +
            '<div class="kv"><span>版本 / 协议</span><span>' + escapeHtml(p.versionName || '-') + ' (proto ' + escapeHtml(p.protocolVersion || '-') + ')</span></div>' +
            '<div class="kv"><span>在线人数</span><span>' + (p.players ? escapeHtml(p.players.online + ' / ' + p.players.max) : '-') + '</span></div>' +
            '<div class="kv"><span>MOTD</span><span>' + escapeHtml(p.motd || '-') + '</span></div>' +
            '<div class="kv"><span>正版判定依据</span><span>' + escapeHtml(p.onlineModeHint) + '</span></div>' +
            (p.loginProbeMessage ? '<div class="kv"><span>登录阶段提示</span><span style="color:var(--warn)">' + escapeHtml(p.loginProbeMessage) + '</span></div>' : '') +
            (p.sampleMods && p.sampleMods.length ? '<div style="margin-top:6px"><span style="color:var(--muted);font-size:12px">检测到 Mod (' + escapeHtml(p.modCount || p.sampleMods.length) + ')：</span>' + p.sampleMods.map(m => '<span class="pill">' + escapeHtml(m) + '</span>').join('') + '</div>' : '') +
            '<div style="margin-top:8px;padding:8px;border-radius:8px;background:#0a0d14;color:var(--accent)">建议：' + escapeHtml(p.recommendation) + '</div>' +
          '</div>';
      } catch (e) {
        box.innerHTML = '<span style="color:var(--danger)">探测失败：' + escapeHtml(e.message) + '</span>';
      } finally {
        btn.disabled = false;
      }
    }

    function applyProbeToConnect() {
      if (!lastProbe) return;
      document.getElementById('connHost').value = lastProbe.host;
      document.getElementById('connPort').value = lastProbe.port;
      document.getElementById('connBackend').value = lastProbe.recommendedBackend;
      if (lastProbe.onlineMode === true) document.getElementById('connAuth').value = 'microsoft';
      else if (lastProbe.onlineMode === false) document.getElementById('connAuth').value = 'offline';
      const verMatch = String(lastProbe.versionName || '').match(/1\.\d+(?:\.\d+)?/);
      if (verMatch) {
        document.getElementById('connVersion').value = verMatch[0];
        const sel = document.getElementById('bridgeMcVer');
        if ([...sel.options].some(o => o.value === verMatch[0])) sel.value = verMatch[0];
      }
      if (['neoforge', 'forge', 'fabric'].includes(lastProbe.modLoader)) {
        document.getElementById('bridgeLoader').value = lastProbe.modLoader;
      }
      pushLog('[Probe] 已将探测结果自动填入连接与 Bridge 参数');
    }

    async function connectServer() {
      const payload = {
        backend: document.getElementById('connBackend').value,
        auth: document.getElementById('connAuth').value,
        host: document.getElementById('connHost').value.trim(),
        port: Number(document.getElementById('connPort').value || 25565),
        username: document.getElementById('connUser').value.trim(),
        version: document.getElementById('connVersion').value.trim(),
        owners: document.getElementById('connOwners').value.trim(),
        saveName: document.getElementById('connSaveName').value.trim(),
      };
      try {
        const res = await api('/api/connection/connect', { method: 'POST', body: JSON.stringify(payload) });
        if (res.connection) renderConnection(res.connection, res.servers);
        pushLog('[Connection] 已切换连接到 ' + payload.host + ':' + payload.port + ' (' + payload.backend + ')');
        await refresh();
      } catch (e) {
        pushLog('[Connection Error] ' + e.message);
      }
    }

    async function quickJoinSaved(sv) {
      document.getElementById('connBackend').value = sv.backend;
      document.getElementById('connAuth').value = sv.auth;
      document.getElementById('connHost').value = sv.host;
      document.getElementById('connPort').value = sv.port;
      document.getElementById('connUser').value = sv.username;
      document.getElementById('connVersion').value = sv.version || '';
      document.getElementById('connOwners').value = (sv.owners || []).join(', ');
      document.getElementById('connSaveName').value = '';
      await connectServer();
    }

    async function disconnectServer() {
      const res = await api('/api/connection/disconnect', { method: 'POST', body: '{}' });
      if (res.connection) renderConnection(res.connection, undefined);
      pushLog('[Connection] Bot 已手动退出当前服务器');
      await refresh();
    }

    async function deleteSavedServer(id) {
      const res = await api('/api/servers/' + encodeURIComponent(id), { method: 'DELETE' });
      if (lastConnection) renderConnection(lastConnection, res.servers);
    }

    // ==================== MODPACK UPLOAD & BRIDGE GENERATOR ====================
    const dz = document.getElementById('dropzone');
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault(); dz.classList.remove('drag');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) handleModpackFile(e.dataTransfer.files[0]);
    });

    async function handleModpackFile(file) {
      if (!file) return;
      const box = document.getElementById('modpackAnalysis');
      box.innerHTML = '正在上传并解析 <strong>' + escapeHtml(file.name) + '</strong> (' + Math.round(file.size / 1024) + ' KB)...';
      try {
        const res = await fetch('/api/modpack/analyze', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/octet-stream',
            'X-Filename': encodeURIComponent(file.name),
          },
          body: file,
        });
        if (res.status === 401) { showAuth(); return; }
        const data = await res.json();
        if (!data.ok) throw new Error(data.message || '解析失败');
        const a = data.analysis;
        if (a.modLoader) document.getElementById('bridgeLoader').value = a.modLoader;
        if (a.recommendedBuildVersion) {
          const sel = document.getElementById('bridgeMcVer');
          if ([...sel.options].some(o => o.value === a.recommendedBuildVersion)) sel.value = a.recommendedBuildVersion;
        }
        box.innerHTML =
          '<div class="item-card active" style="display:block">' +
            '<div style="font-weight:600;margin-bottom:6px">' + escapeHtml(a.packName || a.fileName) + ' <span class="badge info">' + escapeHtml(a.packFormat) + '</span></div>' +
            '<div class="kv"><span>识别 MC 版本</span><span>' + escapeHtml(a.mcVersion || '未识别（推荐 ' + a.recommendedBuildVersion + '）') + '</span></div>' +
            '<div class="kv"><span>加载器</span><span>' + escapeHtml((a.modLoader || '未识别').toUpperCase()) + (a.modLoaderVersion ? ' ' + escapeHtml(a.modLoaderVersion) : '') + '</span></div>' +
            '<div class="kv"><span>模组数量 / Java</span><span>' + escapeHtml(a.modCount) + ' mods · Java ' + escapeHtml(a.javaVersion) + '</span></div>' +
            (a.notes && a.notes.length ? '<div style="margin-top:6px;color:var(--warn);font-size:12px">' + a.notes.map(escapeHtml).join('<br/>') + '</div>' : '') +
            (a.sampleMods && a.sampleMods.length ? '<div style="margin-top:6px">' + a.sampleMods.slice(0, 12).map(m => '<span class="pill">' + escapeHtml(m) + '</span>').join('') + '</div>' : '') +
          '</div>';
      } catch (e) {
        box.innerHTML = '<span style="color:var(--danger)">解析失败：' + escapeHtml(e.message) + '</span>';
      }
    }

    async function downloadBridgeBundle() {
      const btn = document.getElementById('genBundleBtn');
      btn.disabled = true;
      try {
        const res = await fetch('/api/mod-bridge/bundle', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            loader: document.getElementById('bridgeLoader').value,
            mcVersion: document.getElementById('bridgeMcVer').value,
            wsUrl: document.getElementById('bridgeWsUrl').value.trim(),
            botUsername: document.getElementById('bridgeBotUser').value.trim(),
          }),
        });
        if (res.status === 401) { showAuth(); return; }
        if (!res.ok) throw new Error('生成失败 HTTP ' + res.status);
        const blob = await res.blob();
        const cd = res.headers.get('content-disposition') || '';
        const match = cd.match(/filename="([^"]+)"/);
        const name = match ? match[1] : 'mc-gemini-bridge.zip';
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = name; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        pushLog('[Bridge] 已生成并下载伴生桥接包: ' + name);
      } catch (e) {
        pushLog('[Bridge Error] ' + e.message);
      } finally {
        btn.disabled = false;
      }
    }

    // ==================== AI COMMAND & PERSONAS (GEMS) ====================
    async function refreshPersonas() {
      const data = await api('/api/personas');
      renderPersonas(data.personas || [], data.activePersonaId);
    }

    function renderPersonas(personas, activeId) {
      const el = document.getElementById('personaList');
      if (!personas.length) {
        el.innerHTML = '<span style="color:var(--muted)">暂无人格预设</span>';
        return;
      }
      el.innerHTML = personas.map(p => {
        const isActive = p.id === activeId;
        return '<div class="item-card ' + (isActive ? 'active' : '') + '">' +
          '<div style="min-width:0;flex:1"><div style="font-weight:600">' + escapeHtml(p.name) + (isActive ? ' <span class="badge ok">当前启用</span>' : '') + '</div>' +
          '<div style="color:var(--muted);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escapeHtml(p.prompt) + '</div></div>' +
          '<div style="display:flex;gap:6px;flex-shrink:0">' +
            (isActive ? '' : '<button class="ok" onclick="activatePersona(\\'' + escapeHtml(p.id) + '\\')">启用</button>') +
            (personas.length > 1 ? '<button class="danger" onclick="deletePersona(\\'' + escapeHtml(p.id) + '\\')">删</button>' : '') +
          '</div>' +
        '</div>';
      }).join('');
    }

    async function savePersona(activate) {
      const name = document.getElementById('personaName').value.trim();
      const prompt = document.getElementById('personaPrompt').value.trim();
      if (!name || !prompt) return;
      const data = await api('/api/personas', { method: 'POST', body: JSON.stringify({ name, prompt, activate }) });
      renderPersonas(data.personas || [], data.activePersonaId);
      document.getElementById('personaName').value = '';
      document.getElementById('personaPrompt').value = '';
      pushLog('[Persona] 已保存人格预设：' + name);
    }

    async function activatePersona(id) {
      const data = await api('/api/personas/activate', { method: 'POST', body: JSON.stringify({ id }) });
      renderPersonas(data.personas || [], data.activePersonaId);
      pushLog('[Persona] 已切换当前启用人格：' + (data.persona ? data.persona.name : id));
    }

    async function deletePersona(id) {
      const data = await api('/api/personas/' + encodeURIComponent(id), { method: 'DELETE' });
      renderPersonas(data.personas || [], data.activePersonaId);
    }

    function appendAiBubble(role, text) {
      const feed = document.getElementById('aiFeed');
      const div = document.createElement('div');
      div.className = 'ai-bubble ' + role;
      div.textContent = text;
      feed.appendChild(div);
      feed.scrollTop = feed.scrollHeight;
    }

    async function sendAiPrompt() {
      const input = document.getElementById('aiPromptInput');
      const btn = document.getElementById('aiSendBtn');
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      appendAiBubble('user', text);
      btn.disabled = true;
      try {
        const res = await api('/api/acp/prompt', { method: 'POST', body: JSON.stringify({ text }) });
        const meta = res.engine ? '[' + res.engine + (res.toolCalls && res.toolCalls.length ? ' · ' + res.toolCalls.join(', ') : '') + ']\\n' : '';
        appendAiBubble('bot', meta + (res.reply || JSON.stringify(res)));
        await refresh();
      } catch (e) {
        appendAiBubble('bot', '发送失败：' + e.message);
      } finally {
        btn.disabled = false;
      }
    }

    async function refresh() {
      const [st, tel, conn] = await Promise.all([
        api('/state'),
        api('/telemetry').catch(() => ({ telemetry: null })),
        api('/api/connection').catch(() => ({ connection: null, servers: [] })),
      ]);
      if (st.state) renderState(st.state, tel.telemetry);
      if (conn.connection) renderConnection(conn.connection, conn.servers);
    }

    function boot() {
      stopLiveConnections();
      if (!token) { showAuth(); return; }
      refresh().catch(() => {});
      refreshPersonas().catch(() => {});
      es = new EventSource('/events?token=' + encodeURIComponent(token));
      es.addEventListener('bot_event', (e) => {
        try {
          const ev = JSON.parse(e.data);
          pushLog('[' + ev.type + '] ' + ev.summary);
          refresh().catch(() => {});
        } catch {}
      });
      es.onerror = () => {
        if (!token) stopLiveConnections();
      };
      pollTimer = setInterval(() => { if (token) refresh().catch(() => {}); }, 4000);
    }
    boot();
  </script>
</body>
</html>
`;
