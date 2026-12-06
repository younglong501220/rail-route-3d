import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  CloudRain,
  Cpu,
  Download,
  Hammer,
  MousePointerClick,
  PanelRightClose,
  PanelRightOpen,
  Radio,
  Snowflake,
  Star,
  Sun,
  TrafficCone,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { RailRouteViewport } from './components/RailRouteViewport';
import type { RailRouteEngine } from './game/RailRouteEngine';
import type { HudSnapshot, SpeedMultiplier, ToolMode, WeatherMode } from './game/types';

const INITIAL_HUD: HudSnapshot = {
  money: 10000,
  punctuality: 100,
  dispatched: 0,
  nextContractSec: 22,
  weather: 'CLEAR',
  missions: [],
  trains: [],
};

const SPEED_OPTIONS: SpeedMultiplier[] = [0.25, 0.5, 1, 2];

export default function App() {
  const engineRef = useRef<RailRouteEngine | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [activeTool, setActiveTool] = useState<ToolMode>('DISPATCH');
  const [speedMult, setSpeedMult] = useState<SpeedMultiplier>(1);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [upgrades, setUpgrades] = useState({ autoSignal: false, autoSwitch: false });
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [dispatchOpen, setDispatchOpen] = useState(true);
  const [contextLost, setContextLost] = useState(false);
  const [alertState, setAlertState] = useState<{
    message: string;
    variant: 'info' | 'success' | 'danger';
    visible: boolean;
  }>({ message: '', variant: 'info', visible: false });

  const alertTimerRef = useRef<number | null>(null);

  const handleAlert = useCallback((message: string, variant: 'info' | 'success' | 'danger') => {
    setAlertState({ message, variant, visible: true });
    if (alertTimerRef.current !== null) {
      window.clearTimeout(alertTimerRef.current);
    }
    alertTimerRef.current = window.setTimeout(() => {
      setAlertState((prev) => ({ ...prev, visible: false }));
    }, 3600);
  }, []);

  const selectTool = useCallback((tool: ToolMode) => {
    setActiveTool(tool);
    engineRef.current?.setTool(tool);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === '1') selectTool('DISPATCH');
      else if (e.key === '2') selectTool('BUILD');
      else if (e.key === '3') selectTool('SIGNAL');
      else if (e.key === '4') selectTool('DEMOLISH');
      else if (e.key === 'h' || e.key === 'H') setDockCollapsed((v) => !v);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectTool]);

  const handleSelectSpeed = (mult: SpeedMultiplier) => {
    setSpeedMult(mult);
    engineRef.current?.setSpeedMult(mult);
  };

  const handleSelectWeather = (mode: WeatherMode) => {
    const next: WeatherMode = hud.weather === mode && mode !== 'CLEAR' ? 'CLEAR' : mode;
    engineRef.current?.setWeather(next);
  };

  const handleToggleSound = () => {
    if (!engineRef.current) return;
    setSoundEnabled(engineRef.current.toggleSound());
  };

  const handleSaveLayout = () => {
    if (!engineRef.current) return;
    const json = engineRef.current.exportLayoutJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `rail-route-layout-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    handleAlert('已將當前 16×16 鐵路網佈局匯出為 JSON 檔案下載。', 'success');
  };

  const handleLoadClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      engineRef.current?.importLayoutJson(content);
    };
    reader.onerror = () => {
      handleAlert('讀取佈局檔案時發生錯誤。', 'danger');
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#1a1218] text-[#eef4fb]">
      {/* Hidden File Input for Loading JSON Layout */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* Dedicated Isolated 3D WebGL Viewport */}
      <RailRouteViewport
        engineRef={engineRef}
        onHudSync={setHud}
        onAlert={handleAlert}
        onUpgradeChange={setUpgrades}
        onContextLostChange={setContextLost}
      />

      {/* WebGL Context Lost Fallback */}
      {contextLost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0d1523]/95 p-6">
          <div className="max-w-md rounded-lg border border-amber-400/40 bg-[#142034] p-6 text-center shadow-2xl">
            <h2 className="text-lg font-bold text-amber-300">3D 繪圖環境暫時中斷</h2>
            <p className="mt-2 text-sm text-slate-300">
              WebGL 繪圖資源已重新初始化中，若未自動恢復請重新整理頁面。
            </p>
          </div>
        </div>
      )}

      {/* Top HUD Bar */}
      <header className="fixed top-3 left-3.5 right-3.5 z-10 flex items-center justify-between gap-3 pointer-events-none flex-wrap">
        <div className="flex items-center gap-3 pointer-events-auto flex-wrap">
          <div className="rounded-lg border border-emerald-400/35 bg-[#0d1523]/92 px-3.5 py-2 shadow-lg">
            <h1 className="text-sm font-bold tracking-wide text-emerald-400 whitespace-nowrap">
              Rail Route 3D · 歐洲中央調度中心
            </h1>
            <p className="text-[11px] text-amber-400/90 whitespace-nowrap">
              特快合約與全自動鐵路網模擬
            </p>
          </div>

          <div className="flex items-center gap-4 rounded-lg border border-slate-500/30 bg-[#0d1523]/92 px-3.5 py-2 shadow-lg">
            <div>
              <div className="text-[10px] text-slate-400">鐵路局資金</div>
              <div className="text-base font-extrabold text-emerald-400 tabular-nums whitespace-nowrap">
                ${hud.money.toLocaleString()}
              </div>
            </div>
            <div className="h-6 w-px bg-white/10" aria-hidden="true" />
            <div>
              <div className="text-[10px] text-slate-400">準點率</div>
              <div className="text-base font-extrabold text-amber-400 tabular-nums whitespace-nowrap">
                {hud.punctuality}%
              </div>
            </div>
            <div className="h-6 w-px bg-white/10" aria-hidden="true" />
            <div>
              <div className="text-[10px] text-slate-400">已調度班次</div>
              <div className="text-base font-extrabold text-sky-400 tabular-nums whitespace-nowrap">
                {hud.dispatched}
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 pointer-events-auto flex-wrap">
          {/* Speed Multiplier Segmented Selector (Supports Slow Motion 0.25x / 0.5x & Fast 2x) */}
          <div
            className="flex items-center rounded-lg border border-amber-400/40 bg-[#0d1523]/92 p-0.5 shadow-lg"
            role="group"
            aria-label="調度模擬速度"
          >
            {SPEED_OPTIONS.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => handleSelectSpeed(opt)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-bold tabular-nums transition-colors whitespace-nowrap cursor-pointer ${
                  speedMult === opt
                    ? opt < 1
                      ? 'bg-sky-500/25 text-sky-300'
                      : opt > 1
                        ? 'bg-emerald-500/25 text-emerald-300'
                        : 'bg-amber-500/25 text-amber-300'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {opt}x
              </button>
            ))}
          </div>

          {/* Dynamic Weather Toggles */}
          <div
            className="flex items-center rounded-lg border border-slate-500/40 bg-[#0d1523]/92 p-0.5 shadow-lg"
            role="group"
            aria-label="動態天氣系統"
          >
            <button
              type="button"
              onClick={() => handleSelectWeather('CLEAR')}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                hud.weather === 'CLEAR'
                  ? 'bg-amber-500/25 text-amber-300'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
              title="晴朗黃昏（標準速度與正常煞車）"
            >
              <Sun className="w-3.5 h-3.5" />
              <span>晴朗</span>
            </button>
            <button
              type="button"
              onClick={() => handleSelectWeather('RAIN')}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                hud.weather === 'RAIN'
                  ? 'bg-sky-500/25 text-sky-300'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
              title="雨天（列車速度降低 22%）"
            >
              <CloudRain className="w-3.5 h-3.5" />
              <span>雨天</span>
            </button>
            <button
              type="button"
              onClick={() => handleSelectWeather('SNOW')}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                hud.weather === 'SNOW'
                  ? 'bg-cyan-400/25 text-cyan-200'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
              title="雪天（軌道濕滑煞車距離變長，維修故障更頻繁）"
            >
              <Snowflake className="w-3.5 h-3.5" />
              <span>雪天</span>
            </button>
          </div>

          {/* Save & Load JSON Layout */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleSaveLayout}
              className="flex items-center gap-1.5 rounded-lg border border-slate-500/40 bg-[#0d1523]/92 px-3 py-2 text-xs font-bold text-slate-200 shadow-lg hover:border-emerald-400/60 hover:text-emerald-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="將當前鐵路網匯出下載為 JSON 檔案"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Save</span>
            </button>
            <button
              type="button"
              onClick={handleLoadClick}
              className="flex items-center gap-1.5 rounded-lg border border-slate-500/40 bg-[#0d1523]/92 px-3 py-2 text-xs font-bold text-slate-200 shadow-lg hover:border-amber-400/60 hover:text-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="上傳 JSON 檔案載入儲存的鐵路網佈局"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Load</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleToggleSound}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold shadow-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              soundEnabled
                ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-500/40 bg-[#0d1523]/92 text-slate-400 hover:text-slate-200'
            }`}
          >
            {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span>{soundEnabled ? '音效' : '靜音'}</span>
          </button>

          <button
            type="button"
            onClick={() => setDispatchOpen((v) => !v)}
            className="hidden md:flex items-center gap-1.5 rounded-lg border border-slate-500/40 bg-[#0d1523]/92 px-3 py-2 text-xs font-bold text-slate-200 shadow-lg hover:border-amber-400/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="切換合約與時刻表"
          >
            {dispatchOpen ? (
              <PanelRightClose className="w-3.5 h-3.5" />
            ) : (
              <PanelRightOpen className="w-3.5 h-3.5" />
            )}
            <span>調度表 ({hud.trains.length})</span>
          </button>
        </div>
      </header>

      {/* Alert Toast Banner */}
      <div
        role="status"
        aria-live="polite"
        className={`fixed top-[76px] left-1/2 -translate-x-1/2 z-20 rounded-lg border px-4 py-2 text-xs font-bold shadow-xl transition-all duration-200 whitespace-nowrap pointer-events-none ${
          alertState.visible ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-3'
        } ${
          alertState.variant === 'danger'
            ? 'border-rose-400/70 bg-[#281018]/95 text-rose-200'
            : alertState.variant === 'success'
              ? 'border-emerald-400/70 bg-[#0d241b]/95 text-emerald-200'
              : 'border-amber-400/70 bg-[#0d1523]/95 text-amber-100'
        }`}
      >
        {alertState.message}
      </div>

      {/* Collapsible Top-Right Dispatch & Contracts Drawer */}
      {dispatchOpen && (
        <aside className="hidden md:flex fixed top-[76px] right-3.5 w-[286px] max-h-[calc(100vh-195px)] z-10 flex-col gap-2.5 pointer-events-none">
          <section className="rounded-lg border border-amber-400/35 bg-[#0d1523]/90 p-3 shadow-xl pointer-events-auto">
            <div className="flex items-center justify-between border-b border-white/10 pb-1.5 mb-2">
              <h2 className="text-xs font-bold text-amber-400">緊急任務 / 特快合約</h2>
              <span className="text-[11px] text-slate-400 tabular-nums">
                下班合約 {hud.nextContractSec}s
              </span>
            </div>

            <div className="flex flex-col gap-2 max-h-[200px] overflow-y-auto">
              {hud.missions.length === 0 ? (
                <p className="text-[11px] text-slate-400 leading-relaxed py-1">
                  系統將自動發布 VIP 合約與軌道搶修任務，亦可點擊下方按鈕立即接取。
                </p>
              ) : (
                hud.missions.map((m) => {
                  const pct = Math.max(0, Math.min(100, (m.timer / m.maxTime) * 100));
                  const rew =
                    m.kind === 'VIP' && m.failedNoStop ? Math.round(m.reward * 0.5) : m.reward;
                  const borderCls =
                    m.kind === 'VIP'
                      ? 'border-amber-300/60'
                      : m.kind === 'MEDICAL'
                        ? 'border-rose-400/60'
                        : 'border-orange-400/60';
                  const barCls =
                    m.kind === 'MEDICAL'
                      ? 'bg-gradient-to-r from-rose-500 to-sky-400'
                      : 'bg-gradient-to-r from-emerald-400 to-amber-400';
                  return (
                    <div
                      key={m.id}
                      className={`rounded-md border ${borderCls} bg-[#142034]/95 px-2.5 py-2 text-xs`}
                    >
                      <div className="flex items-center justify-between font-bold mb-1">
                        <span className="text-slate-100">{m.title}</span>
                        <span className="text-amber-300 tabular-nums">
                          {m.timer.toFixed(1)}s · +${rew}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300 leading-snug mb-1.5">{m.desc}</p>
                      <div className="h-1 w-full rounded bg-white/10 overflow-hidden">
                        <div
                          className={`h-full ${barCls} transition-[width] duration-150`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          <section className="rounded-lg border border-emerald-400/35 bg-[#0d1523]/90 p-3 shadow-xl pointer-events-auto">
            <div className="flex items-center justify-between border-b border-white/10 pb-1.5 mb-2">
              <h2 className="text-xs font-bold text-emerald-400">調度發車時刻表</h2>
              <span className="text-[11px] text-sky-400 tabular-nums">
                {hud.trains.length} 班運行中
              </span>
            </div>
            <div className="flex flex-col gap-1.5 max-h-[165px] overflow-y-auto">
              {hud.trains.length === 0 ? (
                <p className="text-[11px] text-slate-400 py-1">目前路線淨空待發車</p>
              ) : (
                hud.trains.map((tr) => {
                  const stLabel =
                    tr.state === 'STOPPED_SIGNAL'
                      ? '紅燈停等'
                      : tr.state === 'STOPPED_STATION'
                        ? '月台停靠'
                        : tr.state === 'REPAIRING'
                          ? '搶修施工'
                          : '運行中';
                  const stBadgeCls =
                    tr.state === 'STOPPED_SIGNAL'
                      ? 'bg-rose-500/20 text-rose-300'
                      : tr.state === 'STOPPED_STATION' || tr.state === 'REPAIRING'
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-emerald-500/15 text-emerald-300';
                  return (
                    <div
                      key={tr.id}
                      className="flex items-center justify-between rounded bg-white/5 px-2 py-1.5 text-[11px]"
                    >
                      <span className="truncate pr-2 text-slate-200">
                        <strong className="tabular-nums text-white">#{tr.id}</strong> {tr.name} →{' '}
                        {tr.destLabel}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold shrink-0 ${stBadgeCls}`}
                      >
                        {stLabel}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </aside>
      )}

      {/* Subtle Bottom-Left Controls & Weather Hint */}
      {!dockCollapsed && (
        <div className="hidden lg:block fixed bottom-[92px] left-3.5 z-10 rounded-lg border border-amber-400/25 bg-[#0d1523]/85 px-3 py-2 text-[11px] text-slate-300 leading-relaxed pointer-events-none">
          <div>
            <strong className="text-amber-400">調度視角</strong>：左鍵拖曳旋轉 · 滾輪縮放 ·
            點擊號誌與道岔切換
          </div>
          <div>
            <strong className="text-amber-400">天候與速控</strong>：
            {hud.weather === 'RAIN'
              ? '雨天車速 -22%，可調整上方 0.25x~2x 速度'
              : hud.weather === 'SNOW'
                ? '雪天軌道濕滑煞車距離變長且易故障，建議切換慢速 0.5x 預判紅燈'
                : '可調慢至 0.25x / 0.5x 精細調度，或使用 Save/Load 備份軌道佈局'}
          </div>
        </div>
      )}

      {/* Unified Collapsible Bottom Control Dock */}
      <div
        className={`fixed bottom-3.5 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center transition-transform duration-200 max-w-[96vw] ${
          dockCollapsed ? 'translate-y-[calc(100%-34px)]' : 'translate-y-0'
        }`}
      >
        <button
          type="button"
          onClick={() => setDockCollapsed((v) => !v)}
          className="flex items-center gap-1 rounded-t-lg border border-b-0 border-emerald-400/35 bg-[#0d1523]/95 px-3 py-1 text-[11px] font-bold text-slate-300 hover:text-emerald-300 cursor-pointer whitespace-nowrap"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              <span>展開調度控制台 (H)</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              <span>收合控制台 (H)</span>
            </>
          )}
        </button>

        <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-emerald-400/35 bg-[#0d1523]/94 px-3 py-2 shadow-2xl">
          {/* Primary Mode Tools */}
          <button
            type="button"
            onClick={() => selectTool('DISPATCH')}
            className={`flex flex-col items-center rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTool === 'DISPATCH'
                ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                : 'border-slate-500/35 bg-[#18253a]/90 text-slate-100 hover:border-emerald-400/60'
            }`}
          >
            <span className="flex items-center gap-1">
              <MousePointerClick className="w-3.5 h-3.5" /> 調度 / 視角
            </span>
            <small className="text-[10px] font-medium text-amber-400">點擊號誌與道岔</small>
          </button>

          <button
            type="button"
            onClick={() => selectTool('BUILD')}
            className={`flex flex-col items-center rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTool === 'BUILD'
                ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                : 'border-slate-500/35 bg-[#18253a]/90 text-slate-100 hover:border-emerald-400/60'
            }`}
          >
            <span className="flex items-center gap-1">
              <Hammer className="w-3.5 h-3.5" /> 鋪設軌道
            </span>
            <small className="text-[10px] font-medium text-amber-400">$60 / 格 (拖曳)</small>
          </button>

          <button
            type="button"
            onClick={() => selectTool('SIGNAL')}
            className={`flex flex-col items-center rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTool === 'SIGNAL'
                ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                : 'border-slate-500/35 bg-[#18253a]/90 text-slate-100 hover:border-emerald-400/60'
            }`}
          >
            <span className="flex items-center gap-1">
              <TrafficCone className="w-3.5 h-3.5" /> 增設號誌
            </span>
            <small className="text-[10px] font-medium text-amber-400">$120 / 座</small>
          </button>

          <button
            type="button"
            onClick={() => selectTool('DEMOLISH')}
            className={`flex flex-col items-center rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTool === 'DEMOLISH'
                ? 'border-rose-400 bg-rose-500/20 text-rose-200'
                : 'border-slate-500/35 bg-[#18253a]/90 text-slate-100 hover:border-rose-400/60'
            }`}
          >
            <span className="flex items-center gap-1">
              <Trash2 className="w-3.5 h-3.5" /> 拆除軌道
            </span>
            <small className="text-[10px] font-medium text-amber-400">退還 50%</small>
          </button>

          <div className="hidden sm:block h-8 w-px bg-white/12 mx-0.5" aria-hidden="true" />

          {/* Automation Upgrades */}
          <button
            type="button"
            onClick={() => engineRef.current?.unlockAutoSignal()}
            className={`flex flex-col items-center rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
              upgrades.autoSignal
                ? 'border-emerald-400 bg-emerald-500/18 text-emerald-300 cursor-default'
                : 'border-slate-500/35 bg-[#18253a]/90 text-slate-100 hover:border-emerald-400/60 cursor-pointer'
            }`}
          >
            <span className="flex items-center gap-1">
              <Radio className="w-3.5 h-3.5" /> 自動號誌感應
            </span>
            <small
              className={`text-[10px] font-medium ${
                upgrades.autoSignal ? 'text-emerald-300' : 'text-amber-400'
              }`}
            >
              {upgrades.autoSignal ? '已自動防撞啟用' : '$800 解鎖'}
            </small>
          </button>

          <button
            type="button"
            onClick={() => engineRef.current?.unlockAutoSwitch()}
            className={`flex flex-col items-center rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
              upgrades.autoSwitch
                ? 'border-emerald-400 bg-emerald-500/18 text-emerald-300 cursor-default'
                : 'border-slate-500/35 bg-[#18253a]/90 text-slate-100 hover:border-emerald-400/60 cursor-pointer'
            }`}
          >
            <span className="flex items-center gap-1">
              <Cpu className="w-3.5 h-3.5" /> 智慧自動道岔
            </span>
            <small
              className={`text-[10px] font-medium ${
                upgrades.autoSwitch ? 'text-emerald-300' : 'text-amber-400'
              }`}
            >
              {upgrades.autoSwitch ? '已全自動轉轍啟用' : '$1,200 解鎖'}
            </small>
          </button>

          <div className="hidden sm:block h-8 w-px bg-white/12 mx-0.5" aria-hidden="true" />

          {/* VIP Contract & Emergency Actions */}
          <button
            type="button"
            onClick={() => engineRef.current?.triggerVipContract(true)}
            className="flex flex-col items-center rounded-lg border border-amber-300/70 bg-amber-400/12 px-3 py-1.5 text-xs font-bold text-amber-300 hover:bg-amber-400/24 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="flex items-center gap-1">
              <Star className="w-3.5 h-3.5" /> 接取特快合約
            </span>
            <small className="text-[10px] font-medium text-amber-200">零延誤 +$900</small>
          </button>

          <button
            type="button"
            onClick={() => engineRef.current?.triggerEmergencyEvent(true)}
            className="flex flex-col items-center rounded-lg border border-rose-400/70 bg-rose-500/15 px-3 py-1.5 text-xs font-bold text-rose-200 hover:bg-rose-500/28 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" /> 緊急救援演練
            </span>
            <small className="text-[10px] font-medium text-rose-300">搶修 / 醫療專列</small>
          </button>
        </div>
      </div>
    </div>
  );
}
