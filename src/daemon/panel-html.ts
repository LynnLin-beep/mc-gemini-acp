/**
 * Zero-dependency, offline-capable Web Control Panel served directly by BotDaemonServer.
 * Supports three switchable UI design systems (with full Light/Dark adaptive themes):
 * 1) Classic (Apple HIG + M3 hybrid: frosted glass, tonal surfaces, pill controls)
 * 2) Miuix (Xiaomi HyperOS / Miuix: clean matte #F7F7F7 / pure OLED #000000 canvas,
 *    borderless flat white/charcoal squircle cards, #3482FF azure accent, MiSans typography)
 * 3) Material 3 (Google Material You / M3 Expressive: #FEF7FF / #141218 tonal surface containers,
 *    #6750A4 / #D0BCFF violet-indigo seed, #E8DEF8 navigation pill indicators, 28px expressive
 *    cards, 8px M3 filter chips, outlined fields, and M3 inverse-surface snackbars).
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
      --bg: #f4f5f8;
      --bg-mesh-1: rgba(0, 113, 227, 0.065);
      --bg-mesh-2: rgba(103, 80, 164, 0.06);
      --glass: rgba(255, 255, 255, 0.80);
      --surface: #ffffff;
      --surface-tonal: #eff2f7;
      --surface-elevated: #ffffff;
      --hairline: rgba(60, 60, 67, 0.11);
      --hairline-strong: rgba(60, 60, 67, 0.21);
      --text: #1d1d1f;
      --text-secondary: #515868;
      --text-tertiary: #86868b;
      --primary: #0071e3;
      --primary-hover: #0077ed;
      --primary-tonal: rgba(0, 113, 227, 0.11);
      --primary-on: #ffffff;
      --secondary: #6750a4;
      --secondary-tonal: rgba(103, 80, 164, 0.11);
      --ok: #198754;
      --ok-tonal: rgba(25, 135, 84, 0.12);
      --warn: #b45309;
      --warn-tonal: rgba(245, 158, 11, 0.14);
      --danger: #d92d4b;
      --danger-tonal: rgba(217, 45, 75, 0.11);
      --shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 14px rgba(15, 23, 42, 0.04);
      --shadow-md: 0 3px 8px rgba(15, 23, 42, 0.055), 0 14px 34px rgba(15, 23, 42, 0.08);
      --radar-bg: #f4f6fa;
      --radar-ring: rgba(60, 60, 67, 0.13);
      --radar-label: #475569;
      --radar-self: #0071e3;
      --console-bg: #111622;
      --console-bar: #181f2f;
      --console-border: rgba(148, 163, 184, 0.18);
      --console-text: #e2e8f0;
      --console-muted: #94a3b8;
      --radius-xl: 22px;
      --radius-lg: 16px;
      --radius-md: 12px;
      --radius-pill: 9999px;
      --ease: cubic-bezier(0.2, 0.8, 0.2, 1);
    }

    :root[data-theme="dark"] {
      --bg: #0b0d13;
      --bg-mesh-1: rgba(64, 156, 255, 0.11);
      --bg-mesh-2: rgba(167, 139, 250, 0.09);
      --glass: rgba(19, 22, 32, 0.80);
      --surface: #141824;
      --surface-tonal: #1c2232;
      --surface-elevated: #1c2232;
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
      --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.30), 0 8px 22px rgba(0, 0, 0, 0.24);
      --shadow-md: 0 4px 12px rgba(0, 0, 0, 0.38), 0 18px 42px rgba(0, 0, 0, 0.36);
      --radar-bg: #0d111a;
      --radar-ring: rgba(255, 255, 255, 0.10);
      --radar-label: #cbd5e1;
      --radar-self: #ffffff;
      --console-bg: #0b0e17;
      --console-bar: #121726;
      --console-border: rgba(255, 255, 255, 0.09);
      --console-text: #e2e8f0;
      --console-muted: #8b98b2;
    }

    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body { margin: 0; padding: 0; min-height: 100%; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", system-ui, sans-serif;
      background-color: var(--bg);
      background-image:
        radial-gradient(960px 520px at 8% -6%, var(--bg-mesh-1), transparent 60%),
        radial-gradient(840px 480px at 94% -4%, var(--bg-mesh-2), transparent 60%);
      background-attachment: fixed;
      color: var(--text);
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    .num { font-variant-numeric: tabular-nums; }

    /* Frosted Glass Sticky Navigation Bar (Apple HIG + M3 Top App Bar) */
    header.topbar {
      position: sticky; top: 0; z-index: 25;
      background: var(--glass);
      backdrop-filter: saturate(180%) blur(22px);
      -webkit-backdrop-filter: saturate(180%) blur(22px);
      border-bottom: 1px solid var(--hairline);
    }
    .topbar-inner {
      max-width: 1520px; margin: 0 auto; padding: 11px 20px;
      display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap;
    }
    .brand { display: flex; align-items: center; gap: 11px; min-width: 0; }
    .brand-mark {
      width: 36px; height: 36px; border-radius: 11px;
      background: linear-gradient(135deg, var(--primary), var(--secondary));
      color: #fff; display: grid; place-items: center; flex-shrink: 0;
      box-shadow: 0 4px 14px rgba(0, 113, 227, 0.28);
    }
    .brand-title { font-size: 16px; font-weight: 700; letter-spacing: -0.02em; white-space: nowrap; }
    .status-strip { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

    /* Apple Segmented Control / M3 Navigation Pills */
    .segmented {
      display: inline-flex; align-items: center; gap: 4px;
      padding: 4px; border-radius: var(--radius-pill);
      background: var(--surface-tonal); border: 1px solid var(--hairline);
      overflow-x: auto; max-width: 100%; scrollbar-width: none;
    }
    .segmented::-webkit-scrollbar { display: none; }
    .segmented.block { display: flex; width: 100%; }
    .segmented.block button { flex: 1; justify-content: center; }
    .segmented.compact { padding: 3px; gap: 2px; }
    .segmented.compact button { padding: 5px 11px; font-size: 12px; }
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

    /* M3 Badges & Status Chips with Live Pulse */
    .chip {
      display: inline-flex; align-items: center; gap: 5px;
      font-size: 11.5px; font-weight: 600; padding: 3.5px 9.5px; border-radius: var(--radius-pill);
      background: var(--surface-tonal); color: var(--text-secondary);
      border: 1px solid transparent; white-space: nowrap;
    }
    .chip.ok { background: var(--ok-tonal); color: var(--ok); }
    .chip.off { background: var(--danger-tonal); color: var(--danger); }
    .chip.warn { background: var(--warn-tonal); color: var(--warn); }
    .chip.info { background: var(--primary-tonal); color: var(--primary); }
    .chip.purple { background: var(--secondary-tonal); color: var(--secondary); }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; display: inline-block; flex-shrink: 0; }
    .dot.pulse { animation: livePulse 1.8s infinite; }
    @keyframes livePulse {
      0% { box-shadow: 0 0 0 0 currentColor; opacity: 1; }
      70% { box-shadow: 0 0 0 6px transparent; opacity: 0.85; }
      100% { box-shadow: 0 0 0 0 transparent; opacity: 1; }
    }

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
    button.btn.icon-only { width: 36px; min-height: 36px; padding: 0; border-radius: 50%; }
    button.btn.sm { min-height: 32px; padding: 5px 12px; font-size: 12px; }
    button.btn.xs { min-height: 26px; padding: 3px 9px; font-size: 11.5px; }

    /* Banners */
    .banners { max-width: 1520px; margin: 12px auto 0; padding: 0 20px; display: flex; flex-direction: column; gap: 8px; }
    .banner {
      display: none; padding: 12px 16px; border-radius: var(--radius-lg);
      font-size: 13px; font-weight: 500; align-items: center; gap: 10px;
      box-shadow: var(--shadow-sm);
    }
    .banner.warn { background: var(--warn-tonal); color: var(--warn); border: 1px solid rgba(245, 158, 11, 0.3); }
    .banner.danger { background: var(--danger-tonal); color: var(--danger); border: 1px solid rgba(217, 45, 75, 0.28); }
    .banner a { color: inherit; font-weight: 700; text-decoration: underline; }

    /* Main Container & Bento Grids */
    .wrap { max-width: 1520px; margin: 0 auto; padding: 16px 20px 44px; }
    .tab-pane { display: none; animation: fadeIn .22s var(--ease); }
    .tab-pane.active { display: block; }
    @keyframes fadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }

    /* Top Bento KPI Strip */
    .kpi-grid {
      display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 14px; margin-bottom: 16px;
    }
    .kpi-card {
      background: var(--surface); border: 1px solid var(--hairline);
      border-radius: var(--radius-xl); padding: 15px 16px;
      box-shadow: var(--shadow-sm);
      display: flex; flex-direction: column; gap: 6px;
      transition: transform .18s var(--ease), box-shadow .18s var(--ease), border-color .18s var(--ease);
    }
    .kpi-card:hover { border-color: var(--hairline-strong); box-shadow: var(--shadow-md); }
    .kpi-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .kpi-label { font-size: 12px; font-weight: 600; color: var(--text-secondary); display: inline-flex; align-items: center; gap: 6px; }
    .kpi-icon {
      width: 28px; height: 28px; border-radius: 9px;
      display: grid; place-items: center; flex-shrink: 0;
      background: var(--primary-tonal); color: var(--primary);
    }
    .kpi-icon.ok { background: var(--ok-tonal); color: var(--ok); }
    .kpi-icon.purple { background: var(--secondary-tonal); color: var(--secondary); }
    .kpi-icon.warn { background: var(--warn-tonal); color: var(--warn); }
    .kpi-value {
      font-size: 18px; font-weight: 700; letter-spacing: -0.02em; color: var(--text);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .kpi-sub {
      font-size: 12px; color: var(--text-secondary);
      display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
    }

    .bento-3 { display: grid; grid-template-columns: 340px minmax(0, 1fr) 390px; gap: 16px; align-items: start; }
    .bento-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: start; }
    @media (max-width: 1240px) {
      .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .bento-3 { grid-template-columns: 330px minmax(0, 1fr); }
      .bento-3 > :last-child { grid-column: 1 / -1; }
    }
    @media (max-width: 860px) {
      .kpi-grid, .bento-3, .bento-2 { grid-template-columns: 1fr; }
      .topbar-inner { padding: 10px 14px; }
      .wrap { padding: 12px 14px 36px; }
    }

    .stack { display: flex; flex-direction: column; gap: 16px; }

    /* M3 Surface Cards */
    .card {
      background: var(--surface); border: 1px solid var(--hairline);
      border-radius: var(--radius-xl); padding: 18px;
      box-shadow: var(--shadow-sm);
    }
    .card-head {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      margin-bottom: 14px; flex-wrap: wrap;
    }
    .card-title {
      margin: 0; font-size: 15px; font-weight: 700; letter-spacing: -0.015em;
      color: var(--text); display: inline-flex; align-items: center; gap: 8px;
    }
    .card-title svg { color: var(--primary); flex-shrink: 0; }
    .section-label {
      font-size: 12px; font-weight: 600; color: var(--text-tertiary);
      margin: 15px 0 8px; letter-spacing: 0.01em;
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
    }

    /* Hero Activity Card */
    .hero-card {
      padding: 15px 16px; border-radius: var(--radius-lg);
      background: linear-gradient(135deg, var(--primary-tonal), var(--secondary-tonal));
      border: 1px solid var(--hairline); margin-bottom: 14px;
    }
    .hero-kicker {
      font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em;
      color: var(--primary); margin-bottom: 4px; display: flex; align-items: center; gap: 6px;
    }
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

    /* M3 Filter Chips & Quick Prompts */
    .chip-group { display: flex; flex-wrap: wrap; gap: 7px; }
    .filter-chip {
      font-family: inherit; font-size: 12px; font-weight: 600;
      padding: 5.5px 11.5px; border-radius: var(--radius-pill);
      border: 1px solid var(--hairline); background: var(--surface); color: var(--text-secondary);
      cursor: pointer; display: inline-flex; align-items: center; gap: 5px;
      transition: all .16s var(--ease);
    }
    .filter-chip:hover { border-color: var(--hairline-strong); color: var(--text); }
    .filter-chip.on { background: var(--ok-tonal); border-color: transparent; color: var(--ok); }
    .filter-chip.selected { background: var(--primary-tonal); border-color: transparent; color: var(--primary); }

    .action-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; }

    /* Embedded Real-time Live Console (Apple Developer + M3 Terminal Surface) */
    .live-console {
      margin-top: 14px; border-radius: var(--radius-lg); overflow: hidden;
      border: 1px solid var(--console-border); background: var(--console-bg);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
    }
    .console-head {
      display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
      padding: 8px 12px; background: var(--console-bar);
      border-bottom: 1px solid var(--console-border);
    }
    .console-title {
      display: inline-flex; align-items: center; gap: 7px;
      font-size: 12px; font-weight: 700; color: var(--console-text);
    }
    .console-actions { display: inline-flex; align-items: center; gap: 6px; }
    .console-btn {
      font-family: inherit; font-size: 11px; font-weight: 600;
      padding: 3px 9px; border-radius: var(--radius-pill);
      border: 1px solid rgba(148, 163, 184, 0.22);
      background: rgba(255, 255, 255, 0.05); color: var(--console-muted);
      cursor: pointer; transition: all .15s var(--ease);
    }
    .console-btn:hover { color: #fff; background: rgba(255, 255, 255, 0.12); }
    .console-body {
      max-height: 210px; min-height: 116px; overflow-y: auto;
      padding: 8px 10px; display: flex; flex-direction: column; gap: 5px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "PingFang SC", monospace;
      font-size: 11.5px; line-height: 1.48; color: var(--console-text);
    }
    .console-body.tall { max-height: 320px; min-height: 180px; }
    .console-empty { color: var(--console-muted); padding: 14px 4px; text-align: center; font-family: inherit; font-size: 12px; }
    .clog-line {
      display: grid; grid-template-columns: auto auto minmax(0, 1fr); gap: 7px; align-items: baseline;
      padding: 4px 6px; border-radius: 7px;
      background: rgba(255, 255, 255, 0.025);
    }
    .clog-line.lv-error { background: rgba(244, 63, 94, 0.11); }
    .clog-line.lv-warn { background: rgba(245, 158, 11, 0.09); }
    .clog-line.lv-ok { background: rgba(16, 185, 129, 0.08); }
    .clog-ts { color: var(--console-muted); font-size: 10.5px; white-space: nowrap; }
    .clog-scope {
      font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 5px;
      text-transform: uppercase; letter-spacing: 0.03em; white-space: nowrap;
      background: rgba(148, 163, 184, 0.18); color: #cbd5e1;
    }
    .clog-scope.sc-connection { background: rgba(56, 189, 248, 0.2); color: #7dd3fc; }
    .clog-scope.sc-ai { background: rgba(192, 132, 252, 0.22); color: #d8b4fe; }
    .clog-scope.sc-mcp { background: rgba(52, 211, 153, 0.2); color: #6ee7b7; }
    .clog-scope.sc-tool { background: rgba(96, 165, 250, 0.2); color: #93c5fd; }
    .clog-scope.sc-probe { background: rgba(251, 191, 36, 0.2); color: #fde68a; }
    .clog-scope.sc-bridge { background: rgba(129, 140, 248, 0.22); color: #c7d2fe; }
    .clog-scope.sc-bot { background: rgba(45, 212, 191, 0.18); color: #99f6e4; }
    .clog-msg { word-break: break-word; }
    .clog-line.lv-error .clog-msg { color: #fda4af; }
    .clog-line.lv-warn .clog-msg { color: #fcd34d; }
    .clog-line.lv-ok .clog-msg { color: #6ee7b7; }
    .clog-detail {
      grid-column: 3 / 4; font-size: 10.5px; color: var(--console-muted);
      word-break: break-all; margin-top: 1px;
    }

    /* Endpoint Copy Strip */
    .endpoint-strip {
      display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
      padding: 10px 12px; border-radius: var(--radius-md);
      background: var(--surface-tonal); border: 1px solid var(--hairline);
      margin-bottom: 12px;
    }
    .endpoint-url {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11.5px; color: var(--primary); font-weight: 600;
      word-break: break-all; flex: 1; min-width: 180px;
    }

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
      max-height: 310px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px;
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
      white-space: pre-wrap; word-break: break-word; max-width: 90%; line-height: 1.55;
    }
    .ai-bubble.user {
      background: var(--primary); color: var(--primary-on);
      align-self: flex-end; border-bottom-right-radius: 6px;
    }
    .ai-bubble.bot {
      background: var(--surface-tonal); color: var(--text); border: 1px solid var(--hairline);
      align-self: flex-start; border-bottom-left-radius: 6px;
    }
    .ai-bubble.thinking {
      background: var(--primary-tonal); color: var(--primary); border: 1px dashed var(--primary);
      align-self: flex-start; border-bottom-left-radius: 6px; font-weight: 600;
    }

    /* Radar Canvas */
    .radar-wrap { position: relative; border-radius: var(--radius-lg); overflow: hidden; border: 1px solid var(--hairline); background: var(--radar-bg); }
    canvas#radar { width: 100%; height: 240px; display: block; }
    .radar-legend { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 8px; font-size: 11.5px; color: var(--text-secondary); }
    .legend-dot { display: inline-flex; align-items: center; gap: 5px; }
    .legend-dot i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }

    /* Lists, Pills, Step Rows */
    .list { max-height: 260px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
    .pill {
      display: inline-flex; align-items: center; gap: 4px;
      padding: 4px 10px; margin: 2px; border-radius: var(--radius-pill);
      background: var(--surface-tonal); border: 1px solid var(--hairline);
      font-size: 12px; font-weight: 500;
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
      margin-top: 10px; max-height: 165px; overflow-y: auto;
      padding: 9px 11px; border-radius: var(--radius-md);
      background: var(--console-bg); border: 1px solid var(--console-border);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11px; line-height: 1.48; color: var(--console-text);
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

    .empty-hint { font-size: 13px; color: var(--text-tertiary); padding: 6px 2px; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 0.9em; background: var(--surface-tonal); padding: 1px 5px; border-radius: 5px; }

    /* =========================================================================
       UI STYLE 2: MIUIX (HyperOS / compose-miuix-ui Design Language)
       Activated via <html data-ui-style="miuix"> — supports both Light & Dark!
       ========================================================================= */
    :root[data-ui-style="miuix"] {
      --bg: #f7f7f7;
      --bg-mesh-1: transparent;
      --bg-mesh-2: transparent;
      --glass: rgba(247, 247, 247, 0.88);
      --surface: #ffffff;
      --surface-tonal: #f0f0f2;
      --surface-elevated: #ffffff;
      --hairline: rgba(0, 0, 0, 0.055);
      --hairline-strong: rgba(0, 0, 0, 0.12);
      --text: #111111;
      --text-secondary: #66666b;
      --text-tertiary: #99999e;
      --primary: #3482ff;
      --primary-hover: #2171f2;
      --primary-tonal: rgba(52, 130, 255, 0.11);
      --primary-on: #ffffff;
      --secondary: #4e6ef2;
      --secondary-tonal: rgba(78, 110, 242, 0.11);
      --ok: #18b566;
      --ok-tonal: rgba(24, 181, 102, 0.12);
      --warn: #f59200;
      --warn-tonal: rgba(245, 146, 0, 0.12);
      --danger: #fa3534;
      --danger-tonal: rgba(250, 53, 52, 0.11);
      --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.025);
      --shadow-md: 0 6px 20px rgba(0, 0, 0, 0.06);
      --radar-bg: #f5f5f7;
      --radar-ring: rgba(0, 0, 0, 0.09);
      --radar-label: #66666b;
      --radar-self: #3482ff;
      --console-bg: #141416;
      --console-bar: #1c1c1f;
      --console-border: rgba(255, 255, 255, 0.07);
      --console-text: #ececef;
      --console-muted: #8e8e93;
      --radius-xl: 20px;
      --radius-lg: 16px;
      --radius-md: 12px;
      --radius-pill: 14px;
      --ease: cubic-bezier(0.22, 1, 0.36, 1);
    }

    :root[data-ui-style="miuix"][data-theme="dark"] {
      --bg: #000000;
      --bg-mesh-1: transparent;
      --bg-mesh-2: transparent;
      --glass: rgba(0, 0, 0, 0.86);
      --surface: #1a1a1c;
      --surface-tonal: #262629;
      --surface-elevated: #222225;
      --hairline: rgba(255, 255, 255, 0.07);
      --hairline-strong: rgba(255, 255, 255, 0.15);
      --text: #f2f2f4;
      --text-secondary: #9c9ca3;
      --text-tertiary: #6e6e75;
      --primary: #3d8bff;
      --primary-hover: #579bff;
      --primary-tonal: rgba(61, 139, 255, 0.16);
      --primary-on: #ffffff;
      --secondary: #6c8cff;
      --secondary-tonal: rgba(108, 140, 255, 0.16);
      --ok: #25c976;
      --ok-tonal: rgba(37, 201, 118, 0.16);
      --warn: #ffa726;
      --warn-tonal: rgba(255, 167, 38, 0.16);
      --danger: #ff4d4f;
      --danger-tonal: rgba(255, 77, 79, 0.16);
      --shadow-sm: none;
      --shadow-md: 0 10px 28px rgba(0, 0, 0, 0.55);
      --radar-bg: #111113;
      --radar-ring: rgba(255, 255, 255, 0.09);
      --radar-label: #9c9ca3;
      --radar-self: #3d8bff;
      --console-bg: #0c0c0e;
      --console-bar: #161618;
      --console-border: rgba(255, 255, 255, 0.07);
      --console-text: #ececef;
      --console-muted: #84848c;
    }

    /* Miuix Typography & Matte Canvas */
    :root[data-ui-style="miuix"] body {
      font-family: "MiSans", "HarmonyOS Sans SC", "PingFang SC", "SF Pro Display", "Noto Sans SC", system-ui, sans-serif;
      background-image: none;
    }

    /* Miuix Top App Bar */
    :root[data-ui-style="miuix"] header.topbar {
      border-bottom: 1px solid var(--hairline);
      backdrop-filter: blur(20px);
      -webkit-backdrop-filter: blur(20px);
    }
    :root[data-ui-style="miuix"] .brand-mark {
      border-radius: 12px;
      background: var(--primary);
      box-shadow: none;
    }
    :root[data-ui-style="miuix"] .brand-title {
      font-size: 17px;
      font-weight: 700;
      letter-spacing: -0.01em;
    }

    /* Miuix TabRow / Segmented Bar (Rounded Rectangle Tabs) */
    :root[data-ui-style="miuix"] .segmented {
      border-radius: 14px;
      padding: 4px;
      background: var(--surface-tonal);
      border: 0;
    }
    :root[data-ui-style="miuix"] .segmented.compact {
      padding: 3px;
      gap: 2px;
      border-radius: 12px;
    }
    :root[data-ui-style="miuix"] .segmented button {
      border-radius: 10px;
      padding: 7px 14px;
      font-weight: 600;
    }
    :root[data-ui-style="miuix"] .segmented.compact button {
      border-radius: 9px;
      padding: 5px 10px;
      font-size: 12px;
    }
    :root[data-ui-style="miuix"] .segmented button.active {
      background: var(--surface);
      color: var(--primary);
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.06);
    }
    :root[data-ui-style="miuix"][data-theme="dark"] .segmented button.active {
      background: #333338;
      color: #ffffff;
      box-shadow: none;
    }

    /* Miuix Borderless Flat Squircle Cards */
    :root[data-ui-style="miuix"] .card,
    :root[data-ui-style="miuix"] .kpi-card {
      border: 0;
      border-radius: 20px;
      box-shadow: var(--shadow-sm);
    }
    :root[data-ui-style="miuix"] .kpi-card:hover {
      transform: translateY(-1px);
      box-shadow: var(--shadow-md);
    }
    :root[data-ui-style="miuix"] .kpi-icon {
      border-radius: 11px;
      width: 30px;
      height: 30px;
    }
    :root[data-ui-style="miuix"] .card-title {
      font-size: 15.5px;
      font-weight: 700;
    }
    :root[data-ui-style="miuix"] .section-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--text-tertiary);
      padding-left: 2px;
      margin: 14px 0 8px;
    }

    /* Miuix Tactile Rounded-Rectangle Buttons */
    :root[data-ui-style="miuix"] button.btn {
      border-radius: 12px;
      border: 0;
      background: var(--surface-tonal);
      min-height: 40px;
      font-weight: 600;
    }
    :root[data-ui-style="miuix"] button.btn:active:not(:disabled) {
      transform: scale(0.96);
    }
    :root[data-ui-style="miuix"] button.btn.filled {
      background: var(--primary);
      color: #ffffff;
      box-shadow: none;
    }
    :root[data-ui-style="miuix"] button.btn.filled:hover:not(:disabled) {
      background: var(--primary-hover);
    }
    :root[data-ui-style="miuix"] button.btn.tonal {
      background: var(--primary-tonal);
      color: var(--primary);
    }
    :root[data-ui-style="miuix"] button.btn.ok {
      background: var(--ok-tonal);
      color: var(--ok);
    }
    :root[data-ui-style="miuix"] button.btn.danger {
      background: var(--danger-tonal);
      color: var(--danger);
    }
    :root[data-ui-style="miuix"] button.btn.icon-only {
      border-radius: 12px;
      width: 36px;
      min-height: 36px;
    }
    :root[data-ui-style="miuix"] button.btn.sm {
      border-radius: 10px;
      min-height: 34px;
    }
    :root[data-ui-style="miuix"] button.btn.xs {
      border-radius: 8px;
      min-height: 28px;
    }

    /* Miuix Hero Banner (Clean HyperOS Tint, No Purple Mesh) */
    :root[data-ui-style="miuix"] .hero-card {
      background: var(--primary-tonal);
      border: 0;
      border-radius: 16px;
      padding: 15px 16px 15px 18px;
      position: relative;
      overflow: hidden;
    }
    :root[data-ui-style="miuix"] .hero-card::before {
      content: "";
      position: absolute;
      left: 0;
      top: 12px;
      bottom: 12px;
      width: 3.5px;
      border-radius: 99px;
      background: var(--primary);
    }

    /* Miuix SuperArrow / BasicComponent Inset Lists */
    :root[data-ui-style="miuix"] .inset-group {
      background: var(--bg);
      border: 0;
      border-radius: 14px;
      padding: 4px 14px;
    }
    :root[data-ui-style="miuix"][data-theme="dark"] .inset-group {
      background: #232326;
    }
    :root[data-ui-style="miuix"] .kv {
      padding: 10px 0;
      border-bottom: 1px solid var(--hairline);
    }
    :root[data-ui-style="miuix"] .kv:last-child { border-bottom: 0; }

    /* Miuix Vitals & Progress Sliders */
    :root[data-ui-style="miuix"] .vital-box {
      background: var(--bg);
      border: 0;
      border-radius: 14px;
      padding: 11px 13px;
    }
    :root[data-ui-style="miuix"][data-theme="dark"] .vital-box {
      background: #232326;
    }
    :root[data-ui-style="miuix"] .bar {
      height: 8px;
      border-radius: 99px;
      background: var(--hairline-strong);
    }
    :root[data-ui-style="miuix"] .bar .hp { background: var(--danger); }
    :root[data-ui-style="miuix"] .bar .food { background: var(--warn); }
    :root[data-ui-style="miuix"] .progress-fill { background: var(--primary); }
    :root[data-ui-style="miuix"] .progress-fill.done { background: var(--ok); }
    :root[data-ui-style="miuix"] .progress-fill.fail { background: var(--danger); }

    /* Miuix Chips & Toggle Tiles */
    :root[data-ui-style="miuix"] .chip {
      border-radius: 8px;
      border: 0;
      padding: 3.5px 9px;
    }
    :root[data-ui-style="miuix"] .filter-chip {
      border-radius: 11px;
      border: 0;
      background: var(--surface-tonal);
      padding: 7px 12px;
      color: var(--text-secondary);
    }
    :root[data-ui-style="miuix"] .filter-chip:hover {
      color: var(--text);
    }
    :root[data-ui-style="miuix"] .filter-chip.on {
      background: var(--primary);
      color: #ffffff;
    }
    :root[data-ui-style="miuix"] .filter-chip.selected {
      background: var(--primary);
      color: #ffffff;
    }
    :root[data-ui-style="miuix"] .pill {
      border-radius: 10px;
      border: 0;
      background: var(--surface-tonal);
      padding: 5px 10px;
    }

    /* Miuix TextField / Select / Composer */
    :root[data-ui-style="miuix"] input,
    :root[data-ui-style="miuix"] select,
    :root[data-ui-style="miuix"] textarea {
      border-radius: 12px;
      border: 1.5px solid transparent;
      background-color: var(--surface-tonal);
      min-height: 42px;
      padding: 10px 13px;
    }
    :root[data-ui-style="miuix"] select {
      padding-right: 34px;
    }
    :root[data-ui-style="miuix"] input:focus,
    :root[data-ui-style="miuix"] select:focus,
    :root[data-ui-style="miuix"] textarea:focus {
      background-color: var(--surface);
      border-color: var(--primary);
      box-shadow: 0 0 0 3px var(--primary-tonal);
    }
    :root[data-ui-style="miuix"] .composer input {
      border-radius: 12px;
    }

    /* Miuix Bubbles, Item Cards, Console, Dropzone & Sheet Modal */
    :root[data-ui-style="miuix"] .msg-bubble,
    :root[data-ui-style="miuix"] .ai-bubble.bot {
      border: 0;
      border-radius: 14px;
      background: var(--surface-tonal);
    }
    :root[data-ui-style="miuix"] .msg-bubble.whisper {
      background: var(--secondary-tonal);
    }
    :root[data-ui-style="miuix"] .ai-bubble.user {
      border-radius: 14px;
      border-bottom-right-radius: 5px;
    }
    :root[data-ui-style="miuix"] .item-card {
      border: 0;
      border-radius: 14px;
      background: var(--surface-tonal);
    }
    :root[data-ui-style="miuix"] .item-card.active {
      background: var(--ok-tonal);
      box-shadow: inset 0 0 0 1.5px var(--ok);
    }
    :root[data-ui-style="miuix"] .endpoint-strip,
    :root[data-ui-style="miuix"] .progress-box,
    :root[data-ui-style="miuix"] .radar-wrap {
      border: 0;
      border-radius: 14px;
    }
    :root[data-ui-style="miuix"] .dropzone {
      border-radius: 18px;
      border: 1.5px dashed var(--hairline-strong);
      background: var(--bg);
    }
    :root[data-ui-style="miuix"][data-theme="dark"] .dropzone {
      background: #232326;
    }
    :root[data-ui-style="miuix"] .dropzone:hover,
    :root[data-ui-style="miuix"] .dropzone.drag,
    :root[data-ui-style="miuix"][data-theme="dark"] .dropzone:hover,
    :root[data-ui-style="miuix"][data-theme="dark"] .dropzone.drag {
      border-color: var(--primary);
      background: var(--primary-tonal);
    }
    :root[data-ui-style="miuix"] #authBox {
      border: 0;
      border-radius: 24px;
    }
    :root[data-ui-style="miuix"] #toast {
      border-radius: 14px;
      padding: 11px 18px;
    }

    /* Style Switcher Pill Badge */
    #uiStyleBtn {
      gap: 5px;
      font-weight: 700;
    }
    :root[data-ui-style="miuix"] #uiStyleBtn {
      background: var(--primary-tonal);
      color: var(--primary);
    }

    /* =========================================================================
       UI STYLE 3: MATERIAL 3 (Google Material You / M3 Expressive)
       Activated via <html data-ui-style="material3"> — supports Light & Dark!
       ========================================================================= */
    :root[data-ui-style="material3"] {
      --bg: #fef7ff;
      --bg-mesh-1: transparent;
      --bg-mesh-2: transparent;
      --glass: #f3edf7;
      --surface: #f7f2fa;
      --surface-tonal: #ece6f0;
      --surface-elevated: #e6e0e9;
      --hairline: #cac4d0;
      --hairline-strong: #79747e;
      --text: #1d1b20;
      --text-secondary: #49454f;
      --text-tertiary: #79747e;
      --primary: #6750a4;
      --primary-hover: #5b4596;
      --primary-tonal: #eaddff;
      --primary-on: #ffffff;
      --secondary: #625b71;
      --secondary-tonal: #e8def8;
      --ok: #146c2e;
      --ok-tonal: #c4eed0;
      --warn: #8a5100;
      --warn-tonal: #ffdea8;
      --danger: #b3261e;
      --danger-tonal: #f9dedc;
      --shadow-sm: 0 1px 2px rgba(29, 27, 32, 0.06), 0 1px 3px 1px rgba(29, 27, 32, 0.04);
      --shadow-md: 0 2px 6px 2px rgba(29, 27, 32, 0.08), 0 1px 2px rgba(29, 27, 32, 0.08);
      --radar-bg: #f3edf7;
      --radar-ring: rgba(73, 69, 79, 0.18);
      --radar-label: #49454f;
      --radar-self: #6750a4;
      --console-bg: #1d1b20;
      --console-bar: #2b2930;
      --console-border: rgba(202, 196, 208, 0.16);
      --console-text: #e6e0e9;
      --console-muted: #cac4d0;
      --radius-xl: 28px;
      --radius-lg: 20px;
      --radius-md: 12px;
      --radius-pill: 9999px;
      --ease: cubic-bezier(0.2, 0, 0, 1);
      --m3-on-primary-container: #21005d;
      --m3-on-secondary-container: #1d192b;
      --m3-inverse-surface: #322f35;
      --m3-inverse-on-surface: #f5eff7;
    }

    :root[data-ui-style="material3"][data-theme="dark"] {
      --bg: #141218;
      --bg-mesh-1: transparent;
      --bg-mesh-2: transparent;
      --glass: #211f26;
      --surface: #1d1b20;
      --surface-tonal: #2b2930;
      --surface-elevated: #36343b;
      --hairline: #49454f;
      --hairline-strong: #938f99;
      --text: #e6e0e9;
      --text-secondary: #cac4d0;
      --text-tertiary: #938f99;
      --primary: #d0bcff;
      --primary-hover: #dfceff;
      --primary-tonal: #4f378b;
      --primary-on: #381e72;
      --secondary: #ccc2dc;
      --secondary-tonal: #4a4458;
      --ok: #6dd58c;
      --ok-tonal: #0f5223;
      --warn: #ffb951;
      --warn-tonal: #643b00;
      --danger: #f2b8b5;
      --danger-tonal: #8c1d18;
      --shadow-sm: none;
      --shadow-md: 0 4px 12px rgba(0, 0, 0, 0.42);
      --radar-bg: #1d1b20;
      --radar-ring: rgba(202, 196, 208, 0.14);
      --radar-label: #cac4d0;
      --radar-self: #d0bcff;
      --console-bg: #110f14;
      --console-bar: #1d1b20;
      --console-border: rgba(202, 196, 208, 0.12);
      --console-text: #e6e0e9;
      --console-muted: #938f99;
      --m3-on-primary-container: #eaddff;
      --m3-on-secondary-container: #e8def8;
      --m3-inverse-surface: #e6e0e9;
      --m3-inverse-on-surface: #322f35;
    }

    /* M3 Typography & Solid Tonal Canvas */
    :root[data-ui-style="material3"] body {
      font-family: "Google Sans", "Roboto", "Noto Sans SC", "PingFang SC", system-ui, sans-serif;
      background-image: none;
    }

    /* M3 Top App Bar (Surface Container, no frosted blur) */
    :root[data-ui-style="material3"] header.topbar {
      background: var(--glass);
      backdrop-filter: none;
      -webkit-backdrop-filter: none;
      border-bottom: 1px solid var(--hairline);
    }
    :root[data-ui-style="material3"] .brand-mark {
      border-radius: 16px;
      background: var(--primary-tonal);
      color: var(--m3-on-primary-container);
      box-shadow: none;
    }
    :root[data-ui-style="material3"] .brand-title {
      font-size: 18px;
      font-weight: 600;
      letter-spacing: 0;
    }

    /* M3 Navigation Bar / Segmented Pill Indicators */
    :root[data-ui-style="material3"] .segmented {
      background: var(--surface);
      border: 1px solid var(--hairline);
      border-radius: 9999px;
      padding: 4px;
    }
    :root[data-ui-style="material3"] .segmented button {
      border-radius: 9999px;
      color: var(--text-secondary);
      font-weight: 600;
    }
    :root[data-ui-style="material3"] .segmented button.active {
      background: var(--secondary-tonal);
      color: var(--m3-on-secondary-container);
      box-shadow: none;
    }
    :root[data-ui-style="material3"] .segmented.compact button {
      padding: 5px 12px;
      font-size: 12px;
    }

    /* M3 Expressive Tonal Cards */
    :root[data-ui-style="material3"] .card,
    :root[data-ui-style="material3"] .kpi-card {
      background: var(--surface);
      border: 1px solid var(--hairline);
      border-radius: 28px;
      box-shadow: none;
    }
    :root[data-ui-style="material3"] .kpi-card:hover {
      background: var(--surface-tonal);
      border-color: var(--hairline);
      box-shadow: var(--shadow-sm);
    }
    :root[data-ui-style="material3"] .kpi-icon {
      border-radius: 14px;
      width: 34px;
      height: 34px;
      background: var(--primary-tonal);
      color: var(--m3-on-primary-container);
    }
    :root[data-ui-style="material3"] .kpi-icon.ok {
      background: var(--ok-tonal);
      color: var(--ok);
    }
    :root[data-ui-style="material3"] .kpi-icon.purple {
      background: var(--secondary-tonal);
      color: var(--m3-on-secondary-container);
    }
    :root[data-ui-style="material3"] .kpi-icon.warn {
      background: var(--warn-tonal);
      color: var(--warn);
    }
    :root[data-ui-style="material3"] .card-title {
      font-size: 16px;
      font-weight: 600;
      letter-spacing: 0;
    }

    /* M3 Pill Buttons with Tonal & Semantic Variants */
    :root[data-ui-style="material3"] button.btn {
      border-radius: 9999px;
      min-height: 40px;
      padding: 9px 18px;
      background: var(--surface-tonal);
      color: var(--text);
      border: 1px solid var(--hairline);
      font-weight: 600;
    }
    :root[data-ui-style="material3"] button.btn.filled {
      background: var(--primary);
      color: var(--primary-on);
      border-color: transparent;
      box-shadow: none;
    }
    :root[data-ui-style="material3"] button.btn.filled:hover:not(:disabled) {
      background: var(--primary-hover);
      box-shadow: var(--shadow-sm);
    }
    :root[data-ui-style="material3"] button.btn.tonal {
      background: var(--secondary-tonal);
      color: var(--m3-on-secondary-container);
      border-color: transparent;
    }
    :root[data-ui-style="material3"] button.btn.ok {
      background: var(--ok-tonal);
      color: var(--ok);
      border-color: transparent;
    }
    :root[data-ui-style="material3"] button.btn.danger {
      background: var(--danger-tonal);
      color: var(--danger);
      border-color: transparent;
    }
    :root[data-ui-style="material3"] button.btn.icon-only {
      width: 40px;
      min-height: 40px;
      padding: 0;
      border-radius: 9999px;
    }
    :root[data-ui-style="material3"] button.btn.sm {
      min-height: 34px;
      padding: 6px 14px;
      font-size: 12.5px;
    }
    :root[data-ui-style="material3"] button.btn.xs {
      min-height: 28px;
      padding: 3px 10px;
      font-size: 11.5px;
    }

    /* M3 Primary-Container Hero Card */
    :root[data-ui-style="material3"] .hero-card {
      background: var(--primary-tonal);
      border: 0;
      border-radius: 24px;
      padding: 16px 18px;
    }
    :root[data-ui-style="material3"] .hero-kicker,
    :root[data-ui-style="material3"] .hero-title {
      color: var(--m3-on-primary-container);
    }
    :root[data-ui-style="material3"] .hero-sub {
      color: var(--m3-on-primary-container);
      opacity: 0.84;
    }

    /* M3 Tonal Inset Groups & Vitals */
    :root[data-ui-style="material3"] .inset-group,
    :root[data-ui-style="material3"] .vital-box {
      background: var(--surface-tonal);
      border: 0;
      border-radius: 18px;
    }
    :root[data-ui-style="material3"] .bar {
      height: 6px;
      border-radius: 9999px;
      background: var(--surface-elevated);
    }
    :root[data-ui-style="material3"] .bar .hp { background: var(--danger); }
    :root[data-ui-style="material3"] .bar .food { background: var(--warn); }
    :root[data-ui-style="material3"] .progress-track {
      height: 6px;
      background: var(--secondary-tonal);
    }
    :root[data-ui-style="material3"] .progress-fill { background: var(--primary); }
    :root[data-ui-style="material3"] .progress-fill.done { background: var(--ok); }
    :root[data-ui-style="material3"] .progress-fill.fail { background: var(--danger); }

    /* M3 Official 8px Filter Chips & Badges */
    :root[data-ui-style="material3"] .chip {
      border-radius: 8px;
      border: 0;
      padding: 4px 10px;
    }
    :root[data-ui-style="material3"] .filter-chip {
      border-radius: 8px;
      border: 1px solid var(--hairline-strong);
      background: transparent;
      color: var(--text-secondary);
      padding: 6px 12px;
    }
    :root[data-ui-style="material3"] .filter-chip.on {
      background: var(--ok-tonal);
      border-color: transparent;
      color: var(--ok);
    }
    :root[data-ui-style="material3"] .filter-chip.selected {
      background: var(--secondary-tonal);
      border-color: transparent;
      color: var(--m3-on-secondary-container);
    }
    :root[data-ui-style="material3"] .pill {
      border-radius: 8px;
      border: 1px solid var(--hairline);
      background: var(--surface);
    }

    /* M3 Outlined Text Fields & Selects */
    :root[data-ui-style="material3"] input,
    :root[data-ui-style="material3"] select,
    :root[data-ui-style="material3"] textarea {
      border-radius: 12px;
      border: 1px solid var(--hairline-strong);
      background-color: var(--bg);
      min-height: 44px;
      padding: 10px 14px;
    }
    :root[data-ui-style="material3"] select {
      padding-right: 34px;
    }
    :root[data-ui-style="material3"] input:focus,
    :root[data-ui-style="material3"] select:focus,
    :root[data-ui-style="material3"] textarea:focus {
      border-color: var(--primary);
      box-shadow: inset 0 0 0 1px var(--primary);
      background-color: var(--bg);
    }
    :root[data-ui-style="material3"] .composer input {
      border-radius: 9999px;
      padding-left: 16px;
    }

    /* M3 Bubbles, Item Cards, Dropzone, Dialog & Inverse-Surface Snackbar */
    :root[data-ui-style="material3"] .msg-bubble,
    :root[data-ui-style="material3"] .ai-bubble.bot {
      background: var(--surface-tonal);
      border: 0;
      border-radius: 20px;
    }
    :root[data-ui-style="material3"] .msg-bubble.whisper {
      background: var(--secondary-tonal);
      color: var(--m3-on-secondary-container);
      border: 0;
    }
    :root[data-ui-style="material3"] .ai-bubble.user {
      background: var(--primary);
      color: var(--primary-on);
      border-radius: 20px;
      border-bottom-right-radius: 6px;
    }
    :root[data-ui-style="material3"] .item-card {
      background: var(--surface-tonal);
      border: 0;
      border-radius: 20px;
    }
    :root[data-ui-style="material3"] .item-card.active {
      background: var(--ok-tonal);
      box-shadow: inset 0 0 0 1.5px var(--ok);
    }
    :root[data-ui-style="material3"] .endpoint-strip,
    :root[data-ui-style="material3"] .progress-box,
    :root[data-ui-style="material3"] .radar-wrap {
      border: 1px solid var(--hairline);
      border-radius: 20px;
    }
    :root[data-ui-style="material3"] .dropzone {
      border-radius: 24px;
      border: 1.5px dashed var(--hairline-strong);
      background: var(--surface-tonal);
    }
    :root[data-ui-style="material3"] .dropzone:hover,
    :root[data-ui-style="material3"] .dropzone.drag {
      border-color: var(--primary);
      background: var(--primary-tonal);
    }
    :root[data-ui-style="material3"] #authBox {
      background: var(--surface);
      border: 0;
      border-radius: 28px;
      box-shadow: var(--shadow-md);
    }
    :root[data-ui-style="material3"] #toast {
      background: var(--m3-inverse-surface);
      color: var(--m3-inverse-on-surface);
      border-radius: 12px;
      padding: 12px 20px;
    }
    :root[data-ui-style="material3"] #uiStyleBtn {
      background: var(--primary-tonal);
      color: var(--m3-on-primary-container);
      border-color: transparent;
    }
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
      <p style="font-size:13px;color:var(--text-secondary);margin:0 0 14px">输入启动日志或 <code>.env</code> 中的 <code>DAEMON_TOKEN</code> 即可解锁实时控制、日志流与管理功能。</p>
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
            <span id="sseBadge" class="chip warn"><i class="dot"></i>SSE 连接中</span>
            <span id="backendBadge" class="chip">-</span>
            <span id="uptimeBadge" class="chip num">运行 0s</span>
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
        <button id="uiStyleBtn" class="btn sm" title="循环切换 UI 风格：经典 (Apple+M3) / Miuix (HyperOS) / Material 3" onclick="toggleUiStyle()" aria-label="切换 UI 风格">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>
          <span id="uiStyleLabel">经典</span>
        </button>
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
      <!-- Top 4-Tile Bento KPI Strip -->
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">联机状态与通道</span>
            <span class="kpi-icon ok">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>
            </span>
          </div>
          <div class="kpi-value" id="kpiConnTitle">等待接入</div>
          <div class="kpi-sub">
            <span id="kpiConnSub" class="num">-</span>
            <button class="btn tonal xs" onclick="switchTab('servers')">管理连接</button>
          </div>
        </div>

        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">Bot 实时任务</span>
            <span class="kpi-icon">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
            </span>
          </div>
          <div class="kpi-value num" id="kpiTaskTitle">空闲待命</div>
          <div class="kpi-sub">
            <span id="kpiTaskSub">自主模式检测中</span>
            <span id="engineBadge" class="chip num">idle</span>
          </div>
        </div>

        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">Web Gemini MCP</span>
            <span class="kpi-icon purple">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8z"/></svg>
            </span>
          </div>
          <div class="kpi-value num" id="kpiMcpTitle">0 会话 · 0 次调用</div>
          <div class="kpi-sub">
            <span id="kpiMcpSub">等待 Gemini MCP 请求</span>
            <button class="btn tonal xs" onclick="copyMcpUrl()">复制 MCP</button>
          </div>
        </div>

        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">世界 / 模组概览</span>
            <span class="kpi-icon warn">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
            </span>
          </div>
          <div class="kpi-value num" id="kpiWorldTitle">0 玩家 · 0 敌对</div>
          <div class="kpi-sub">
            <span id="kpiWorldSub" class="num">0 Mods · 0 路标</span>
            <span id="timeMood" class="chip purple">-</span>
          </div>
        </div>
      </div>

      <div class="bento-3">
        <!-- Left Column: Bot Vitals, Modes & Quick Actions -->
        <div class="stack">
          <section class="card">
            <div class="card-head">
              <h2 class="card-title">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
                Bot 当前动态
              </h2>
              <span id="activeTaskChip" class="chip">待命</span>
            </div>

            <div class="hero-card">
              <div class="hero-kicker"><i id="heroDot" class="dot"></i><span>正在执行</span></div>
              <div class="hero-title num" id="taskText">空闲待命中</div>
              <div class="hero-sub" id="taskDetail">等待玩家聊天、AI 指令或 MCP 工具调用</div>
            </div>

            <div class="inset-group">
              <div class="kv"><span>玩家 ID / 版本</span><span id="idVer" class="num">-</span></div>
              <div class="kv"><span>目标服务器</span><span id="targetServer" class="num">-</span></div>
              <div class="kv"><span>坐标 / 维度</span><span id="posDim" class="num">-</span></div>
              <div class="kv"><span>主手装备</span><span id="heldText">空</span></div>
              <div class="kv"><span>等级 / 游戏模式</span><span id="xpMode" class="num">-</span></div>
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

        <!-- Middle Column: Server Live Chat + Radar + Active Plan -->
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
              <span id="radarDimChip" class="chip">当前维度</span>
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
            <div id="planBox" class="list" style="max-height:145px"><div class="empty-hint">暂无进行中的多步计划</div></div>
          </section>
        </div>

        <!-- Right Column: Inventory/Mods/Memory Tabs + Unified Live Log Center -->
        <div class="stack">
          <section class="card">
            <div class="card-head">
              <h2 class="card-title">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/></svg>
                背包 · 模组 · 记忆库
              </h2>
              <span id="invSummaryChip" class="chip num">空位 36</span>
            </div>
            <div class="segmented compact block" style="margin-bottom:12px" role="tablist">
              <button type="button" class="active" data-sub="inv" onclick="switchSubTab('inv')">背包</button>
              <button type="button" data-sub="chests" onclick="switchSubTab('chests')">共享箱</button>
              <button type="button" data-sub="mods" onclick="switchSubTab('mods')">Mod 列表</button>
              <button type="button" data-sub="memory" onclick="switchSubTab('memory')">路标/笔记</button>
            </div>
            <div id="sub-inv" style="max-height:175px;overflow-y:auto"><div id="invBox"></div></div>
            <div id="sub-chests" style="display:none;max-height:175px;overflow-y:auto"><div id="chestBox" class="list"></div></div>
            <div id="sub-mods" style="display:none;max-height:175px;overflow-y:auto"><div id="modsBox"></div></div>
            <div id="sub-memory" style="display:none;max-height:175px;overflow-y:auto"><div id="memoryBox" class="list"></div></div>
          </section>

          <section class="card">
            <div class="card-head">
              <h2 class="card-title">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
                全局实时运行日志
              </h2>
              <span id="logCountChip" class="chip num">0 条</span>
            </div>
            <div class="chip-group" id="globalLogFilters">
              <button type="button" class="filter-chip selected" data-filter="all" onclick="setGlobalLogFilter('all')">全部</button>
              <button type="button" class="filter-chip" data-filter="connection" onclick="setGlobalLogFilter('connection')">连接</button>
              <button type="button" class="filter-chip" data-filter="ai" onclick="setGlobalLogFilter('ai')">AI · MCP</button>
              <button type="button" class="filter-chip" data-filter="bot" onclick="setGlobalLogFilter('bot')">游戏</button>
              <button type="button" class="filter-chip" data-filter="error" onclick="setGlobalLogFilter('error')">异常</button>
            </div>
            <div class="live-console">
              <div class="console-head">
                <span class="console-title"><i id="globalLiveDot" class="dot pulse" style="color:#34d399"></i> Live Stream (SSE)</span>
                <div class="console-actions">
                  <button type="button" class="console-btn" onclick="copyConsoleLogs('all')">复制</button>
                  <button type="button" class="console-btn" onclick="clearServerLogs()">清空</button>
                </div>
              </div>
              <div id="globalConsoleBody" class="console-body tall">
                <div class="console-empty">正在载入守护进程实时日志...</div>
              </div>
            </div>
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

          <!-- Web Gemini Remote MCP Quick Strip -->
          <div class="endpoint-strip">
            <div style="min-width:0;flex:1">
              <div style="font-size:11.5px;font-weight:700;color:var(--text-secondary);margin-bottom:2px">Web Gemini 远程 MCP 接入地址（填进 gemini.google.com 扩展）</div>
              <div id="mcpEndpointUrl" class="endpoint-url">-</div>
            </div>
            <div style="display:flex;gap:6px;align-items:center;flex-shrink:0">
              <span id="mcpLiveBadge" class="chip purple num">0 次调用</span>
              <button type="button" class="btn tonal xs" onclick="copyMcpUrl()">复制地址</button>
            </div>
          </div>

          <!-- Google Antigravity (agy CLI / App / IDE) Quick Strip -->
          <div class="endpoint-strip">
            <div style="min-width:0;flex:1">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:2px">
                <span style="font-size:11.5px;font-weight:700;color:var(--text-secondary)">Google Antigravity (agy CLI / App / IDE) 一键挂载</span>
                <span id="agyStatusChip" class="chip info">检测中...</span>
              </div>
              <div id="agyCmdPreview" class="endpoint-url">agy mcp add ...</div>
            </div>
            <div style="display:flex;gap:6px;align-items:center;flex-shrink:0;flex-wrap:wrap">
              <button type="button" class="btn tonal xs" onclick="copyAgyMcpCmd()">复制 agy 命令</button>
              <button type="button" class="btn xs" onclick="copyAgyJsonConfig()">复制 JSON</button>
            </div>
          </div>

          <div id="aiFeed" class="ai-feed">
            <div class="ai-bubble bot">准备就绪～你可以直接在网页版 Gemini 通过上方 MCP 挂载全部 58 个工具并使用 Gems；也可以直接在下方发指令测试容器内 AI / 规划引擎！</div>
          </div>

          <div class="chip-group" style="margin-top:10px">
            <button type="button" class="filter-chip" onclick="quickAiPrompt('汇报你现在的位置、血量、背包和周围情况')">汇报周边情况</button>
            <button type="button" class="filter-chip" onclick="quickAiPrompt('换上背包里最强的装备和武器')">换最强装备</button>
            <button type="button" class="filter-chip" onclick="quickAiPrompt('把多余物品分类存入附近共享箱')">整理共享箱</button>
            <button type="button" class="filter-chip" onclick="quickAiPrompt('在公屏跟大家打个招呼')">公屏打招呼</button>
          </div>

          <div class="composer">
            <input id="aiPromptInput" placeholder="输入给 AI / Bot 的指令..." onkeydown="if(event.key==='Enter')sendAiPrompt()" />
            <button id="aiSendBtn" class="btn filled" onclick="sendAiPrompt()">发送</button>
          </div>

          <!-- Dedicated AI & MCP Live Execution Console -->
          <div class="live-console">
            <div class="console-head">
              <span class="console-title">
                <i id="aiLogDot" class="dot" style="color:#a78bfa"></i>
                AI 指挥 &amp; Web Gemini MCP 实时日志
              </span>
              <div class="console-actions">
                <span id="aiLiveStatus" class="chip info">空闲就绪</span>
                <button type="button" class="console-btn" onclick="copyConsoleLogs('ai')">复制</button>
                <button type="button" class="console-btn" onclick="clearServerLogs()">清空</button>
              </div>
            </div>
            <div id="aiConsoleBody" class="console-body">
              <div class="console-empty">发送 AI 指令，或在网页版 Gemini 触发 MCP 工具调用后，每一步耗时与返回结果会实时打印在这里。</div>
            </div>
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
          <div id="personaList" class="list" style="max-height:240px;margin-bottom:14px"></div>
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
            <span id="connCardStatusChip" class="chip off"><i class="dot"></i>未连接</span>
          </div>

          <!-- Current Connection Snapshot Strip -->
          <div id="connCurrentStrip" class="endpoint-strip" style="margin-bottom:14px">
            <div style="min-width:0;flex:1">
              <div style="font-size:11.5px;font-weight:700;color:var(--text-secondary)">当前活动连接</div>
              <div id="connCurrentText" class="endpoint-url">检测中...</div>
            </div>
            <button type="button" id="copyWsBtn" class="btn tonal xs" style="display:none" onclick="copyModBridgeWs()">复制 WS</button>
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
            <button id="connectBtn" class="btn filled" onclick="connectServer()">加入 / 切换服务器</button>
            <button id="disconnectBtn" class="btn danger" onclick="disconnectServer()">退出当前服务器</button>
          </div>

          <!-- Dedicated Live Connection & Handshake Console -->
          <div class="live-console">
            <div class="console-head">
              <span class="console-title">
                <i id="connLogDot" class="dot" style="color:#38bdf8"></i>
                连接与握手实时日志
              </span>
              <div class="console-actions">
                <span id="connLiveStatus" class="chip">等待操作</span>
                <button type="button" class="console-btn" onclick="copyConsoleLogs('connection')">复制</button>
                <button type="button" class="console-btn" onclick="clearServerLogs()">清空</button>
              </div>
            </div>
            <div id="connConsoleBody" class="console-body">
              <div class="console-empty">点击「加入 / 切换服务器」或「开始探测」后，每一步握手、ModBridge 监听状态、微软登录码及报错会实时输出在这里。</div>
            </div>
          </div>

          <div class="section-label">常用服务器书签</div>
          <div id="savedServersList" class="list" style="max-height:190px"></div>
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
            <div class="section-label" style="margin-top:0">模组适配生成方式</div>
            <div class="segmented block" role="radiogroup" aria-label="模组适配生成方式">
              <button type="button" id="adaptStdBtn" class="active" onclick="setBridgeAdaptMode('standard')">标准模式</button>
              <button type="button" id="adaptProbeBtn" onclick="setBridgeAdaptMode('runtime_probe')">路线 A：运行时自省</button>
              <button type="button" id="adaptAutoBtn" onclick="setBridgeAdaptMode('auto_generate')">路线 B：整合包生成</button>
            </div>
            <div id="bridgeAdaptHint" style="margin-top:8px;font-size:12px;color:var(--text-secondary);line-height:1.5">
              <strong>标准模式：</strong>内置通用桥接 + 全套主流模组适配器（Create / YSM / 女仆 / 农夫乐事 / TACZ / 铁魔法 / 拔刀剑 / PlayerRevive / 超越维度 / FTB Quests），安全稳定且支持缓存秒出。
            </div>
            <div id="bridgeAutoModsWrap" style="display:none;margin-top:10px">
              <label class="field">路线 B 目标模组列表（上传左侧整合包自动填充，也可手动输入逗号分隔的 Mod 名）
                <input id="bridgeCustomMods" placeholder="例如：cataclysm, supplementaries, yuushya, minevegas" />
              </label>
            </div>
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
    // Safe localStorage helpers (prevent SecurityError in restricted webviews/iframes)
    function safeGetStorage(key) {
      try { return localStorage.getItem(key); } catch { return null; }
    }
    function safeSetStorage(key, value) {
      try { localStorage.setItem(key, value); } catch {}
    }
    function safeRemoveStorage(key) {
      try { localStorage.removeItem(key); } catch {}
    }

    // Theme management (Apple adaptive Light / Dark with localStorage override)
    const rootEl = document.documentElement;
    function applyTheme(mode) {
      rootEl.setAttribute('data-theme', mode);
      safeSetStorage('mc_acp_theme', mode);
      if (typeof lastState !== 'undefined' && lastState) drawRadar(lastState);
    }
    const savedTheme = safeGetStorage('mc_acp_theme');
    const initialTheme = savedTheme || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    rootEl.setAttribute('data-theme', initialTheme);
    function toggleTheme() {
      applyTheme(rootEl.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
    }

    // Multi UI Style management ('classic' Apple+M3, 'miuix' HyperOS, 'material3' Google M3)
    const UI_STYLE_ORDER = ['classic', 'miuix', 'material3'];
    const UI_STYLE_LABELS = { classic: '经典', miuix: 'Miuix', material3: 'Material 3' };
    const UI_STYLE_TOASTS = {
      classic: '已切换至经典 (Apple + M3) 风格',
      miuix: '已切换至 Miuix (HyperOS) 风格',
      material3: '已切换至 Material 3 (Material You) 风格',
    };
    function normalizeUiStyle(raw) {
      const v = String(raw || '').trim().toLowerCase();
      if (v === 'miuix') return 'miuix';
      if (v === 'material3' || v === 'm3' || v === 'material') return 'material3';
      return 'classic';
    }
    function syncUiStyleLabel(style) {
      const labelEl = document.getElementById('uiStyleLabel');
      const btnEl = document.getElementById('uiStyleBtn');
      if (labelEl) labelEl.textContent = UI_STYLE_LABELS[style] || '经典';
      if (btnEl) btnEl.setAttribute('aria-pressed', style === 'classic' ? 'false' : 'true');
    }
    function applyUiStyle(style, silent) {
      const normalized = normalizeUiStyle(style);
      rootEl.setAttribute('data-ui-style', normalized);
      safeSetStorage('mc_acp_ui_style', normalized);
      syncUiStyleLabel(normalized);
      if (!silent && typeof lastState !== 'undefined' && lastState) {
        drawRadar(lastState);
      }
      if (!silent) {
        showToast(UI_STYLE_TOASTS[normalized] || UI_STYLE_TOASTS.classic);
      }
    }
    const qs = new URLSearchParams(location.search);
    const qsStyle = (qs.get('style') || '').toLowerCase();
    const savedUiStyle = (qsStyle === 'miuix' || qsStyle === 'classic' || qsStyle === 'material3' || qsStyle === 'm3')
      ? normalizeUiStyle(qsStyle)
      : normalizeUiStyle(safeGetStorage('mc_acp_ui_style') || 'classic');
    applyUiStyle(savedUiStyle, true);
    function toggleUiStyle() {
      const cur = normalizeUiStyle(rootEl.getAttribute('data-ui-style'));
      const next = UI_STYLE_ORDER[(UI_STYLE_ORDER.indexOf(cur) + 1) % UI_STYLE_ORDER.length];
      applyUiStyle(next, false);
    }

    if (qs.get('token')) {
      safeSetStorage('mc_acp_token', qs.get('token'));
      history.replaceState(null, '', location.pathname);
    }
    let token = safeGetStorage('mc_acp_token') || '';
    let es = null;
    let pollTimer = null;
    let toastTimer = null;
    let lastState = null;
    let lastTelemetry = null;
    let lastProbe = null;
    let lastConnection = null;
    let connectionFormInit = false;
    let bridgeFormat = 'jar';
    let bridgeAdaptMode = 'standard';
    let lastModpackAnalysis = null;
    let bridgePollTimer = null;
    let lastArtifactUrl = null;
    let lastArtifactName = null;

    // Unified live log store (synced from GET /api/logs + SSE event: log_entry)
    let allLogs = [];
    const seenLogIds = new Set();
    let localLogSeq = -1;
    let globalLogFilter = 'all';
    let aiInFlightTimer = null;
    let connInFlightTimer = null;

    function formatDuration(sec) {
      sec = Math.max(0, Math.floor(sec || 0));
      if (sec < 60) return sec + 's';
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      if (m < 60) return m + 'm ' + s + 's';
      const h = Math.floor(m / 60);
      return h + 'h ' + (m % 60) + 'm';
    }

    function formatTime(ts) {
      try {
        return new Date(ts || Date.now()).toLocaleTimeString([], { hour12: false });
      } catch {
        return '';
      }
    }

    function getWebMcpUrl() {
      return location.origin + '/mcp/' + encodeURIComponent(token || '<TOKEN>');
    }

    function getAgyMcpCmd() {
      return 'agy mcp add --header "Authorization: Bearer ' + (token || '<TOKEN>') + '" minecraft ' + location.origin + '/mcp';
    }

    function getAgyMcpConfigJson() {
      return JSON.stringify({
        mcpServers: {
          minecraft: {
            serverUrl: location.origin + '/mcp',
            headers: {
              Authorization: 'Bearer ' + (token || '<TOKEN>'),
            },
          },
        },
      }, null, 2);
    }

    function copyAgyMcpCmd() {
      copyText(getAgyMcpCmd(), ' agy mcp add 命令');
    }

    function copyAgyJsonConfig() {
      copyText(getAgyMcpConfigJson(), ' Antigravity mcp_config.json');
    }

    async function refreshAgyInfo() {
      const cmdEl = document.getElementById('agyCmdPreview');
      const chipEl = document.getElementById('agyStatusChip');
      if (cmdEl) cmdEl.textContent = getAgyMcpCmd();
      if (!chipEl) return;
      try {
        const res = await api('/api/agy/info');
        if (res.agy && res.agy.available) {
          chipEl.className = 'chip ok';
          chipEl.textContent = '本机 agy v' + (res.agy.version || 'ready');
        } else {
          chipEl.className = 'chip info';
          chipEl.textContent = '支持远程 agy 挂载';
        }
      } catch {
        chipEl.className = 'chip info';
        chipEl.textContent = '支持远程 agy 挂载';
      }
    }

    async function copyText(text, label) {
      try {
        await navigator.clipboard.writeText(text);
        showToast('已复制' + (label || '内容'));
      } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        showToast('已复制' + (label || '内容'));
      }
    }

    function copyMcpUrl() {
      copyText(getWebMcpUrl(), ' Web Gemini MCP 链接');
    }

    function copyModBridgeWs() {
      const ws = (lastConnection && lastConnection.modBridgeWsUrl) || document.getElementById('bridgeWsUrl').value || 'ws://127.0.0.1:38476/ws';
      copyText(ws, ' ModBridge WebSocket 地址');
    }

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
      updateBridgeGenBtnLabel();
    }

    function setBridgeAdaptMode(mode) {
      bridgeAdaptMode = (mode === 'runtime_probe' || mode === 'auto_generate') ? mode : 'standard';
      document.getElementById('adaptStdBtn').classList.toggle('active', bridgeAdaptMode === 'standard');
      document.getElementById('adaptProbeBtn').classList.toggle('active', bridgeAdaptMode === 'runtime_probe');
      document.getElementById('adaptAutoBtn').classList.toggle('active', bridgeAdaptMode === 'auto_generate');
      const hint = document.getElementById('bridgeAdaptHint');
      const autoWrap = document.getElementById('bridgeAutoModsWrap');
      if (autoWrap) autoWrap.style.display = bridgeAdaptMode === 'auto_generate' ? 'block' : 'none';
      if (hint) {
        if (bridgeAdaptMode === 'runtime_probe') {
          hint.innerHTML = '<strong>路线 A（运行时自省）：</strong>在标准模式基础上启用 <code>mod_probe_api</code> + 沙箱保护的 <code>mod_invoke_safe</code>，Bot 遇到未知新 Mod 可现场探测 DataComponent / 方法并动态调用（复用基础缓存，秒出）。';
        } else if (bridgeAdaptMode === 'auto_generate') {
          const count = lastModpackAnalysis && lastModpackAnalysis.allMods ? lastModpackAnalysis.allMods.length : 0;
          hint.innerHTML = '<strong>路线 B（整合包自动生成）：</strong>自动扫描整合包中未覆盖的模组，生成专属 <code>AutoGeneratedModpackAdapter.java</code> 并编入产物' + (count > 0 ? '（已识别 <strong>' + count + '</strong> 个服务端模组）' : '（建议先在左侧上传整合包清单，或在下方手动填写）') + '。';
        } else {
          hint.innerHTML = '<strong>标准模式：</strong>内置通用桥接 + 全套主流模组适配器（Create / YSM / 女仆 / 农夫乐事 / TACZ / 铁魔法 / 拔刀剑 / PlayerRevive / 超越维度 / FTB Quests），安全稳定且支持缓存秒出。';
        }
      }
      updateBridgeGenBtnLabel();
    }

    function updateBridgeGenBtnLabel() {
      const btn = document.getElementById('genBundleBtn');
      if (!btn) return;
      const modeTag = bridgeAdaptMode === 'runtime_probe'
        ? '（路线 A）'
        : bridgeAdaptMode === 'auto_generate'
          ? '（路线 B）'
          : '';
      btn.textContent = bridgeFormat === 'jar'
        ? '直接生成并下载 .jar' + modeTag
        : '生成并下载源码构建包 .zip' + modeTag;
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
      safeSetStorage('mc_acp_token', token);
      hideAuth();
      boot();
      showToast('已更新访问 Token');
    }
    function clearToken() {
      safeRemoveStorage('mc_acp_token');
      token = '';
      showAuth();
    }

    function switchTab(name) {
      document.querySelectorAll('nav.segmented button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
      document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.id === 'tab-' + name));
      if (name === 'servers') refreshConnection().catch(() => {});
      if (name === 'ai') {
        refreshPersonas().catch(() => {});
        refreshAgyInfo().catch(() => {});
        const el = document.getElementById('mcpEndpointUrl');
        if (el) el.textContent = getWebMcpUrl();
      }
      if (name === 'modpack') refreshBridgeEnv().catch(() => {});
      if (name === 'live' && lastState) setTimeout(() => drawRadar(lastState), 20);
      renderAllConsoles();
    }

    function switchSubTab(sub) {
      document.querySelectorAll('#tab-live [data-sub]').forEach(b => b.classList.toggle('active', b.dataset.sub === sub));
      ['inv', 'chests', 'mods', 'memory'].forEach(k => {
        const el = document.getElementById('sub-' + k);
        if (el) el.style.display = k === sub ? 'block' : 'none';
      });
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

    // ==================== UNIFIED LIVE LOG CONSOLES ====================
    function ingestLogEntry(entry) {
      if (!entry) return;
      if (typeof entry.id === 'number' && entry.id > 0) {
        if (seenLogIds.has(entry.id)) return;
        seenLogIds.add(entry.id);
      }
      allLogs.push(entry);
      if (allLogs.length > 320) {
        allLogs.splice(0, allLogs.length - 320);
      }
      renderAllConsoles();
    }

    function pushLocalLog(scope, level, message, detail) {
      ingestLogEntry({
        id: localLogSeq--,
        ts: Date.now(),
        scope: scope || 'system',
        level: level || 'info',
        message: String(message || ''),
        detail: detail ? String(detail) : undefined,
      });
    }

    function pushLog(text) {
      pushLocalLog('system', 'info', text);
    }

    function setGlobalLogFilter(filter) {
      globalLogFilter = filter;
      document.querySelectorAll('#globalLogFilters .filter-chip').forEach(b => {
        b.classList.toggle('selected', b.dataset.filter === filter);
      });
      renderAllConsoles();
    }

    function filterLogsFor(mode) {
      if (mode === 'connection') {
        return allLogs.filter(l => l.scope === 'connection' || l.scope === 'probe' || l.scope === 'system');
      }
      if (mode === 'ai') {
        return allLogs.filter(l => l.scope === 'ai' || l.scope === 'mcp' || l.scope === 'tool');
      }
      if (mode === 'bot') {
        return allLogs.filter(l => l.scope === 'bot' || l.scope === 'tool' || l.scope === 'bridge');
      }
      if (mode === 'error') {
        return allLogs.filter(l => l.level === 'error' || l.level === 'warn');
      }
      return allLogs;
    }

    const SCOPE_LABELS = {
      connection: 'CONN',
      ai: 'AI',
      mcp: 'MCP',
      tool: 'TOOL',
      probe: 'PROBE',
      bridge: 'MOD',
      bot: 'BOT',
      system: 'SYS',
    };

    function renderConsoleInto(elId, entries, emptyText) {
      const box = document.getElementById(elId);
      if (!box) return;
      if (!entries.length) {
        box.innerHTML = '<div class="console-empty">' + escapeHtml(emptyText) + '</div>';
        return;
      }
      const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 48;
      box.innerHTML = entries.slice(-120).map(l => {
        const sc = l.scope || 'system';
        const lv = l.level || 'info';
        const lbl = SCOPE_LABELS[sc] || sc.toUpperCase();
        return '<div class="clog-line lv-' + escapeHtml(lv) + '">' +
          '<span class="clog-ts num">' + escapeHtml(formatTime(l.ts)) + '</span>' +
          '<span class="clog-scope sc-' + escapeHtml(sc) + '">' + escapeHtml(lbl) + '</span>' +
          '<span class="clog-msg">' + escapeHtml(l.message) + '</span>' +
          (l.detail ? '<span class="clog-detail">' + escapeHtml(l.detail) + '</span>' : '') +
        '</div>';
      }).join('');
      if (nearBottom) box.scrollTop = box.scrollHeight;
    }

    function renderAllConsoles() {
      const countEl = document.getElementById('logCountChip');
      if (countEl) countEl.textContent = allLogs.length + ' 条';
      renderConsoleInto(
        'globalConsoleBody',
        filterLogsFor(globalLogFilter),
        '暂无匹配的实时日志，执行连接、AI 指令、MCP 调用或游戏交互后将实时显示。'
      );
      renderConsoleInto(
        'aiConsoleBody',
        filterLogsFor('ai'),
        '发送 AI 指令，或在网页版 Gemini 触发 MCP 工具调用后，每一步耗时与返回结果会实时打印在这里。'
      );
      renderConsoleInto(
        'connConsoleBody',
        filterLogsFor('connection'),
        '点击「加入 / 切换服务器」或「开始探测」后，每一步握手、ModBridge 监听状态、微软登录码及报错会实时输出在这里。'
      );
    }

    function copyConsoleLogs(mode) {
      const list = filterLogsFor(mode === 'all' ? globalLogFilter : mode);
      if (!list.length) { showToast('当前没有可复制的日志'); return; }
      const text = list.map(l =>
        '[' + formatTime(l.ts) + '][' + (l.scope || 'sys').toUpperCase() + '][' + (l.level || 'info').toUpperCase() + '] ' +
        l.message + (l.detail ? ' | ' + l.detail : '')
      ).join('\\n');
      copyText(text, ' ' + list.length + ' 条日志');
    }

    async function clearServerLogs() {
      try {
        await api('/api/logs', { method: 'DELETE' });
        allLogs = [];
        seenLogIds.clear();
        renderAllConsoles();
        showToast('日志已清空');
      } catch (e) {
        showToast('清空失败：' + e.message);
      }
    }

    async function loadInitialLogs() {
      try {
        const res = await api('/api/logs?limit=200');
        if (Array.isArray(res.logs)) {
          allLogs = [];
          seenLogIds.clear();
          res.logs.forEach(ingestLogEntry);
        }
      } catch {}
    }

    async function callTool(name, args) {
      try {
        const res = await api('/tools/' + encodeURIComponent(name), { method: 'POST', body: JSON.stringify(args) });
        const msg = res.message || JSON.stringify(res);
        showToast(msg.slice(0, 68));
        await refresh();
      } catch (e) {
        pushLocalLog('tool', 'error', '调用工具 ' + name + ' 失败', e.message);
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
      const primaryColor = cs.getPropertyValue('--primary').trim() || '#0071e3';
      const primaryHalo = cs.getPropertyValue('--primary-tonal').trim() || 'rgba(0, 113, 227, 0.22)';

      const cx = cssW / 2, cy = cssH / 2, scale = Math.min(cssW, cssH) / 76;
      ctx.clearRect(0, 0, cssW, cssH);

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
      (state.nearbyPlayers || []).forEach(p => p && p.position && dot(p.position.x, p.position.z, primaryColor, p.name));

      ctx.fillStyle = primaryHalo;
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
        const time = c.timestamp ? formatTime(c.timestamp) : '';
        const tag = c.whisper ? '<span class="chip purple" style="font-size:10px;padding:1px 6px">私聊</span> ' : '';
        return '<div class="msg-bubble ' + (c.whisper ? 'whisper' : '') + '">' +
          '<div class="meta"><span>' + tag + '<span class="sender">' + escapeHtml(c.sender) + '</span></span><span class="num">' + escapeHtml(time) + '</span></div>' +
          '<div>' + escapeHtml(c.message) + '</div></div>';
      }).join('');
      if (nearBottom) feed.scrollTop = feed.scrollHeight;
    }

    function renderState(s, telemetry) {
      lastState = s;
      if (telemetry) lastTelemetry = telemetry;
      const t = telemetry || lastTelemetry || {};

      const badge = document.getElementById('connBadge');
      badge.innerHTML = '<i class="dot ' + (s.connected ? 'pulse' : '') + '"></i>' + (s.connected ? '在线' : '离线');
      badge.className = 'chip ' + (s.connected ? 'ok' : 'off');
      const backendText = (s.backend || 'mineflayer') + (s.modLoader && s.modLoader !== 'unknown' ? ' · ' + s.modLoader : '');
      document.getElementById('backendBadge').textContent = backendText;
      document.getElementById('uptimeBadge').textContent = '运行 ' + formatDuration(t.uptimeSec || 0);

      // Topbar & AI Session Badges
      document.getElementById('engineBadge').textContent =
        (t.lastEngine || 'idle') + ' · fast ' + (t.fastCommandHits || 0);
      const sb = document.getElementById('sessionBadge');
      const aiLbl = document.getElementById('aiSessionLabel');
      if (t.acpSessionId) {
        const prefix = t.acpIsAgy ? 'AGY ACP' : 'ACP';
        sb.style.display = 'inline-flex';
        sb.textContent = prefix + ': ' + String(t.acpSessionId).slice(0, 12) + (t.acpSessionResumed ? ' 续接' : '');
        aiLbl.textContent = prefix + (t.acpAgentVersion ? ' v' + t.acpAgentVersion : '') + ' · ' + String(t.acpSessionId).slice(0, 14);
        aiLbl.className = 'chip ok';
      } else {
        sb.style.display = 'none';
        aiLbl.textContent = 'Daemon · MCP (' + (t.mcpSessionMode || 'stateful') + ')';
        aiLbl.className = 'chip info';
      }

      // KPI 1: Connection
      document.getElementById('kpiConnTitle').textContent = s.connected
        ? '已在线 · ' + s.username
        : (lastConnection && lastConnection.disconnectedManually
          ? '已手动退出服务器'
          : (s.backend === 'mod_bridge' ? '等待伴生 Mod 连入' : '未连接服务器'));
      document.getElementById('kpiConnSub').textContent = backendText + ' · ' + (s.version || 'auto');

      // KPI 2 + Hero Activity Card
      const heroDot = document.getElementById('heroDot');
      const activeChip = document.getElementById('activeTaskChip');
      const activeModesCount = s.modes
        ? ['self_defense', 'auto_eat', 'auto_armor', 'cowardice'].filter(k => s.modes[k]).length
        : 0;

      if (s.activeTask) {
        const sec = Math.max(0, Math.round((Date.now() - (s.activeTask.startedAt || Date.now())) / 1000));
        const label = s.activeTask.name + ' · ' + sec + 's';
        document.getElementById('taskText').textContent = label;
        document.getElementById('taskDetail').textContent = s.activeTask.detail || ('状态: ' + s.activeTask.status);
        document.getElementById('kpiTaskTitle').textContent = label;
        document.getElementById('kpiTaskSub').textContent = '任务执行中 · ' + activeModesCount + ' 项自主开启';
        heroDot.className = 'dot pulse';
        activeChip.className = 'chip info';
        activeChip.innerHTML = '<i class="dot pulse"></i>运行中 ' + sec + 's';
      } else if (s.modes && s.modes.followTarget) {
        document.getElementById('taskText').textContent = '正在跟随 · ' + s.modes.followTarget;
        document.getElementById('taskDetail').textContent = '持续跟随模式运行中';
        document.getElementById('kpiTaskTitle').textContent = '跟随 ' + s.modes.followTarget;
        document.getElementById('kpiTaskSub').textContent = activeModesCount + ' 项自主守护开启';
        heroDot.className = 'dot pulse';
        activeChip.className = 'chip ok';
        activeChip.innerHTML = '<i class="dot pulse"></i>跟随中';
      } else if (s.modes && s.modes.guardPosition) {
        document.getElementById('taskText').textContent = '区域守卫 · 半径 ' + s.modes.guardRadius + 'm';
        document.getElementById('taskDetail').textContent = '自动警戒附近敌对生物';
        document.getElementById('kpiTaskTitle').textContent = '区域守卫 ' + s.modes.guardRadius + 'm';
        document.getElementById('kpiTaskSub').textContent = activeModesCount + ' 项自主守护开启';
        heroDot.className = 'dot pulse';
        activeChip.className = 'chip purple';
        activeChip.innerHTML = '<i class="dot pulse"></i>守卫中';
      } else {
        document.getElementById('taskText').textContent = s.connected ? '在线空闲待命' : '尚未连接服务器';
        document.getElementById('taskDetail').textContent = s.connected
          ? '可在服内聊天、网页版 Gemini MCP 或指挥台随时下达任务'
          : '前往「探测 & 服务器」一键检测并连接目标服务器';
        document.getElementById('kpiTaskTitle').textContent = s.connected ? '在线空闲待命' : '离线待机';
        document.getElementById('kpiTaskSub').textContent = activeModesCount + ' 项自主模式已启用';
        heroDot.className = 'dot';
        activeChip.className = s.connected ? 'chip ok' : 'chip';
        activeChip.textContent = s.connected ? '就绪' : '待命';
      }

      // KPI 3: Web Gemini MCP
      const mcpSess = t.activeMcpSessions || 0;
      const mcpCalls = t.mcpTotalCalls || 0;
      document.getElementById('kpiMcpTitle').textContent = mcpSess + ' 会话 · ' + mcpCalls + ' 次调用';
      document.getElementById('kpiMcpSub').textContent = t.mcpLastTool
        ? '最近: ' + t.mcpLastTool + ' (' + formatTime(t.mcpLastCallAt) + ')'
        : '通过 HTTPS /mcp/<token> 接入';
      const mcpBadge = document.getElementById('mcpLiveBadge');
      if (mcpBadge) mcpBadge.textContent = mcpSess + ' 会话 · ' + mcpCalls + ' 次';
      const mcpUrlEl = document.getElementById('mcpEndpointUrl');
      if (mcpUrlEl) mcpUrlEl.textContent = getWebMcpUrl();
      const agyCmdEl = document.getElementById('agyCmdPreview');
      if (agyCmdEl) agyCmdEl.textContent = getAgyMcpCmd();

      // KPI 4: World & Mods
      const playersCount = (s.nearbyPlayers || []).length;
      const hostilesCount = (s.nearbyHostiles || []).length;
      const modsCount = (s.loadedMods || []).length;
      const wpCount = (s.waypoints || []).length;
      document.getElementById('kpiWorldTitle').textContent = playersCount + ' 玩家 · ' + hostilesCount + ' 敌对';
      document.getElementById('kpiWorldSub').textContent = modsCount + ' Mods · ' + wpCount + ' 路标 · ' + (s.notes || []).length + ' 笔记';

      document.getElementById('idVer').textContent = s.username + ' (' + s.version + ')';
      document.getElementById('posDim').textContent = Math.round(s.position.x) + ', ' + Math.round(s.position.y) + ', ' + Math.round(s.position.z) + ' · ' + s.dimension;
      document.getElementById('radarDimChip').textContent = s.dimension || 'overworld';
      document.getElementById('xpMode').textContent = 'Lv.' + (s.experienceLevel || 0) + ' · ' + (s.gameMode || 'survival');
      document.getElementById('timeMood').textContent = s.dayPhase + ' · ' + (s.mood ? s.mood.mood : 'energetic');
      document.getElementById('hpText').textContent = s.health + ' / 20';
      document.getElementById('hpBar').style.width = Math.min(100, Math.max(0, (s.health / 20) * 100)) + '%';
      document.getElementById('foodText').textContent = s.food + ' / 20';
      document.getElementById('foodBar').style.width = Math.min(100, Math.max(0, (s.food / 20) * 100)) + '%';
      document.getElementById('heldText').textContent = s.heldItem || '空';
      document.getElementById('invSummaryChip').textContent = '物品 ' + (s.inventory || []).length + ' · 空位 ' + (s.emptySlots ?? '-');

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

      const modsBox = document.getElementById('modsBox');
      modsBox.innerHTML = (s.loadedMods || []).length
        ? s.loadedMods.slice(0, 60).map(m => '<span class="pill">' + escapeHtml(m.name || m.id) + (m.version ? ' <span style="opacity:.65">' + escapeHtml(m.version) + '</span>' : '') + '</span>').join('')
        : '<div class="empty-hint">尚未获取到 Mod 列表（接入 ModBridge 后自动同步服务端全部已加载模组）</div>';

      const memBox = document.getElementById('memoryBox');
      const memItems = [];
      (s.waypoints || []).forEach(w => {
        memItems.push('<div class="pill num">📍 ' + escapeHtml(w.name) + ' (' + Math.round(w.x) + ',' + Math.round(w.y) + ',' + Math.round(w.z) + ' · ' + escapeHtml(w.dimension || 'overworld') + ')</div>');
      });
      (s.notes || []).forEach(n => {
        memItems.push('<div class="pill">📝 ' + escapeHtml(n) + '</div>');
      });
      memBox.innerHTML = memItems.length ? memItems.join('') : '<div class="empty-hint">暂无路标或记忆笔记</div>';

      drawRadar(s);
    }

    function renderConnection(conn, servers) {
      lastConnection = conn;
      const targetSummary = conn.backend === 'mod_bridge'
        ? 'ModBridge (' + (conn.modBridgeWsUrl || ':38476/ws') + ')'
        : conn.host + ':' + conn.port + ' (' + conn.auth + ')';
      document.getElementById('targetServer').textContent = targetSummary;

      const cardChip = document.getElementById('connCardStatusChip');
      const curText = document.getElementById('connCurrentText');
      const copyWsBtn = document.getElementById('copyWsBtn');
      const connLive = document.getElementById('connLiveStatus');
      const connDot = document.getElementById('connLogDot');

      if (conn.connected) {
        cardChip.className = 'chip ok';
        cardChip.innerHTML = '<i class="dot pulse"></i>已在线';
        if (!connInFlightTimer) {
          connLive.className = 'chip ok';
          connLive.textContent = '已连接在线';
          connDot.className = 'dot pulse';
          connDot.style.color = '#34d399';
        }
      } else if (conn.disconnectedManually) {
        cardChip.className = 'chip';
        cardChip.innerHTML = '<i class="dot"></i>已手动断开';
        if (!connInFlightTimer) {
          connLive.className = 'chip';
          connLive.textContent = '已断开';
          connDot.className = 'dot';
          connDot.style.color = '#94a3b8';
        }
      } else if (conn.backend === 'mod_bridge') {
        cardChip.className = 'chip warn';
        cardChip.innerHTML = '<i class="dot pulse"></i>监听等待 Mod 接入';
        if (!connInFlightTimer) {
          connLive.className = 'chip warn';
          connLive.textContent = '等待伴生 Mod 连入';
          connDot.className = 'dot pulse';
          connDot.style.color = '#fbbf24';
        }
      } else {
        cardChip.className = 'chip off';
        cardChip.innerHTML = '<i class="dot"></i>未连接';
        if (!connInFlightTimer) {
          connLive.className = 'chip off';
          connLive.textContent = conn.lastKickReason ? '连接被拒/断开' : '未连接';
          connDot.className = 'dot';
          connDot.style.color = '#fb7185';
        }
      }

      if (curText) {
        curText.textContent = conn.backend === 'mod_bridge'
          ? 'MOD_BRIDGE 监听 ' + (conn.modBridgeWsUrl || 'ws://0.0.0.0:38476/ws') + ' · 角色 ' + (conn.username || '-')
          : 'MINEFLAYER -> ' + conn.host + ':' + conn.port + ' · ' + conn.username + ' (' + conn.auth + ')';
      }
      if (copyWsBtn) {
        copyWsBtn.style.display = conn.backend === 'mod_bridge' ? 'inline-flex' : 'none';
      }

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
        const lanRegex = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
        const isLanLoc = lanRegex.test(location.hostname);
        const isLanHost = conn.host && lanRegex.test(conn.host) && !/^(localhost|127\.)/.test(conn.host);
        document.getElementById('bridgeWsUrl').value = isLanLoc
          ? 'ws://' + location.hostname + ':38476/ws'
          : isLanHost
            ? 'ws://' + conn.host + ':38476/ws'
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
      const btn = document.getElementById('connectBtn');
      const liveEl = document.getElementById('connLiveStatus');
      const dotEl = document.getElementById('connLogDot');
      btn.disabled = true;
      const t0 = Date.now();
      liveEl.className = 'chip info';
      dotEl.className = 'dot pulse';
      dotEl.style.color = '#38bdf8';
      const updateElapsed = () => {
        liveEl.textContent = '连接握手中 ' + Math.max(0, Math.round((Date.now() - t0) / 1000)) + 's...';
      };
      updateElapsed();
      if (connInFlightTimer) clearInterval(connInFlightTimer);
      connInFlightTimer = setInterval(updateElapsed, 500);

      pushLocalLog('connection', 'info', '提交连接指令 -> ' + (payload.backend === 'mod_bridge' ? 'mod_bridge' : payload.host + ':' + payload.port));
      try {
        const res = await api('/api/connection/connect', { method: 'POST', body: JSON.stringify(payload) });
        clearInterval(connInFlightTimer); connInFlightTimer = null;
        if (res.connection) renderConnection(res.connection, res.servers);
        showToast(
          payload.backend === 'mod_bridge'
            ? (res.connection && res.connection.connected ? 'ModBridge 已连接，Bot 已进入服务器' : 'ModBridge 已开始监听，等待服务端 Mod 连入')
            : '已发起连接 ' + payload.host + ':' + payload.port
        );
        await refresh();
        if (lastProbe) { runProbe().catch(() => {}); }
      } catch (e) {
        clearInterval(connInFlightTimer); connInFlightTimer = null;
        liveEl.className = 'chip off';
        liveEl.textContent = '连接失败';
        dotEl.className = 'dot';
        dotEl.style.color = '#fb7185';
        pushLocalLog('connection', 'error', '连接请求失败', e.message);
        showToast('连接失败：' + e.message);
      } finally {
        btn.disabled = false;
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
      const btn = document.getElementById('disconnectBtn');
      const origText = btn.textContent;
      btn.disabled = true;
      btn.textContent = '正在退出...';
      pushLocalLog('connection', 'warn', '提交退出当前服务器指令...');
      try {
        const res = await api('/api/connection/disconnect', { method: 'POST', body: '{}' });
        if (res.connection) renderConnection(res.connection, undefined);
        showToast('Bot 已退出当前服务器');
        await refresh();
        if (lastProbe) { runProbe().catch(() => {}); }
      } catch (e) {
        pushLocalLog('connection', 'error', '断开连接出错', e.message);
        showToast('断开失败：' + e.message);
      } finally {
        btn.textContent = origText;
        btn.disabled = false;
      }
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
          lastModpackAnalysis = a;
          const customInput = document.getElementById('bridgeCustomMods');
          if (customInput && a.allMods && a.allMods.length) {
            customInput.value = a.allMods.join(', ');
          }
          setBridgeAdaptMode(bridgeAdaptMode);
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
          pushLocalLog('bridge', 'ok', '解析整合包成功：' + (a.packName || a.fileName), (a.modLoader || 'unknown') + ' ' + (a.mcVersion || '') + ' · ' + a.modCount + ' mods');
          showToast('整合包解析完成，已自动填充生成参数');
        } catch (e) {
          setProgress('upload', 100, '解析失败', 'fail');
          box.innerHTML = '<div class="empty-hint" style="color:var(--danger)">解析失败：' + escapeHtml(e.message) + '</div>';
          pushLocalLog('bridge', 'error', '解析整合包失败', e.message);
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
        const customModsRaw = (document.getElementById('bridgeCustomMods')?.value || '').trim();
        const modpackMods = customModsRaw
          ? customModsRaw.split(/[\\n,]+/).map(s => s.trim()).filter(Boolean)
          : (lastModpackAnalysis && Array.isArray(lastModpackAnalysis.allMods) ? lastModpackAnalysis.allMods : []);
        const startRes = await api('/api/mod-bridge/jobs', {
          method: 'POST',
          body: JSON.stringify({
            format: bridgeFormat,
            adaptMode: bridgeAdaptMode,
            modpackName: lastModpackAnalysis ? (lastModpackAnalysis.packName || lastModpackAnalysis.fileName) : undefined,
            modpackMods: bridgeAdaptMode === 'auto_generate' ? modpackMods : undefined,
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
            pushLocalLog('bridge', 'ok', '已生成 ' + j.fileName + (j.cacheHit ? ' (命中缓存)' : ''));
            refreshBridgeEnv().catch(() => {});
            await downloadAuthorizedFile(j.downloadUrl, j.fileName);
          } else if (j.status === 'failed') {
            if (bridgePollTimer) { clearInterval(bridgePollTimer); bridgePollTimer = null; }
            btn.disabled = false;
            pushLocalLog('bridge', 'error', '生成 Bridge 失败', j.error || '请查看构建日志');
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
      pushLocalLog('ai', 'ok', '已保存人格预设：' + name + (activate ? '（已启用）' : ''));
      showToast(activate ? '已保存并启用「' + name + '」' : '已保存人格预设');
    }

    async function activatePersona(id) {
      const data = await api('/api/personas/activate', { method: 'POST', body: JSON.stringify({ id }) });
      renderPersonas(data.personas || [], data.activePersonaId);
      pushLocalLog('ai', 'info', '已切换当前人格：' + (data.persona ? data.persona.name : id));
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
      return div;
    }

    function quickAiPrompt(text) {
      document.getElementById('aiPromptInput').value = text;
      sendAiPrompt();
    }

    async function sendAiPrompt() {
      const input = document.getElementById('aiPromptInput');
      const btn = document.getElementById('aiSendBtn');
      const statusEl = document.getElementById('aiLiveStatus');
      const dotEl = document.getElementById('aiLogDot');
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      appendAiBubble('user', text);
      const thinkingEl = appendAiBubble('thinking', 'AI 正在思考与调度工具 (0s)...');
      btn.disabled = true;

      const t0 = Date.now();
      statusEl.className = 'chip warn';
      dotEl.className = 'dot pulse';
      dotEl.style.color = '#fbbf24';
      const tick = () => {
        const s = Math.max(0, Math.round((Date.now() - t0) / 1000));
        statusEl.textContent = 'AI 执行中 ' + s + 's...';
        thinkingEl.textContent = 'AI 正在思考与调度工具 (' + s + 's)...';
      };
      tick();
      if (aiInFlightTimer) clearInterval(aiInFlightTimer);
      aiInFlightTimer = setInterval(tick, 500);

      pushLocalLog('ai', 'info', '已下发指挥指令：' + text.slice(0, 80));
      try {
        const res = await api('/api/acp/prompt', { method: 'POST', body: JSON.stringify({ text }) });
        clearInterval(aiInFlightTimer); aiInFlightTimer = null;
        thinkingEl.remove();
        const ms = Date.now() - t0;
        const meta = res.engine ? '[' + res.engine + (res.toolCalls && res.toolCalls.length ? ' · ' + res.toolCalls.join(', ') : '') + ']\\n' : '';
        appendAiBubble('bot', meta + (res.reply || JSON.stringify(res)));
        statusEl.className = res.ok ? 'chip ok' : 'chip warn';
        statusEl.textContent = (res.ok ? '完成 ' : '提示 ') + (ms / 1000).toFixed(1) + 's';
        dotEl.className = 'dot';
        dotEl.style.color = res.ok ? '#34d399' : '#fbbf24';
        await refresh();
      } catch (e) {
        clearInterval(aiInFlightTimer); aiInFlightTimer = null;
        thinkingEl.remove();
        appendAiBubble('bot', '发送失败：' + e.message);
        statusEl.className = 'chip off';
        statusEl.textContent = '执行失败';
        dotEl.className = 'dot';
        dotEl.style.color = '#fb7185';
        pushLocalLog('ai', 'error', 'AI 指令请求异常', e.message);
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

    function setSseState(ok, label) {
      const el = document.getElementById('sseBadge');
      if (!el) return;
      el.className = 'chip ' + (ok ? 'ok' : 'warn');
      el.innerHTML = '<i class="dot ' + (ok ? 'pulse' : '') + '"></i>' + escapeHtml(label);
    }

    function boot() {
      stopLiveConnections();
      if (!token) { showAuth(); return; }
      const mcpUrlEl = document.getElementById('mcpEndpointUrl');
      if (mcpUrlEl) mcpUrlEl.textContent = getWebMcpUrl();
      const agyCmdEl = document.getElementById('agyCmdPreview');
      if (agyCmdEl) agyCmdEl.textContent = getAgyMcpCmd();
      loadInitialLogs().catch(() => {});
      refresh().catch(() => {});
      refreshPersonas().catch(() => {});
      setSseState(false, 'SSE 连接中');
      es = new EventSource('/events?token=' + encodeURIComponent(token));
      es.onopen = () => {
        setSseState(true, 'SSE 实时');
      };
      es.addEventListener('log_entry', (e) => {
        try {
          const entry = JSON.parse(e.data);
          ingestLogEntry(entry);
          if (entry.scope === 'mcp' || entry.scope === 'connection') {
            refresh().catch(() => {});
          }
        } catch {}
      });
      es.addEventListener('bot_event', () => {
        refresh().catch(() => {});
      });
      es.onerror = () => {
        setSseState(false, 'SSE 重连中');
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
