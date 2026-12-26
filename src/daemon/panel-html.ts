/**
 * Zero-dependency, offline-capable Web Control Panel served directly by BotDaemonServer.
 * Designed with Material Design 3 (tonal surfaces, pill chips, expressive rounding, snackbars)
 * and Apple Human Interface Guidelines (vibrant frosted glass, segmented controls, tabular
 * typography, adaptive Light/Dark themes, and clean Bento visual hierarchy).
 */
export const CONTROL_PANEL_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <title>mc-gemini-acp Control Panel</title>
  <style>
    :root {
      color-scheme: light dark;
      /* Light theme: Apple System Grouped + Material 3 Tonal Palette */
      --bg: #f5f5f7;
      --bg-mesh-1: rgba(0, 113, 227, 0.06);
      --bg-mesh-2: rgba(103, 80, 164, 0.055);
      --glass: rgba(255, 255, 255, 0.78);
      --surface: #ffffff;
      --surface-tonal: #f0f2f7;
      --surface-elevated: #ffffff;
      --hairline: rgba(60, 60, 67, 0.12);
      --hairline-strong: rgba(60, 60, 67, 0.22);
      --text: #1d1d1f;
      --text-secondary: #515868;
      --text-tertiary: #86868b;
      --primary: #0071e3;
      --primary-hover: #0077ed;
      --primary-tonal: rgba(0, 113, 227, 0.11);
      --primary-on: #ffffff;
      --secondary: #6750a4;
      --secondary-tonal: rgba(103, 80, 164, 0.11);
      --ok: #1d8f4e;
      --ok-tonal: rgba(29, 143, 78, 0.12);
      --warn: #b86e00;
      --warn-tonal: rgba(245, 158, 11, 0.14);
      --danger: #d92d4b;
      --danger-tonal: rgba(217, 45, 75, 0.11);
      --shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 12px rgba(15, 23, 42, 0.035);
      --shadow-md: 0 2px 6px rgba(15, 23, 42, 0.05), 0 12px 32px rgba(15, 23, 42, 0.07);
      --radar-bg: #f4f6fa;
      --radar-ring: rgba(60, 60, 67, 0.13);
      --radar-label: #475569;
      --radar-self: #0071e3;
      --radius-xl: 22px;
      --radius-lg: 16px;
      --radius-md: 12px;
      --radius-pill: 9999px;
      --ease: cubic-bezier(0.2, 0.8, 0.2, 1);
    }

    :root[data-theme="dark"] {
      --bg: #0b0d12;
      --bg-mesh-1: rgba(64, 156, 255, 0.10);
      --bg-mesh-2: rgba(167, 139, 250, 0.08);
      --glass: rgba(20, 23, 33, 0.78);
      --surface: #151924;
      --surface-tonal: #1d2231;
      --surface-elevated: #1c2130;
      --hairline: rgba(255, 255, 255, 0.09);
      --hairline-strong: rgba(255, 255, 255, 0.17);
      --text: #f3f5fa;
      --text-secondary: #a6b0c3;
      --text-tertiary: #737f96;
      --primary: #4da3ff;
      --primary-hover: #6ab3ff;
      --primary-tonal: rgba(77, 163, 255, 0.16);
      --primary-on: #071424;
      --secondary: #b69df8;
      --secondary-tonal: rgba(182, 157, 248, 0.16);
      --ok: #34d399;
      --ok-tonal: rgba(52, 211, 153, 0.16);
      --warn: #fbbf24;
      --warn-tonal: rgba(251, 191, 36, 0.16);
      --danger: #fb7185;
      --danger-tonal: rgba(251, 113, 133, 0.16);
      --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.28), 0 8px 20px rgba(0, 0, 0, 0.22);
      --shadow-md: 0 4px 12px rgba(0, 0, 0, 0.35), 0 18px 40px rgba(0, 0, 0, 0.34);
      --radar-bg: #0d111a;
      --radar-ring: rgba(255, 255, 255, 0.10);
      --radar-label: #cbd5e1;
      --radar-self: #ffffff;
    }

    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body { margin: 0; padding: 0; min-height: 100%; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", system-ui, sans-serif;
      background-color: var(--bg);
      background-image:
        radial-gradient(900px 480px at 10% -5%, var(--bg-mesh-1), transparent 60%),
        radial-gradient(800px 460px at 92% 0%, var(--bg-mesh-2), transparent 60%);
      background-attachment: fixed;
      color: var(--text);
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    .num { font-variant-numeric: tabular-nums; }

    /* Frosted Glass Sticky Navigation Bar (Apple HIG + M3 Top App Bar) */
    header.topbar {
      position: sticky; top: 0; z-index: 20;
      background: var(--glass);
      backdrop-filter: saturate(180%) blur(22px);
      -webkit-backdrop-filter: saturate(180%) blur(22px);
      border-bottom: 1px solid var(--hairline);
    }
    .topbar-inner {
      max-width: 1480px; margin: 0 auto; padding: 12px 20px;
      display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap;
    }
    .brand { display: flex; align-items: center; gap: 11px; min-width: 0; }
    .brand-mark {
      width: 34px; height: 34px; border-radius: 10px;
      background: linear-gradient(135deg, var(--primary), var(--secondary));
      color: #fff; display: grid; place-items: center; flex-shrink: 0;
      box-shadow: 0 4px 12px rgba(0, 113, 227, 0.28);
    }
    .brand-title { font-size: 16px; font-weight: 700; letter-spacing: -0.02em; white-space: nowrap; }
    .status-strip { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

    /* Apple Segmented Control / M3 Navigation Pills (unified globally across nav & cards) */
    .segmented {
      display: inline-flex; align-items: center; gap: 4px;
      padding: 4px; border-radius: var(--radius-pill);
      background: var(--surface-tonal); border: 1px solid var(--hairline);
      overflow-x: auto; max-width: 100%; scrollbar-width: none;
    }
    .segmented::-webkit-scrollbar { display: none; }
    .segmented.block { display: flex; width: 100%; }
    .segmented.block button { flex: 1; justify-content: center; }
    .segmented button {
      font-family: inherit;
      border: 0; background: transparent; color: var(--text-secondary);
      padding: 7px 14px; border-radius: var(--radius-pill);
      font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap;
      display: inline-flex; align-items: center; gap: 6px;
      transition: background .18s var(--ease), color .18s var(--ease), box-shadow .18s var(--ease), transform .12s var(--ease);
    }
    .segmented button:hover { color: var(--text); }
    .segmented button:active { transform: scale(0.98); }
    .segmented button.active {
      background: var(--surface); color: var(--text);
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08), 0 0 0 1px var(--hairline);
    }

    .topbar-actions { display: flex; align-items: center; gap: 8px; }

    /* M3 Badges & Status Chips */
    .chip {
      display: inline-flex; align-items: center; gap: 5px;
      font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: var(--radius-pill);
      background: var(--surface-tonal); color: var(--text-secondary);
      border: 1px solid transparent; white-space: nowrap;
    }
    .chip.ok { background: var(--ok-tonal); color: var(--ok); }
    .chip.off { background: var(--danger-tonal); color: var(--danger); }
    .chip.warn { background: var(--warn-tonal); color: var(--warn); }
    .chip.info { background: var(--primary-tonal); color: var(--primary); }
    .chip.purple { background: var(--secondary-tonal); color: var(--secondary); }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; display: inline-block; }
    .chip.ok .dot { box-shadow: 0 0 0 3px var(--ok-tonal); }

    /* Buttons (M3 Filled, Tonal, Outlined, Destructive) */
    button.btn {
      font-family: inherit; font-size: 13px; font-weight: 600;
      border-radius: var(--radius-pill); padding: 9px 16px; min-height: 38px;
      border: 1px solid var(--hairline); background: var(--surface-tonal); color: var(--text);
      cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      transition: background .16s var(--ease), border-color .16s var(--ease), transform .12s var(--ease), box-shadow .16s var(--ease);
    }
    button.btn:hover:not(:disabled) { border-color: var(--hairline-strong); filter: brightness(1.03); }
    button.btn:active:not(:disabled) { transform: scale(0.975); }
    button.btn:disabled { opacity: 0.55; cursor: not-allowed; }
    button.btn.filled { background: var(--primary); color: var(--primary-on); border-color: transparent; box-shadow: 0 2px 10px rgba(0, 113, 227, 0.25); }
    button.btn.filled:hover:not(:disabled) { background: var(--primary-hover); }
    button.btn.tonal { background: var(--primary-tonal); color: var(--primary); border-color: transparent; }
    button.btn.ok { background: var(--ok-tonal); color: var(--ok); border-color: transparent; }
    button.btn.danger { background: var(--danger-tonal); color: var(--danger); border-color: transparent; }
    button.btn.icon-only { width: 38px; padding: 0; border-radius: 50%; }
    button.btn.sm { min-height: 32px; padding: 5px 12px; font-size: 12px; }

    /* Banners */
    .banners { max-width: 1480px; margin: 12px auto 0; padding: 0 20px; display: flex; flex-direction: column; gap: 8px; }
    .banner {
      display: none; padding: 12px 16px; border-radius: var(--radius-lg);
      font-size: 13px; font-weight: 500; align-items: center; gap: 10px;
      box-shadow: var(--shadow-sm);
    }
    .banner.warn { background: var(--warn-tonal); color: var(--warn); border: 1px solid rgba(245, 158, 11, 0.3); }
    .banner.danger { background: var(--danger-tonal); color: var(--danger); border: 1px solid rgba(217, 45, 75, 0.28); }
    .banner a { color: inherit; font-weight: 700; text-decoration: underline; }

    /* Main Container & Bento Grids */
    .wrap { max-width: 1480px; margin: 0 auto; padding: 18px 20px 44px; }
    .tab-pane { display: none; animation: fadeIn .22s var(--ease); }
    .tab-pane.active { display: block; }
    @keyframes fadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }

    .bento-3 { display: grid; grid-template-columns: 340px minmax(0, 1fr) 360px; gap: 16px; align-items: start; }
    .bento-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: start; }
    @media (max-width: 1180px) { .bento-3 { grid-template-columns: 330px minmax(0, 1fr); } .bento-3 > :last-child { grid-column: 1 / -1; } }
    @media (max-width: 860px) { .bento-3, .bento-2 { grid-template-columns: 1fr; } .topbar-inner { padding: 10px 14px; } .wrap { padding: 14px; } }

    .stack { display: flex; flex-direction: column; gap: 16px; }

    /* M3 Surface Cards */
    .card {
      background: var(--surface); border: 1px solid var(--hairline);
      border-radius: var(--radius-xl); padding: 18px;
      box-shadow: var(--shadow-sm);
    }
    .card-head {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      margin-bottom: 14px;
    }
    .card-title {
      margin: 0; font-size: 15px; font-weight: 700; letter-spacing: -0.015em;
      color: var(--text); display: inline-flex; align-items: center; gap: 8px;
    }
    .card-title svg { color: var(--primary); flex-shrink: 0; }
    .section-label {
      font-size: 12px; font-weight: 600; color: var(--text-tertiary);
      margin: 16px 0 8px; letter-spacing: 0.01em;
    }

    /* Hero Activity Card */
    .hero-card {
      padding: 15px 16px; border-radius: var(--radius-lg);
      background: linear-gradient(135deg, var(--primary-tonal), var(--secondary-tonal));
      border: 1px solid var(--hairline); margin-bottom: 14px;
    }
    .hero-kicker { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--primary); margin-bottom: 4px; }
    .hero-title { font-size: 16px; font-weight: 700; letter-spacing: -0.015em; color: var(--text); }
    .hero-sub { font-size: 12.5px; color: var(--text-secondary); margin-top: 4px; }

    /* Apple Grouped Inset List & Feature Rows */
    .inset-group {
      background: var(--surface-tonal); border-radius: var(--radius-lg);
      padding: 4px 14px; border: 1px solid var(--hairline);
    }
    .kv {
      display: flex; justify-content: space-between; align-items: center; gap: 10px;
      padding: 8px 0; font-size: 13px; border-bottom: 1px solid var(--hairline);
    }
    .kv:last-child { border-bottom: 0; }
    .kv span:first-child { color: var(--text-secondary); flex-shrink: 0; }
    .kv span:last-child { font-weight: 600; text-align: right; word-break: break-word; }
    .info-row {
      padding: 10px 0; border-bottom: 1px solid var(--hairline);
      display: flex; flex-direction: column; gap: 2px;
    }
    .info-row:last-child { border-bottom: 0; }
    .info-row .info-t { font-size: 13px; font-weight: 700; color: var(--text); }
    .info-row .info-d { font-size: 12px; color: var(--text-secondary); line-height: 1.5; }

    /* Vitals Progress Bars */
    .vitals { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 12px; }
    .vital-box {
      background: var(--surface-tonal); border-radius: var(--radius-md);
      padding: 10px 12px; border: 1px solid var(--hairline);
    }
    .vital-top { display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 6px; }
    .vital-top span:first-child { color: var(--text-secondary); font-weight: 600; }
    .vital-top span:last-child { font-weight: 700; }
    .bar { height: 7px; border-radius: var(--radius-pill); background: var(--hairline); overflow: hidden; }
    .bar > div { height: 100%; border-radius: var(--radius-pill); transition: width .3s var(--ease); }
    .bar .hp { background: linear-gradient(90deg, #ff4d6d, var(--danger)); }
    .bar .food { background: linear-gradient(90deg, #f59e0b, #fbbf24); }

    /* M3 Filter Chips for Autonomous Modes */
    .chip-group { display: flex; flex-wrap: wrap; gap: 7px; }
    .filter-chip {
      font-family: inherit; font-size: 12.5px; font-weight: 600;
      padding: 6px 12px; border-radius: var(--radius-pill);
      border: 1px solid var(--hairline); background: var(--surface); color: var(--text-secondary);
      cursor: pointer; display: inline-flex; align-items: center; gap: 5px;
      transition: all .16s var(--ease);
    }
    .filter-chip:hover { border-color: var(--hairline-strong); color: var(--text); }
    .filter-chip.on { background: var(--ok-tonal); border-color: transparent; color: var(--ok); }

    .action-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; }

    /* Forms & Inputs (Apple Rounded Inset + M3 Focus Ring) */
    .form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    @media (max-width: 640px) { .form-grid { grid-template-columns: 1fr; } }
    label.field { display: flex; flex-direction: column; gap: 5px; font-size: 12px; font-weight: 600; color: var(--text-secondary); }
    input, select, textarea {
      width: 100%; font-family: inherit; font-size: 13.5px;
      background: var(--surface-tonal); color: var(--text);
      border: 1px solid var(--hairline); border-radius: var(--radius-md);
      padding: 9px 12px; outline: none; min-height: 40px;
      transition: border-color .16s var(--ease), box-shadow .16s var(--ease), background .16s var(--ease);
    }
    select {
      appearance: none; -webkit-appearance: none; cursor: pointer;
      padding-right: 34px;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%2386868b' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
      background-repeat: no-repeat;
      background-position: right 11px center;
    }
    input:focus, select:focus, textarea:focus {
      background-color: var(--surface); border-color: var(--primary);
      box-shadow: 0 0 0 3px var(--primary-tonal);
    }
    ::-webkit-scrollbar { width: 6px; height: 6px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: var(--hairline-strong); border-radius: 999px; }
    textarea { resize: vertical; min-height: 104px; line-height: 1.5; }
    .composer { display: flex; gap: 8px; align-items: center; margin-top: 12px; }
    .composer input { border-radius: var(--radius-pill); padding-left: 14px; }

    /* Chat & AI Bubbles (Apple Messages Aesthetic) */
    .chat-feed, .ai-feed {
      max-height: 360px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px;
      padding: 4px 2px;
    }
    .msg-bubble {
      padding: 9px 13px; border-radius: 16px; font-size: 13.5px;
      background: var(--surface-tonal); border: 1px solid var(--hairline);
      word-break: break-word; max-width: 94%;
    }
    .msg-bubble.whisper { background: var(--secondary-tonal); border-color: transparent; }
    .msg-bubble .meta {
      display: flex; justify-content: space-between; align-items: center; gap: 10px;
      font-size: 11.5px; color: var(--text-tertiary); margin-bottom: 3px;
    }
    .msg-bubble .sender { font-weight: 700; color: var(--text); }
    .ai-bubble {
      padding: 10px 14px; border-radius: 18px; font-size: 13.5px;
      white-space: pre-wrap; word-break: break-word; max-width: 88%; line-height: 1.55;
    }
    .ai-bubble.user {
      background: var(--primary); color: var(--primary-on);
      align-self: flex-end; border-bottom-right-radius: 6px;
    }
    .ai-bubble.bot {
      background: var(--surface-tonal); color: var(--text); border: 1px solid var(--hairline);
      align-self: flex-start; border-bottom-left-radius: 6px;
    }

    /* Radar Canvas */
    .radar-wrap { position: relative; border-radius: var(--radius-lg); overflow: hidden; border: 1px solid var(--hairline); background: var(--radar-bg); }
    canvas#radar { width: 100%; height: 240px; display: block; }
    .radar-legend { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 8px; font-size: 11.5px; color: var(--text-secondary); }
    .legend-dot { display: inline-flex; align-items: center; gap: 5px; }
    .legend-dot i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }

    /* Lists, Pills, Log Items */
    .list { max-height: 280px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
    .pill {
      display: inline-flex; align-items: center; gap: 4px;
      padding: 4px 10px; margin: 2px; border-radius: var(--radius-pill);
      background: var(--surface-tonal); border: 1px solid var(--hairline);
      font-size: 12px; font-weight: 500;
    }
    .log-item {
      padding: 8px 11px; border-radius: var(--radius-md);
      background: var(--surface-tonal); font-size: 12px; color: var(--text-secondary);
      border-left: 3px solid var(--primary); word-break: break-word;
    }
    .step-row { padding: 7px 10px; border-radius: var(--radius-md); background: var(--surface-tonal); font-size: 13px; display: flex; align-items: center; gap: 8px; }
    .step-done { color: var(--ok); text-decoration: line-through; opacity: 0.78; }
    .step-in_progress { color: var(--primary); font-weight: 700; }

    .item-card {
      padding: 12px 14px; border-radius: var(--radius-lg);
      background: var(--surface-tonal); border: 1px solid var(--hairline);
      display: flex; justify-content: space-between; align-items: center; gap: 12px;
      transition: border-color .16s var(--ease);
    }
    .item-card.active { border-color: var(--ok); background: var(--ok-tonal); }

    /* Modpack Dropzone */
    .dropzone {
      border: 2px dashed var(--hairline-strong); border-radius: var(--radius-xl);
      padding: 30px 18px; text-align: center; background: var(--surface-tonal);
      cursor: pointer; transition: all .2s var(--ease);
    }
    .dropzone:hover, .dropzone.drag { border-color: var(--primary); background: var(--primary-tonal); }
    .dropzone-icon {
      width: 44px; height: 44px; border-radius: 14px; margin: 0 auto 10px;
      background: var(--primary-tonal); color: var(--primary); display: grid; place-items: center;
    }

    /* Auth Modal (Apple Sheet) */
    #authOverlay {
      position: fixed; inset: 0; z-index: 40; display: none;
      align-items: center; justify-content: center;
      background: rgba(10, 12, 18, 0.55);
      backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
    }
    #authBox {
      width: 400px; max-width: 92vw; background: var(--surface);
      border: 1px solid var(--hairline); border-radius: 24px;
      padding: 24px; box-shadow: var(--shadow-md);
    }

    /* M3 Linear Progress Bar */
    .progress-box {
      display: none; margin-top: 12px; padding: 12px 14px;
      border-radius: var(--radius-lg); background: var(--surface-tonal);
      border: 1px solid var(--hairline);
    }
    .progress-box.show { display: block; animation: fadeIn .18s var(--ease); }
    .progress-top { display: flex; justify-content: space-between; align-items: center; gap: 10px; font-size: 12.5px; margin-bottom: 8px; }
    .progress-stage { font-weight: 600; color: var(--text); }
    .progress-pct { font-weight: 700; color: var(--primary); font-variant-numeric: tabular-nums; }
    .progress-track { height: 8px; border-radius: var(--radius-pill); background: var(--hairline); overflow: hidden; position: relative; }
    .progress-fill {
      height: 100%; width: 0%; border-radius: var(--radius-pill);
      background: linear-gradient(90deg, var(--primary), var(--secondary));
      transition: width .28s var(--ease);
    }
    .progress-fill.done { background: linear-gradient(90deg, #10b981, var(--ok)); }
    .progress-fill.fail { background: var(--danger); }
    .progress-fill.indet {
      background-size: 200% 100%;
      animation: shimmer 1.4s linear infinite;
    }
    @keyframes shimmer { 0% { filter: brightness(0.95); } 50% { filter: brightness(1.18); } 100% { filter: brightness(0.95); } }
    .build-log {
      margin-top: 10px; max-height: 145px; overflow-y: auto;
      padding: 8px 10px; border-radius: var(--radius-md);
      background: var(--radar-bg); border: 1px solid var(--hairline);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11px; line-height: 1.45; color: var(--text-secondary);
      white-space: pre-wrap; word-break: break-all; display: none;
    }
    .build-log.show { display: block; }

    /* M3 Floating Snackbar / Apple HUD Toast */
    #toast {
      position: fixed; left: 50%; bottom: 24px; z-index: 50;
      transform: translate(-50%, 16px); opacity: 0; pointer-events: none;
      background: var(--text); color: var(--bg);
      padding: 10px 18px; border-radius: var(--radius-pill);
      font-size: 13px; font-weight: 600; box-shadow: var(--shadow-md);
      transition: opacity .22s var(--ease), transform .22s var(--ease);
      max-width: 90vw; text-align: center;
    }
    #toast.show { opacity: 1; transform: translate(-50%, 0); }

    .empty-hint { font-size: 13px; color: var(--text-tertiary); padding: 8px 2px; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 0.9em; background: var(--surface-tonal); padding: 1px 5px; border-radius: 5px; }
  </style>
</head>
<body>
  <div id="authOverlay">
    <div id="authBox">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">
        <div class="brand-mark">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
        </div>
        <h2 style="margin:0;font-size:18px;font-weight:700">连接控制面板</h2>
      </div>
      <p style="font-size:13px;color:var(--text-secondary);margin:0 0 14px">输入启动日志或 <code>.env</code> 中的 <code>DAEMON_TOKEN</code> 即可解锁实时控制与管理功能。</p>
      <div class="composer" style="margin-top:0">
        <input id="tokenInput" type="password" placeholder="粘贴 Bearer Token" onkeydown="if(event.key==='Enter')saveToken()" />
        <button class="btn filled" onclick="saveToken()">连接</button>
      </div>
    </div>
  </div>

  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
        </div>
        <div>
          <div class="brand-title">mc-gemini-acp 控制面板</div>
          <div class="status-strip" style="margin-top:2px">
            <span id="connBadge" class="chip off"><i class="dot"></i>未连接</span>
            <span id="backendBadge" class="chip">-</span>
            <span id="engineBadge" class="chip num">Engine: -</span>
            <span id="sessionBadge" class="chip info" style="display:none">ACP: -</span>
          </div>
        </div>
      </div>

      <nav class="segmented" role="tablist" aria-label="功能分区">
        <button class="active" data-tab="live" onclick="switchTab('live')">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polygon points="10 8 16 12 10 16 10 8"/></svg>
          实时监控
        </button>
        <button data-tab="ai" onclick="switchTab('ai')">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8z"/></svg>
          AI 指挥 &amp; 人格
        </button>
        <button data-tab="servers" onclick="switchTab('servers')">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/><line x1="6" y1="6.5" x2="6.01" y2="6.5"/><line x1="6" y1="17.5" x2="6.01" y2="17.5"/></svg>
          探测 &amp; 服务器
        </button>
        <button data-tab="modpack" onclick="switchTab('modpack')">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
          整合包 Bridge
        </button>
      </nav>

      <div class="topbar-actions">
        <button class="btn danger sm" onclick="callTool('mc_stop', {})">紧急停止</button>
        <button id="themeBtn" class="btn icon-only" title="切换浅色 / 深色主题" onclick="toggleTheme()" aria-label="切换主题">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>
        </button>
        <button class="btn sm" onclick="clearToken()">Token</button>
      </div>
    </div>
  </header>

  <div class="banners">
    <div id="msaBanner" class="banner warn"></div>
    <div id="kickBanner" class="banner danger"></div>
  </div>

  <main class="wrap">
    <!-- ==================== TAB 1: LIVE MONITOR & SERVER CHAT ==================== -->
    <div id="tab-live" class="tab-pane active">
      <div class="bento-3">
        <div class="stack">
          <section class="card">
            <div class="card-head">
              <h2 class="card-title">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
                Bot 当前动态
              </h2>
              <span id="timeMood" class="chip purple">-</span>
            </div>

            <div class="hero-card">
              <div class="hero-kicker">正在执行</div>
              <div class="hero-title num" id="taskText">空闲待命中</div>
              <div class="hero-sub" id="taskDetail">等待玩家聊天、AI 指令或 MCP 工具调用</div>
            </div>

            <div class="inset-group">
              <div class="kv"><span>玩家 ID / 版本</span><span id="idVer" class="num">-</span></div>
              <div class="kv"><span>目标服务器</span><span id="targetServer" class="num">-</span></div>
              <div class="kv"><span>坐标 / 维度</span><span id="posDim" class="num">-</span></div>
              <div class="kv"><span>主手装备</span><span id="heldText">空</span></div>
            </div>

            <div class="vitals">
              <div class="vital-box">
                <div class="vital-top"><span>生命值</span><span id="hpText" class="num">0 / 20</span></div>
                <div class="bar"><div id="hpBar" class="hp" style="width:0%"></div></div>
              </div>
              <div class="vital-box">
                <div class="vital-top"><span>饱食度</span><span id="foodText" class="num">0 / 20</span></div>
                <div class="bar"><div id="foodBar" class="food" style="width:0%"></div></div>
              </div>
            </div>

            <div class="section-label">后台自主模式</div>
            <div id="modePills" class="chip-group"></div>

            <div class="section-label">快捷动作</div>
            <div class="action-grid">
              <button class="btn tonal sm" onclick="callTool('mc_store_shared', {radius:24})">分类存共享箱</button>
              <button class="btn tonal sm" onclick="callTool('mc_equip_best_gear', {})">换最强装备</button>
              <button class="btn sm" onclick="callTool('mc_sleep', {})">找床睡觉</button>
              <button class="btn sm" onclick="callTool('mc_set_mode', {mode:'guard',enabled:true,guardRadius:12})">原地守卫</button>
              <button class="btn sm" onclick="callTool('mc_go_to_surface', {})">安全回地表</button>
              <button class="btn danger sm" onclick="callTool('mc_stop', {})">停止当前动作</button>
            </div>
          </section>
        </div>

        <div class="stack">
          <section class="card">
            <div class="card-head">
              <h2 class="card-title">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
                服务器实时聊天
              </h2>
              <span id="chatCount" class="chip num">0 条</span>
            </div>
            <div id="chatFeed" class="chat-feed">
              <div class="empty-hint">暂无聊天记录，进服后公屏与私聊消息会实时同步到这里。</div>
            </div>
            <div class="composer">
              <input id="whisperTarget" placeholder="私聊对象（留空公屏）" style="max-width:155px" />
              <input id="chatInput" placeholder="以 Bot 身份在服里说话..." onkeydown="if(event.key==='Enter')sendChat()" />
              <button class="btn filled sm" onclick="sendChat()">发送</button>
            </div>
          </section>

          <section class="card">
            <div class="card-head">
              <h2 class="card-title">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>
                实时实体雷达 (32m)
              </h2>
              <span class="chip">当前维度</span>
            </div>
            <div class="radar-wrap">
              <canvas id="radar"></canvas>
            </div>
            <div class="radar-legend">
              <span class="legend-dot"><i style="background:#0071e3"></i>玩家</span>
              <span class="legend-dot"><i style="background:#ef4444"></i>敌对生物</span>
              <span class="legend-dot"><i style="background:#10b981"></i>路标</span>
              <span class="legend-dot"><i style="background:#f59e0b"></i>共享箱</span>
            </div>

            <div class="section-label">多步自主计划 (mc_plan)</div>
            <div id="planBox" class="list" style="max-height:150px"><div class="empty-hint">暂无进行中的多步计划</div></div>
          </section>
        </div>

        <div class="stack">
          <section class="card">
            <div class="card-head">
              <h2 class="card-title">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/></svg>
                背包 &amp; 共享箱仓库
              </h2>
            </div>
            <div id="invBox" style="max-height:155px;overflow-y:auto"></div>
            <div class="section-label">已登记共享箱</div>
            <div id="chestBox" class="list" style="max-height:125px"></div>
          </section>

          <section class="card">
            <div class="card-head">
              <h2 class="card-title">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
                实时事件流 (SSE)
              </h2>
            </div>
            <div id="eventLog" class="list" style="max-height:330px"></div>
          </section>
        </div>
      </div>
    </div>

    <!-- ==================== TAB 2: AI COMMAND & PERSONAS (GEMS) ==================== -->
    <div id="tab-ai" class="tab-pane">
      <div class="bento-2">
        <section class="card">
          <div class="card-head">
            <h2 class="card-title">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8z"/></svg>
              AI 对话指挥台
            </h2>
            <span id="aiSessionLabel" class="chip info">检测中...</span>
          </div>
          <p class="empty-hint" style="margin-top:0">
            网页端 Gemini 可直接通过公网 HTTPS 挂载 <code>/mcp/&lt;token&gt;</code> 调用全部 56 个工具并使用你注册好的 Gems；在下方发送的指令则会直连容器内的 ACP / 回退规划引擎，并自动注入当前启用的人格预设。
          </p>
          <div id="aiFeed" class="ai-feed">
            <div class="ai-bubble bot">准备就绪～输入你想让 Bot 执行的任务（例如：“去挖 16 个铁矿烧成铁锭” 或 “查看周围模组方块与背包库存”）。</div>
          </div>
          <div class="composer">
            <input id="aiPromptInput" placeholder="输入给 AI / Bot 的指令..." onkeydown="if(event.key==='Enter')sendAiPrompt()" />
            <button id="aiSendBtn" class="btn filled" onclick="sendAiPrompt()">发送</button>
          </div>
        </section>

        <section class="card">
          <div class="card-head">
            <h2 class="card-title">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
              人格提示词预设 (Gems / Persona)
            </h2>
          </div>
          <p class="empty-hint" style="margin-top:0">
            将 Gemini 网页版中写好的 Gem 人格提示词粘贴保存到这里，启用后会自动同步至 <code>minecraft://memory</code> 资源与 WebUI 指挥台。
          </p>
          <div id="personaList" class="list" style="max-height:220px;margin-bottom:14px"></div>
          <div class="stack" style="gap:10px">
            <label class="field">人格名称
              <input id="personaName" placeholder="如：元气女仆 / 建筑大师 / 红石专家" />
            </label>
            <label class="field">人格提示词 (System Prompt / Gem 设定)
              <textarea id="personaPrompt" placeholder="粘贴你的性格设定、口癖与 Minecraft 行动准则..."></textarea>
            </label>
          </div>
          <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
            <button class="btn filled" onclick="savePersona(true)">保存并立即启用</button>
            <button class="btn" onclick="savePersona(false)">仅保存预设</button>
          </div>
        </section>
      </div>
    </div>

    <!-- ==================== TAB 3: SERVER PROBE & JOIN/LEAVE ==================== -->
    <div id="tab-servers" class="tab-pane">
      <div class="bento-2">
        <section class="card">
          <div class="card-head">
            <h2 class="card-title">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              服务器一键探测
            </h2>
            <span class="chip info">SLP + Login + Config 握手</span>
          </div>
          <div class="form-grid">
            <label class="field">服务器地址 (Host / IP)
              <input id="probeHost" placeholder="如 host.docker.internal 或 play.example.com" />
            </label>
            <label class="field">端口 (Port)
              <input id="probePort" type="number" value="25565" class="num" />
            </label>
          </div>
          <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
            <button id="probeBtn" class="btn filled" onclick="runProbe()">开始探测</button>
            <button class="btn tonal" onclick="applyProbeToConnect()">一键填入连接表单</button>
          </div>
          <div id="probeProgress" class="progress-box">
            <div class="progress-top">
              <span id="probeStage" class="progress-stage">准备探测...</span>
              <span id="probePct" class="progress-pct num">0%</span>
            </div>
            <div class="progress-track"><div id="probeFill" class="progress-fill"></div></div>
          </div>
          <div id="probeResult" style="margin-top:14px">
            <div class="empty-hint">输入 Minecraft Java 服地址即可检测：在线状态、延迟、版本号、是否开启正版验证 (online-mode)，以及原版/插件/Forge/NeoForge/Fabric 模组服类型。</div>
          </div>
        </section>

        <section class="card">
          <div class="card-head">
            <h2 class="card-title">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>
              管理 Bot 加入 / 退出服务器
            </h2>
          </div>
          <div class="form-grid">
            <label class="field">连接后端模式
              <select id="connBackend">
                <option value="mineflayer">mineflayer（原版/插件服直连）</option>
                <option value="mod_bridge">mod_bridge（重度 Mod 整合包桥接）</option>
              </select>
            </label>
            <label class="field">认证模式
              <select id="connAuth">
                <option value="offline">offline（离线/外置服）</option>
                <option value="microsoft">microsoft（微软正版登录）</option>
              </select>
            </label>
            <label class="field">服务器地址
              <input id="connHost" placeholder="host.docker.internal" />
            </label>
            <label class="field">端口
              <input id="connPort" type="number" value="25565" class="num" />
            </label>
            <label class="field">Bot 游戏 ID / 微软账号标识
              <input id="connUser" placeholder="GeminiPlayer" />
            </label>
            <label class="field">指定版本（可选，留空自动）
              <input id="connVersion" placeholder="如 1.21.1" />
            </label>
            <label class="field">主人玩家（逗号分隔，兼容 BE 前缀）
              <input id="connOwners" placeholder="Steve,Alex" />
            </label>
            <label class="field">顺便保存为常用服书签（可选）
              <input id="connSaveName" placeholder="如：我的 NeoForge 生存服" />
            </label>
          </div>
          <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
            <button class="btn filled" onclick="connectServer()">加入 / 切换服务器</button>
            <button class="btn danger" onclick="disconnectServer()">退出当前服务器</button>
          </div>

          <div class="section-label">常用服务器书签</div>
          <div id="savedServersList" class="list" style="max-height:200px"></div>
        </section>
      </div>
    </div>

    <!-- ==================== TAB 4: MODPACK UPLOAD & BRIDGE GENERATOR ==================== -->
    <div id="tab-modpack" class="tab-pane">
      <div class="bento-2">
        <section class="card">
          <div class="card-head">
            <h2 class="card-title">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
              上传整合包 / 模组清单自动识别
            </h2>
          </div>
          <div id="dropzone" class="dropzone" onclick="document.getElementById('modpackFile').click()">
            <div class="dropzone-icon">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg>
            </div>
            <div style="font-size:15px;font-weight:700;margin-bottom:6px">点击或拖拽上传整合包文件</div>
            <div style="font-size:12.5px;color:var(--text-secondary)">
              支持 Modrinth <code>.mrpack</code>、CurseForge <code>.zip</code>、Prism <code>mmc-pack.json</code>、<code>manifest.json</code>、<code>mods.zip</code> 或单个模组 <code>.jar</code>（上限 25MB，客户端/服务端清单均可）
            </div>
            <input id="modpackFile" type="file" style="display:none" onchange="handleModpackFile(this.files[0])" />
          </div>
          <div id="uploadProgress" class="progress-box">
            <div class="progress-top">
              <span id="uploadStage" class="progress-stage">准备上传...</span>
              <span id="uploadPct" class="progress-pct num">0%</span>
            </div>
            <div class="progress-track"><div id="uploadFill" class="progress-fill"></div></div>
          </div>
          <div id="modpackAnalysis" style="margin-top:14px">
            <div class="empty-hint">上传后自动识别 MC 版本、NeoForge / Forge / Fabric 加载器与模组清单，并自动填充右侧伴生 Bridge 生成参数。</div>
          </div>
        </section>

        <section class="card">
          <div class="card-head">
            <h2 class="card-title">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>
              生成定制伴生 Bridge（支持直接输出 .jar）
            </h2>
          </div>
          <div id="bridgeEnvChips" class="chip-group" style="margin-bottom:12px">
            <span class="chip">正在检测编译环境...</span>
          </div>
          <div style="margin-bottom:14px">
            <div class="section-label" style="margin-top:0">输出产物格式</div>
            <div class="segmented block" role="radiogroup" aria-label="输出格式">
              <button type="button" id="fmtJarBtn" class="active" onclick="setBridgeFormat('jar')">直接编译 .jar（推荐）</button>
              <button type="button" id="fmtZipBtn" onclick="setBridgeFormat('zip')">源码构建包 .zip</button>
            </div>
          </div>
          <div class="form-grid">
            <label class="field">模组加载器 (Loader)
              <select id="bridgeLoader">
                <option value="neoforge">NeoForge (1.20.4 / 1.21.1 / 1.21.4)</option>
                <option value="fabric">Fabric (1.19.2 ~ 1.21.4)</option>
                <option value="forge">Forge (1.19.2 / 1.20.1)</option>
              </select>
            </label>
            <label class="field">Minecraft 版本
              <select id="bridgeMcVer">
                <option value="1.21.4">1.21.4 (Java 21)</option>
                <option value="1.21.1" selected>1.21.1 (Java 21)</option>
                <option value="1.20.4">1.20.4 (Java 17)</option>
                <option value="1.20.1">1.20.1 (Java 17)</option>
                <option value="1.19.2">1.19.2 (Java 17)</option>
              </select>
            </label>
            <label class="field">WebSocket 回调地址 (wsUrl)
              <input id="bridgeWsUrl" placeholder="ws://192.168.10.40:38476/ws" />
            </label>
            <label class="field">监听 / 被控角色名 (botUsername)
              <input id="bridgeBotUser" placeholder="LynnLin_beep" />
            </label>
          </div>
          <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap;align-items:center">
            <button id="genBundleBtn" class="btn filled" onclick="startBridgeBuild()">直接生成并下载 .jar</button>
            <button id="redownloadBtn" class="btn ok" style="display:none" onclick="triggerLastArtifactDownload()">重新下载产物</button>
          </div>
          <div id="bridgeProgress" class="progress-box">
            <div class="progress-top">
              <span id="bridgeStage" class="progress-stage">准备生成...</span>
              <span id="bridgePct" class="progress-pct num">0%</span>
            </div>
            <div class="progress-track"><div id="bridgeFill" class="progress-fill"></div></div>
            <pre id="bridgeLog" class="build-log"></pre>
          </div>
          <div class="inset-group" style="margin-top:14px">
            <div class="info-row">
              <span class="info-t">直接输出 .jar（零配置即放即用）</span>
              <span class="info-d">已将上方 <code>wsUrl</code>、<code>token</code> 与角色名写入 JAR 内置配置，丢进服务端 <code>mods/</code> 目录重启即可自动连接。</span>
            </div>
            <div class="info-row">
              <span class="info-t">智能编译缓存加速</span>
              <span class="info-d">首次编译会自动下载对应 MC/ModLoader 依赖并缓存基础 JAR，后续同版本改配置重新生成只需不到 1 秒。</span>
            </div>
            <div class="info-row">
              <span class="info-t">源码构建包 .zip</span>
              <span class="info-d">内含预填 <code>config/mc-gemini-bridge.json</code>、多版本源码与一键脚本，适合无 Java 环境时在本地电脑编译。</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  </main>

  <div id="toast" role="status" aria-live="polite"></div>

  <script>
    // Theme management (Apple adaptive Light / Dark with localStorage override)
    const rootEl = document.documentElement;
    function applyTheme(mode) {
      rootEl.setAttribute('data-theme', mode);
      localStorage.setItem('mc_acp_theme', mode);
      if (lastState) drawRadar(lastState);
    }
    const savedTheme = localStorage.getItem('mc_acp_theme');
    const initialTheme = savedTheme || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    rootEl.setAttribute('data-theme', initialTheme);
    function toggleTheme() {
      applyTheme(rootEl.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
    }

    const qs = new URLSearchParams(location.search);
    if (qs.get('token')) {
      localStorage.setItem('mc_acp_token', qs.get('token'));
      history.replaceState(null, '', location.pathname);
    }
    let token = localStorage.getItem('mc_acp_token') || '';
    let es = null;
    let pollTimer = null;
    let toastTimer = null;
    let lastState = null;
    let lastProbe = null;
    let lastConnection = null;
    let connectionFormInit = false;
    let bridgeFormat = 'jar';
    let bridgePollTimer = null;
    let lastArtifactUrl = null;
    let lastArtifactName = null;

    function setProgress(prefix, pct, stage, state) {
      const box = document.getElementById(prefix + 'Progress');
      const stageEl = document.getElementById(prefix + 'Stage');
      const pctEl = document.getElementById(prefix + 'Pct');
      const fill = document.getElementById(prefix + 'Fill');
      if (!box) return;
      box.classList.add('show');
      const clamped = Math.max(0, Math.min(100, Math.round(pct)));
      stageEl.textContent = stage;
      pctEl.textContent = clamped + '%';
      fill.style.width = clamped + '%';
      fill.className = 'progress-fill' + (state === 'done' ? ' done' : state === 'fail' ? ' fail' : ' indet');
    }

    function setBridgeFormat(fmt) {
      bridgeFormat = fmt === 'zip' ? 'zip' : 'jar';
      document.getElementById('fmtJarBtn').classList.toggle('active', bridgeFormat === 'jar');
      document.getElementById('fmtZipBtn').classList.toggle('active', bridgeFormat === 'zip');
      document.getElementById('genBundleBtn').textContent =
        bridgeFormat === 'jar' ? '直接生成并下载 .jar' : '生成并下载源码构建包 .zip';
    }

    function showToast(msg) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.classList.add('show');
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
    }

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
      showToast('已更新访问 Token');
    }
    function clearToken() {
      localStorage.removeItem('mc_acp_token');
      token = '';
      showAuth();
    }

    function switchTab(name) {
      document.querySelectorAll('nav.segmented button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
      document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.id === 'tab-' + name));
      if (name === 'servers') refreshConnection().catch(() => {});
      if (name === 'ai') refreshPersonas().catch(() => {});
      if (name === 'modpack') refreshBridgeEnv().catch(() => {});
      if (name === 'live' && lastState) setTimeout(() => drawRadar(lastState), 20);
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
      el.className = 'log-item num';
      el.textContent = new Date().toLocaleTimeString() + '  ' + text;
      box.prepend(el);
      while (box.children.length > 80) box.lastChild.remove();
    }

    async function callTool(name, args) {
      try {
        const res = await api('/tools/' + encodeURIComponent(name), { method: 'POST', body: JSON.stringify(args) });
        const msg = res.message || JSON.stringify(res);
        pushLog('[Tool] ' + name + ' -> ' + msg);
        showToast(msg.slice(0, 68));
        await refresh();
      } catch (e) {
        pushLog('[Error] ' + e.message);
        showToast('操作失败：' + e.message);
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
      if (!c) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = c.clientWidth || 520;
      const cssH = 240;
      if (c.width !== Math.round(cssW * dpr) || c.height !== Math.round(cssH * dpr)) {
        c.width = Math.round(cssW * dpr);
        c.height = Math.round(cssH * dpr);
      }
      const ctx = c.getContext('2d');
      ctx.save();
      ctx.scale(dpr, dpr);

      const cs = getComputedStyle(rootEl);
      const ringColor = cs.getPropertyValue('--radar-ring').trim() || 'rgba(128,128,128,0.2)';
      const labelColor = cs.getPropertyValue('--radar-label').trim() || '#64748b';
      const selfColor = cs.getPropertyValue('--radar-self').trim() || '#0071e3';

      const cx = cssW / 2, cy = cssH / 2, scale = Math.min(cssW, cssH) / 76;
      ctx.clearRect(0, 0, cssW, cssH);

      // Crosshairs + concentric distance rings
      ctx.strokeStyle = ringColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, 12); ctx.lineTo(cx, cssH - 12);
      ctx.moveTo(12, cy); ctx.lineTo(cssW - 12, cy);
      ctx.stroke();

      [10, 20, 32].forEach(r => {
        ctx.beginPath();
        ctx.arc(cx, cy, r * scale, 0, Math.PI * 2);
        ctx.stroke();
      });

      ctx.fillStyle = labelColor;
      ctx.font = '600 10px -apple-system, sans-serif';
      ctx.fillText('N', cx - 3, 12);
      ctx.fillText('S', cx - 3, cssH - 5);

      const origin = state.position || { x: 0, z: 0 };
      const normDim = (d) => String(d || 'overworld').replace(/^minecraft:/, '').toLowerCase();
      const curDim = normDim(state.dimension);
      const dot = (x, z, color, label) => {
        if (!Number.isFinite(x) || !Number.isFinite(z)) return;
        const px = cx + (x - origin.x) * scale;
        const py = cy + (z - origin.z) * scale;
        if (px < 6 || px > cssW - 6 || py < 6 || py > cssH - 6) return;
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(px, py, 4.5, 0, Math.PI * 2); ctx.fill();
        if (label) {
          ctx.fillStyle = labelColor;
          ctx.font = '500 11px -apple-system, sans-serif';
          ctx.fillText(label, px + 7, py + 4);
        }
      };

      (state.sharedChests || []).filter(ch => normDim(ch.dimension) === curDim).forEach(ch => dot(ch.x, ch.z, '#f59e0b', ch.category));
      (state.waypoints || []).filter(wp => normDim(wp.dimension) === curDim).forEach(wp => dot(wp.x, wp.z, '#10b981', wp.name));
      (state.nearbyHostiles || []).forEach(m => m && m.position && dot(m.position.x, m.position.z, '#ef4444', m.name));
      (state.nearbyPlayers || []).forEach(p => p && p.position && dot(p.position.x, p.position.z, '#0071e3', p.name));

      // Center self marker with halo
      ctx.fillStyle = 'rgba(0, 113, 227, 0.22)';
      ctx.beginPath(); ctx.arc(cx, cy, 10, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = selfColor;
      ctx.beginPath(); ctx.arc(cx, cy, 5, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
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
        '<button class="filter-chip ' + (on ? 'on' : '') + '" onclick="callTool(\\'mc_set_mode\\', {mode:\\'' + k + '\\', enabled:' + (!on) + '})">' +
        (on ? '✓ ' : '') + label + '</button>'
      ).join('') +
      (modes.followTarget ? '<span class="chip info">跟随: ' + escapeHtml(modes.followTarget) + '</span>' : '') +
      (modes.guardPosition ? '<span class="chip purple">守卫: ' + escapeHtml(modes.guardRadius) + 'm</span>' : '');
    }

    function renderChat(recentChat) {
      const feed = document.getElementById('chatFeed');
      const list = Array.isArray(recentChat) ? recentChat : [];
      document.getElementById('chatCount').textContent = list.length + ' 条';
      if (!list.length) {
        feed.innerHTML = '<div class="empty-hint">暂无聊天记录，进服后公屏与私聊消息会实时同步到这里。</div>';
        return;
      }
      const nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 44;
      feed.innerHTML = list.map(c => {
        const time = c.timestamp ? new Date(c.timestamp).toLocaleTimeString() : '';
        const tag = c.whisper ? '<span class="chip purple" style="font-size:10px;padding:1px 6px">私聊</span> ' : '';
        return '<div class="msg-bubble ' + (c.whisper ? 'whisper' : '') + '">' +
          '<div class="meta"><span>' + tag + '<span class="sender">' + escapeHtml(c.sender) + '</span></span><span class="num">' + escapeHtml(time) + '</span></div>' +
          '<div>' + escapeHtml(c.message) + '</div></div>';
      }).join('');
      if (nearBottom) feed.scrollTop = feed.scrollHeight;
    }

    function renderState(s, telemetry) {
      lastState = s;
      const badge = document.getElementById('connBadge');
      badge.innerHTML = '<i class="dot"></i>' + (s.connected ? '在线' : '离线');
      badge.className = 'chip ' + (s.connected ? 'ok' : 'off');
      document.getElementById('backendBadge').textContent = (s.backend || 'mineflayer') + (s.modLoader ? ' · ' + s.modLoader : '');

      if (telemetry) {
        document.getElementById('engineBadge').textContent =
          'Engine: ' + (telemetry.lastEngine || 'idle') + ' · fast ' + (telemetry.fastCommandHits || 0);
        const sb = document.getElementById('sessionBadge');
        const aiLbl = document.getElementById('aiSessionLabel');
        if (telemetry.acpSessionId) {
          sb.style.display = 'inline-flex';
          sb.textContent = 'ACP: ' + String(telemetry.acpSessionId).slice(0, 12) + (telemetry.acpSessionResumed ? ' 续接' : '');
          aiLbl.textContent = 'ACP 会话: ' + telemetry.acpSessionId;
          aiLbl.className = 'chip ok';
        } else {
          sb.style.display = 'none';
          aiLbl.textContent = 'Daemon · MCP (' + (telemetry.mcpSessionMode || 'stateful') + ')';
          aiLbl.className = 'chip info';
        }
      }

      if (s.activeTask) {
        const sec = Math.max(0, Math.round((Date.now() - (s.activeTask.startedAt || Date.now())) / 1000));
        document.getElementById('taskText').textContent = s.activeTask.name + ' · ' + sec + 's';
        document.getElementById('taskDetail').textContent = s.activeTask.detail || ('状态: ' + s.activeTask.status);
      } else if (s.modes && s.modes.followTarget) {
        document.getElementById('taskText').textContent = '正在跟随 · ' + s.modes.followTarget;
        document.getElementById('taskDetail').textContent = '持续跟随模式运行中';
      } else if (s.modes && s.modes.guardPosition) {
        document.getElementById('taskText').textContent = '区域守卫 · 半径 ' + s.modes.guardRadius + 'm';
        document.getElementById('taskDetail').textContent = '自动警戒附近敌对生物';
      } else {
        document.getElementById('taskText').textContent = s.connected ? '在线空闲待命' : '尚未连接服务器';
        document.getElementById('taskDetail').textContent = s.connected
          ? '可在服内聊天、网页版 Gemini MCP 或指挥台随时下达任务'
          : '前往「探测 & 服务器」一键检测并连接目标服务器';
      }

      document.getElementById('idVer').textContent = s.username + ' (' + s.version + ')';
      document.getElementById('posDim').textContent = Math.round(s.position.x) + ', ' + Math.round(s.position.y) + ', ' + Math.round(s.position.z) + ' · ' + s.dimension;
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
        planBox.innerHTML = '<div style="font-weight:700;font-size:13.5px;margin-bottom:2px">' + escapeHtml(s.activePlan.goal) + '</div>' +
          s.activePlan.steps.map((st, i) =>
            '<div class="step-row step-' + escapeHtml(st.status) + '"><span class="num">' + (i + 1) + '.</span><span>' + escapeHtml(st.text) + '</span></div>'
          ).join('');
      } else {
        planBox.innerHTML = '<div class="empty-hint">暂无进行中的多步计划</div>';
      }

      const invBox = document.getElementById('invBox');
      invBox.innerHTML = (s.inventory || []).length
        ? s.inventory.map(it => '<span class="pill num">' + escapeHtml(it.name) + ' ×' + escapeHtml(it.count) + '</span>').join('')
        : '<div class="empty-hint">背包为空</div>';

      const chestBox = document.getElementById('chestBox');
      chestBox.innerHTML = (s.sharedChests || []).length
        ? s.sharedChests.map(c => '<div class="pill num">[' + escapeHtml(c.category) + '] (' + escapeHtml(c.x) + ',' + escapeHtml(c.y) + ',' + escapeHtml(c.z) + ') · ' + Object.keys(c.items || {}).length + ' 种</div>').join('')
        : '<div class="empty-hint">暂未登记共享箱</div>';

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
        msa.style.display = 'flex';
        msa.innerHTML = '需要微软正版验证：请打开 <a href="' + escapeHtml(conn.lastAuthPrompt.verification_uri) + '" target="_blank">' +
          escapeHtml(conn.lastAuthPrompt.verification_uri) + '</a> 并输入代码 <strong style="font-size:15px;letter-spacing:2px">' + escapeHtml(conn.lastAuthPrompt.user_code) + '</strong>';
      } else {
        msa.style.display = 'none';
      }

      const kb = document.getElementById('kickBanner');
      if (conn.lastKickReason && !conn.connected) {
        kb.style.display = 'flex';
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
        const isLanOrLocal = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname);
        document.getElementById('bridgeWsUrl').value = isLanOrLocal
          ? 'ws://' + location.hostname + ':38476/ws'
          : 'ws://127.0.0.1:38476/ws';
        document.getElementById('bridgeBotUser').value = conn.username || 'GeminiPlayer';
      }

      const listEl = document.getElementById('savedServersList');
      const list = Array.isArray(servers) ? servers : [];
      if (!list.length) {
        listEl.innerHTML = '<div class="empty-hint">暂无常用服务器书签，连接时填写名称即可自动保存。</div>';
        return;
      }
      listEl.innerHTML = list.map(sv =>
        '<div class="item-card">' +
          '<div style="min-width:0"><div style="font-weight:700;font-size:13.5px">' + escapeHtml(sv.name) + ' <span class="chip">' + escapeHtml(sv.backend) + '</span></div>' +
          '<div class="num" style="color:var(--text-secondary);font-size:12px;margin-top:2px">' + escapeHtml(sv.host) + ':' + escapeHtml(sv.port) + ' · ' + escapeHtml(sv.username) + ' (' + escapeHtml(sv.auth) + ')</div></div>' +
          '<div style="display:flex;gap:6px;flex-shrink:0">' +
            '<button class="btn ok sm" onclick="quickJoinSaved(' + escapeHtml(JSON.stringify(sv)) + ')">连接</button>' +
            '<button class="btn danger sm" onclick="deleteSavedServer(\\'' + escapeHtml(sv.id) + '\\')">删除</button>' +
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
      setProgress('probe', 18, '阶段 1/3：发送 TCP SLP 状态探测...', 'running');
      const t1 = setTimeout(() => setProgress('probe', 52, '阶段 2/3：发送 Login 握手检测正版验证...', 'running'), 350);
      const t2 = setTimeout(() => setProgress('probe', 82, '阶段 3/3：检查 Configuration 模组握手...', 'running'), 900);
      box.innerHTML = '';
      try {
        const res = await api('/api/probe', { method: 'POST', body: JSON.stringify({ host, port }) });
        clearTimeout(t1); clearTimeout(t2);
        const p = res.probe;
        lastProbe = p;
        if (!p.online) {
          setProgress('probe', 100, '探测完成：服务器不可达', 'fail');
          box.innerHTML = '<div class="item-card" style="border-color:var(--danger);background:var(--danger-tonal);display:block"><strong>服务器不可达</strong><div style="margin-top:4px;font-size:12.5px">' +
            escapeHtml(p.recommendation) + '<br/>错误：' + escapeHtml(p.error || '') + '</div></div>';
          return;
        }
        setProgress('probe', 100, '探测完成 · 延迟 ' + (p.latencyMs || 0) + 'ms', 'done');
        const authBadge = p.onlineMode === true
          ? '<span class="chip warn">开启正版验证 (microsoft)</span>'
          : p.onlineMode === false
            ? '<span class="chip ok">离线/免正版验证 (offline)</span>'
            : '<span class="chip">正版状态未知</span>';
        const modBadge = p.modded
          ? '<span class="chip purple">Mod 服 · ' + escapeHtml(p.modLoader.toUpperCase()) + (p.modLoaderVersion ? ' ' + escapeHtml(p.modLoaderVersion) : '') + '</span>'
          : '<span class="chip ok">' + (p.modLoader === 'plugin' ? '插件服' : '原版/兼容服') + '</span>';
        box.innerHTML =
          '<div class="inset-group" style="padding:14px">' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">' +
              '<span class="chip ok num"><i class="dot"></i>在线 · ' + escapeHtml(p.latencyMs) + 'ms</span>' +
              authBadge + modBadge +
              (p.geyserDetected ? '<span class="chip info">检测到 Geyser BE</span>' : '') +
            '</div>' +
            '<div class="kv"><span>版本 / 协议</span><span class="num">' + escapeHtml(p.versionName || '-') + ' (proto ' + escapeHtml(p.protocolVersion || '-') + ')</span></div>' +
            '<div class="kv"><span>在线人数</span><span class="num">' + (p.players ? escapeHtml(p.players.online + ' / ' + p.players.max) : '-') + '</span></div>' +
            '<div class="kv"><span>MOTD</span><span>' + escapeHtml(p.motd || '-') + '</span></div>' +
            '<div class="kv"><span>正版判定依据</span><span>' + escapeHtml(p.onlineModeHint) + '</span></div>' +
            (p.loginProbeMessage ? '<div class="kv"><span>登录阶段提示</span><span style="color:var(--warn)">' + escapeHtml(p.loginProbeMessage) + '</span></div>' : '') +
            (p.sampleMods && p.sampleMods.length ? '<div style="margin-top:8px">' + p.sampleMods.map(m => '<span class="pill">' + escapeHtml(m) + '</span>').join('') + '</div>' : '') +
            '<div style="margin-top:10px;padding:10px 12px;border-radius:12px;background:var(--primary-tonal);color:var(--primary);font-size:12.5px;font-weight:600">' + escapeHtml(p.recommendation) + '</div>' +
          '</div>';
        showToast('探测完成：' + (p.modded ? p.modLoader.toUpperCase() + ' Mod 服' : '原版/插件服'));
      } catch (e) {
        clearTimeout(t1); clearTimeout(t2);
        setProgress('probe', 100, '探测失败', 'fail');
        box.innerHTML = '<div class="empty-hint" style="color:var(--danger)">探测失败：' + escapeHtml(e.message) + '</div>';
      } finally {
        btn.disabled = false;
      }
    }

    function applyProbeToConnect() {
      if (!lastProbe) { showToast('请先执行一次服务器探测'); return; }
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
      showToast('已自动填入连接与 Bridge 参数');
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
        pushLog('[Connection] 切换至 ' + payload.host + ':' + payload.port + ' (' + payload.backend + ')');
        showToast('正在连接 ' + payload.host + ':' + payload.port);
        await refresh();
      } catch (e) {
        pushLog('[Connection Error] ' + e.message);
        showToast('连接失败：' + e.message);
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
      pushLog('[Connection] Bot 已退出当前服务器');
      showToast('Bot 已退出当前服务器');
      await refresh();
    }

    async function deleteSavedServer(id) {
      const res = await api('/api/servers/' + encodeURIComponent(id), { method: 'DELETE' });
      if (lastConnection) renderConnection(lastConnection, res.servers);
      showToast('已删除书签');
    }

    // ==================== MODPACK UPLOAD & BRIDGE GENERATOR ====================
    const dz = document.getElementById('dropzone');
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault(); dz.classList.remove('drag');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) handleModpackFile(e.dataTransfer.files[0]);
    });

    async function refreshBridgeEnv() {
      const box = document.getElementById('bridgeEnvChips');
      if (!box) return;
      try {
        const res = await api('/api/mod-bridge/env');
        const e = res.env;
        if (!e) return;
        const chips = [
          e.javaAvailable
            ? '<span class="chip ok">Java ' + escapeHtml(e.javaVersion) + '</span>'
            : '<span class="chip warn">Java 未安装</span>',
          e.gradleAvailable
            ? '<span class="chip ok">Gradle ' + escapeHtml(e.gradleVersion) + '</span>'
            : '<span class="chip warn">Gradle 未安装</span>',
        ];
        if (e.cachedJars && e.cachedJars.length) {
          chips.push('<span class="chip info">已缓存 JAR: ' + e.cachedJars.map(j => escapeHtml(j.loader + ' ' + j.mcVersion)).join(', ') + '</span>');
        }
        box.innerHTML = chips.join('');
      } catch {}
    }

    function handleModpackFile(file) {
      if (!file) return;
      const box = document.getElementById('modpackAnalysis');
      box.innerHTML = '';
      setProgress('upload', 5, '正在上传 ' + file.name + ' (' + Math.max(1, Math.round(file.size / 1024)) + ' KB)...', 'running');

      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/modpack/analyze', true);
      xhr.setRequestHeader('Authorization', 'Bearer ' + token);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('X-Filename', encodeURIComponent(file.name));

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          const uploadPct = Math.round((ev.loaded / ev.total) * 72);
          setProgress('upload', Math.max(5, uploadPct), '正在上传文件 (' + Math.round(ev.loaded / 1024) + ' / ' + Math.round(ev.total / 1024) + ' KB)...', 'running');
        }
      };
      xhr.upload.onload = () => {
        setProgress('upload', 82, '上传完成，正在解析整合包清单与模组结构...', 'running');
      };
      xhr.onreadystatechange = () => {
        if (xhr.readyState !== 4) return;
        if (xhr.status === 401) { showAuth(); return; }
        try {
          const data = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 400 || !data.ok) {
            throw new Error(data.message || ('HTTP ' + xhr.status));
          }
          const a = data.analysis;
          setProgress('upload', 100, '解析完成：' + (a.packName || a.fileName), 'done');
          if (a.modLoader) document.getElementById('bridgeLoader').value = a.modLoader;
          if (a.recommendedBuildVersion) {
            const sel = document.getElementById('bridgeMcVer');
            if ([...sel.options].some(o => o.value === a.recommendedBuildVersion)) sel.value = a.recommendedBuildVersion;
          }
          box.innerHTML =
            '<div class="inset-group" style="padding:14px">' +
              '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px"><strong style="font-size:14px">' + escapeHtml(a.packName || a.fileName) + '</strong><span class="chip info">' + escapeHtml(a.packFormat) + '</span></div>' +
              '<div class="kv"><span>识别 MC 版本</span><span class="num">' + escapeHtml(a.mcVersion || '未识别（推荐 ' + a.recommendedBuildVersion + '）') + '</span></div>' +
              '<div class="kv"><span>加载器</span><span>' + escapeHtml((a.modLoader || '未识别').toUpperCase()) + (a.modLoaderVersion ? ' ' + escapeHtml(a.modLoaderVersion) : '') + '</span></div>' +
              '<div class="kv"><span>模组数 / Java</span><span class="num">' + escapeHtml(a.modCount) + ' mods · Java ' + escapeHtml(a.javaVersion) + '</span></div>' +
              (a.notes && a.notes.length ? '<div style="margin-top:8px;color:var(--warn);font-size:12px">' + a.notes.map(escapeHtml).join('<br/>') + '</div>' : '') +
              (a.sampleMods && a.sampleMods.length ? '<div style="margin-top:8px">' + a.sampleMods.slice(0, 12).map(m => '<span class="pill">' + escapeHtml(m) + '</span>').join('') + '</div>' : '') +
            '</div>';
          showToast('整合包解析完成，已自动填充生成参数');
        } catch (e) {
          setProgress('upload', 100, '解析失败', 'fail');
          box.innerHTML = '<div class="empty-hint" style="color:var(--danger)">解析失败：' + escapeHtml(e.message) + '</div>';
        }
      };
      xhr.onerror = () => {
        setProgress('upload', 100, '网络错误，上传中断', 'fail');
      };
      xhr.send(file);
    }

    async function downloadAuthorizedFile(urlPath, fallbackName) {
      const res = await fetch(urlPath, { headers: { Authorization: 'Bearer ' + token } });
      if (res.status === 401) { showAuth(); return; }
      if (!res.ok) throw new Error('下载失败 HTTP ' + res.status);
      const blob = await res.blob();
      const cd = res.headers.get('content-disposition') || '';
      const match = cd.match(/filename="([^"]+)"/);
      const name = match ? match[1] : fallbackName;
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl; a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
      showToast('已开始下载 ' + name);
    }

    function triggerLastArtifactDownload() {
      if (!lastArtifactUrl) return;
      downloadAuthorizedFile(lastArtifactUrl, lastArtifactName || 'mc-gemini-bridge.jar').catch((e) => showToast(e.message));
    }

    async function startBridgeBuild() {
      const btn = document.getElementById('genBundleBtn');
      const redown = document.getElementById('redownloadBtn');
      const logBox = document.getElementById('bridgeLog');
      if (bridgePollTimer) { clearInterval(bridgePollTimer); bridgePollTimer = null; }
      btn.disabled = true;
      redown.style.display = 'none';
      lastArtifactUrl = null;
      lastArtifactName = null;
      logBox.classList.remove('show');
      logBox.textContent = '';
      setProgress('bridge', 5, '正在提交伴生 Bridge 生成任务...', 'running');

      try {
        const startRes = await api('/api/mod-bridge/jobs', {
          method: 'POST',
          body: JSON.stringify({
            format: bridgeFormat,
            loader: document.getElementById('bridgeLoader').value,
            mcVersion: document.getElementById('bridgeMcVer').value,
            wsUrl: document.getElementById('bridgeWsUrl').value.trim(),
            botUsername: document.getElementById('bridgeBotUser').value.trim(),
          }),
        });
        if (!startRes.ok || !startRes.job) throw new Error(startRes.message || '创建任务失败');
        const jobId = startRes.job.id;

        const pollOnce = async () => {
          const st = await api('/api/mod-bridge/jobs/' + encodeURIComponent(jobId));
          const j = st.job;
          if (!j) return;
          const elapsed = Math.max(0, Math.round((Date.now() - j.startedAt) / 1000));
          const stageLabel = j.status === 'running' ? j.stage + ' (' + elapsed + 's)' : j.stage;
          setProgress('bridge', j.progress, stageLabel, j.status === 'completed' ? 'done' : j.status === 'failed' ? 'fail' : 'running');
          if (j.logs && j.logs.length) {
            logBox.classList.add('show');
            logBox.textContent = j.logs.join('\\n');
            logBox.scrollTop = logBox.scrollHeight;
          }
          if (j.status === 'completed') {
            if (bridgePollTimer) { clearInterval(bridgePollTimer); bridgePollTimer = null; }
            btn.disabled = false;
            lastArtifactUrl = j.downloadUrl;
            lastArtifactName = j.fileName;
            redown.style.display = 'inline-flex';
            redown.textContent = '重新下载 ' + j.fileName + ' (' + Math.max(1, Math.round((j.fileSize || 0) / 1024)) + ' KB)';
            pushLog('[Bridge] 已生成 ' + j.fileName + (j.cacheHit ? ' (命中缓存)' : ''));
            refreshBridgeEnv().catch(() => {});
            await downloadAuthorizedFile(j.downloadUrl, j.fileName);
          } else if (j.status === 'failed') {
            if (bridgePollTimer) { clearInterval(bridgePollTimer); bridgePollTimer = null; }
            btn.disabled = false;
            showToast('生成失败：' + (j.error || '请查看下方构建日志'));
          }
        };

        await pollOnce();
        if (btn.disabled) {
          bridgePollTimer = setInterval(() => {
            pollOnce().catch(() => {
              if (bridgePollTimer) { clearInterval(bridgePollTimer); bridgePollTimer = null; }
              btn.disabled = false;
            });
          }, 700);
        }
      } catch (e) {
        setProgress('bridge', 100, '提交失败：' + e.message, 'fail');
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
        el.innerHTML = '<div class="empty-hint">暂无人格预设</div>';
        return;
      }
      el.innerHTML = personas.map(p => {
        const isActive = p.id === activeId;
        return '<div class="item-card ' + (isActive ? 'active' : '') + '">' +
          '<div style="min-width:0;flex:1"><div style="font-weight:700;font-size:13.5px">' + escapeHtml(p.name) + (isActive ? ' <span class="chip ok">已启用</span>' : '') + '</div>' +
          '<div style="color:var(--text-secondary);font-size:12px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escapeHtml(p.prompt) + '</div></div>' +
          '<div style="display:flex;gap:6px;flex-shrink:0">' +
            (isActive ? '' : '<button class="btn ok sm" onclick="activatePersona(\\'' + escapeHtml(p.id) + '\\')">启用</button>') +
            (personas.length > 1 ? '<button class="btn danger sm" onclick="deletePersona(\\'' + escapeHtml(p.id) + '\\')">删除</button>' : '') +
          '</div>' +
        '</div>';
      }).join('');
    }

    async function savePersona(activate) {
      const name = document.getElementById('personaName').value.trim();
      const prompt = document.getElementById('personaPrompt').value.trim();
      if (!name || !prompt) { showToast('请填写人格名称和提示词'); return; }
      const data = await api('/api/personas', { method: 'POST', body: JSON.stringify({ name, prompt, activate }) });
      renderPersonas(data.personas || [], data.activePersonaId);
      document.getElementById('personaName').value = '';
      document.getElementById('personaPrompt').value = '';
      pushLog('[Persona] 已保存人格：' + name);
      showToast(activate ? '已保存并启用「' + name + '」' : '已保存人格预设');
    }

    async function activatePersona(id) {
      const data = await api('/api/personas/activate', { method: 'POST', body: JSON.stringify({ id }) });
      renderPersonas(data.personas || [], data.activePersonaId);
      showToast('已切换人格：' + (data.persona ? data.persona.name : id));
    }

    async function deletePersona(id) {
      const data = await api('/api/personas/' + encodeURIComponent(id), { method: 'DELETE' });
      renderPersonas(data.personas || [], data.activePersonaId);
      showToast('已删除人格预设');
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
    window.addEventListener('resize', () => { if (lastState) drawRadar(lastState); });
    boot();
  </script>
</body>
</html>
`;
