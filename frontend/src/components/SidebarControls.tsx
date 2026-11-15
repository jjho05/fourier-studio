import React, { useRef, useState } from 'react';
import { extractUrlFromDataTransfer } from '../engine/imageLoader';
import { isNoFillRenderMode } from '../engine/fourierMath';
import type {
  BgMode,
  CanvasBgMode,
  RenderMode,
  RevealMode,
  SoundPreset,
  StudioConfig,
  StudioStatusSnapshot,
  ThemePreference,
  TraceMode,
} from '../types/fourier';

interface SidebarControlsProps {
  config: StudioConfig;
  snapshot: StudioStatusSnapshot;
  themePref: ThemePreference;
  onThemeChange: (pref: ThemePreference) => void;
  onUpdateConfig: (partial: Partial<StudioConfig>) => void;
  onLoadFile: (file: File) => void;
  onLoadUrl: (url: string) => void;
  onLoadParametric: () => void;
  onClearSource: () => void;
  onPasteClipboardClick: () => void;
  onClearPickedBg: () => void;
  onJumpPreview: () => void;
  onGenerate: () => void;
  onToggleSound: () => void;
  onTestSound: () => void;
}

const STROKE_SWATCHES: ReadonlyArray<{ key: string; label: string; color?: string }> = [
  { key: 'auto', label: 'Automático (contraste inteligente)' },
  { key: 'white', label: 'Blanco luminoso (#f8fafc)', color: '#f8fafc' },
  { key: 'cyan', label: 'Cian neón (#22d3ee)', color: '#22d3ee' },
  { key: 'coral', label: 'Rosa TikTok (#fb7185)', color: '#fb7185' },
  { key: '#facc15', label: 'Amarillo dorado (#facc15)', color: '#facc15' },
  { key: '#a855f7', label: 'Violeta láser (#a855f7)', color: '#a855f7' },
  { key: '#10b981', label: 'Verde esmeralda (#10b981)', color: '#10b981' },
  { key: 'image', label: 'Color de la imagen', color: '#475569' },
];

export const SidebarControls: React.FC<SidebarControlsProps> = ({
  config,
  snapshot,
  themePref,
  onThemeChange,
  onUpdateConfig,
  onLoadFile,
  onLoadUrl,
  onLoadParametric,
  onClearSource,
  onPasteClipboardClick,
  onClearPickedBg,
  onJumpPreview,
  onGenerate,
  onToggleSound,
  onTestSound,
}) => {
  const [urlInput, setUrlInput] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const noFill = isNoFillRenderMode(config.renderMode);
  const isCustomHex =
    config.strokeColorPref === 'custom' ||
    (config.strokeColorPref.startsWith('#') &&
      !STROKE_SWATCHES.some((s) => s.key === config.strokeColorPref));

  const activeHexLabel =
    config.strokeColorPref === 'auto'
      ? 'Auto'
      : config.strokeColorPref === 'white'
        ? '#f8fafc'
        : config.strokeColorPref === 'cyan'
          ? '#22d3ee'
          : config.strokeColorPref === 'coral'
            ? '#fb7185'
            : config.strokeColorPref === 'image'
              ? 'Imagen'
              : config.strokeColorPref === 'custom'
                ? config.strokeCustomHex
                : config.strokeColorPref;

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (isBusy) return;
    const files = e.dataTransfer?.files;
    if (files && files.length > 0 && files[0].type.startsWith('image/')) {
      onLoadFile(files[0]);
      return;
    }
    const droppedUrl = extractUrlFromDataTransfer(e.dataTransfer);
    if (droppedUrl) {
      setUrlInput(droppedUrl);
      onLoadUrl(droppedUrl);
    }
  };

  const isBusy = snapshot.isGenerating || snapshot.isRecording;
  const health = snapshot.backendHealth;
  const hybridStatusLabel = 'Híbrido · FastAPI + Núcleo C';
  const hybridMetaLabel = 'C99 Nativo';

  return (
    <aside className="sidebar" aria-label="Panel de controles de Fourier Studio">
      <div className="sidebar-header">
        <div className="brand-row">
          <div className="brand-title-wrap">
            <span className="brand-dot" aria-hidden="true" />
            <h1 className="brand-title">Fourier Studio</h1>
          </div>
          <div className="theme-switcher" role="group" aria-label="Tema de interfaz">
            {(['auto', 'light', 'dark'] as ThemePreference[]).map((pref) => (
              <button
                key={pref}
                type="button"
                className={`theme-btn ${themePref === pref ? 'active' : ''}`}
                onClick={() => onThemeChange(pref)}
              >
                {pref === 'auto' ? 'Auto' : pref === 'light' ? 'Claro' : 'Oscuro'}
              </button>
            ))}
          </div>
        </div>

        {health.available && (
          <div
            id="engineModePill"
            className="hybrid-badge is-hybrid"
            title="Motor nativo conectado"
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: '7px', minWidth: 0 }}>
              <span className="hybrid-badge-dot" aria-hidden="true" />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {hybridStatusLabel}
              </span>
            </span>
            <span className="hybrid-badge-meta">{hybridMetaLabel}</span>
          </div>
        )}
      </div>

      <div className="sidebar-scroll">
        {/* 1. Imagen y Recorte de Fondo */}
        <section className="ctrl-card">
          <h2 className="ctrl-card-title">
            <span>1. Imagen & Recorte de Fondo</span>
            <span className="status-badge-group">
              <span id="statusBadge" className="brand-version">
                {snapshot.hasImage ? snapshot.imageName.slice(0, 18) : 'Sin imagen'}
              </span>
              {snapshot.hasImage && (
                <button
                  id="btnClearImage"
                  type="button"
                  className="btn-clear-chip"
                  disabled={isBusy}
                  title="Quitar imagen actual del lienzo"
                  onClick={onClearSource}
                >
                  Quitar
                </button>
              )}
            </span>
          </h2>

          <div
            id="dropzone"
            className={`dropzone ${isDragOver && !isBusy ? 'is-dragover' : ''} ${isBusy ? 'is-disabled' : ''}`}
            onClick={() => {
              if (!isBusy) fileInputRef.current?.click();
            }}
            onDragOver={(e) => {
              e.preventDefault();
              if (!isBusy) setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={handleDrop}
            role="button"
            tabIndex={isBusy ? -1 : 0}
            aria-disabled={isBusy}
            onKeyDown={(e) => {
              if (!isBusy && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
          >
            <input
              ref={fileInputRef}
              id="imageUpload"
              type="file"
              accept="image/*"
              disabled={isBusy}
              className="hidden-input"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onLoadFile(f);
                e.target.value = '';
              }}
            />
            <span className="dropzone-main">Sube o arrastra imagen / enlace web</span>
            <span className="dropzone-sub">PNG transparente, JPG, SVG o Cmd/Ctrl + V</span>
          </div>

          <div className="url-input-row">
            <input
              id="txtImageUrl"
              type="url"
              className="text-input"
              placeholder="Pega enlace de imagen o página..."
              disabled={isBusy}
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              onKeyDown={(e) => {
                if (!isBusy && e.key === 'Enter') {
                  e.preventDefault();
                  onLoadUrl(urlInput);
                }
              }}
            />
            <button
              id="btnLoadUrl"
              type="button"
              className="btn"
              disabled={isBusy}
              onClick={() => onLoadUrl(urlInput)}
            >
              Cargar
            </button>
          </div>

          {snapshot.urlFeedback && (
            <div
              id="urlFeedback"
              className={`feedback-line ${snapshot.urlFeedbackError ? 'is-error' : ''}`}
            >
              {snapshot.urlFeedback}
            </div>
          )}

          <div className="btn-row-2">
            <button
              id="btnPasteClipboard"
              type="button"
              className="btn"
              disabled={isBusy}
              onClick={onPasteClipboardClick}
            >
              Pegar Portapapeles
            </button>
            <button
              id="btnTestCurve"
              type="button"
              className="btn"
              disabled={isBusy}
              onClick={onLoadParametric}
            >
              Curva π Prueba
            </button>
          </div>

          <div className="preview-meta-bar">
            <span id="previewSummaryMeta" className="preview-meta-text">
              {snapshot.previewSummaryMeta}
            </span>
            {snapshot.hasImage && (
              <button
                id="btnJumpPreview"
                type="button"
                className="btn btn-compact"
                disabled={isBusy}
                onClick={onJumpPreview}
              >
                {snapshot.activeViewTab === 'mask' ? 'En vista previa' : 'Ver vista previa'}
              </button>
            )}
          </div>

          <div className="field-row">
            <div className="field-label-row">
              <label htmlFor="selBgMode">Recorte de Fondo</label>
              <span id="valBgMode" className="field-val">
                {config.bgMode === 'auto'
                  ? 'Auto'
                  : config.bgMode === 'remove'
                    ? 'Quitar'
                    : config.bgMode === 'remove_holes'
                      ? 'Quitar + Huecos'
                      : 'Conservar'}
              </span>
            </div>
            <select
              id="selBgMode"
              className="select-input"
              disabled={isBusy}
              value={config.bgMode}
              onChange={(e) => onUpdateConfig({ bgMode: e.target.value as BgMode })}
            >
              <option value="auto">Automático (Transparente / Borde)</option>
              <option value="remove">Quitar fondo exterior</option>
              <option value="remove_holes">Quitar fondo + huecos internos</option>
              <option value="keep">Conservar fondo completo</option>
            </select>
          </div>

          <div className="field-row">
            <div className="field-label-row">
              <label htmlFor="rngBgTol">Tolerancia de Recorte</label>
              <span id="valBgTol" className="field-val">
                {config.bgTol}
              </span>
            </div>
            <input
              id="rngBgTol"
              type="range"
              min={8}
              max={110}
              disabled={isBusy}
              value={config.bgTol}
              onChange={(e) => onUpdateConfig({ bgTol: Number(e.target.value) })}
            />
          </div>

          <button
            id="btnClearPickedBg"
            type="button"
            className="btn btn-compact"
            disabled={snapshot.pickedSeedsCount === 0 || isBusy}
            onClick={onClearPickedBg}
          >
            {snapshot.pickedSeedsCount > 0
              ? `Limpiar ${snapshot.pickedSeedsCount} muestra(s) de fondo`
              : 'Limpiar muestras de fondo'}
          </button>
        </section>

        {/* 2. Modo Visual, Colores y Ruta TSP */}
        <section className="ctrl-card">
          <h2 className="ctrl-card-title">
            <span>2. Estilo Visual & Ruta</span>
            <span className="field-val">
              {config.traceMode === 'single' ? '1 Trazo TSP' : `Multi ≤ ${config.maxArms}`}
            </span>
          </h2>

          <div id="renderQuickTabs" className="render-mode-tabs" role="tablist" aria-label="Modo de dibujo">
            {[
              { id: 'tiktok_exact', label: 'Con Relleno' },
              { id: 'photo_exact', label: 'Foto Exacta HD' },
              { id: 'vectors_only', label: 'Solo Trazos' },
              { id: 'silhouette_only', label: 'Solo Silueta' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={config.renderMode === item.id}
                disabled={isBusy}
                className={`render-tab ${config.renderMode === item.id ? 'active' : ''}`}
                onClick={() => onUpdateConfig({ renderMode: item.id as RenderMode })}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="field-row">
            <label htmlFor="selRenderMode" className="field-label-row">
              <span>Modo de Dibujo</span>
            </label>
            <select
              id="selRenderMode"
              className="select-input"
              disabled={isBusy}
              value={config.renderMode}
              onChange={(e) => onUpdateConfig({ renderMode: e.target.value as RenderMode })}
            >
              <option value="tiktok_exact">Con Relleno (Vectorial Limpio)</option>
              <option value="photo_exact">Con Relleno (Foto Exacta HD)</option>
              <option value="vectors_only">Solo Trazos / Líneas sin Relleno</option>
              <option value="silhouette_only">Solo Silueta Exterior</option>
            </select>
          </div>

          <div className="field-row">
            <div className="field-label-row">
              <span>Color del Trazo (antes o después)</span>
              <span id="lblStrokeHex" className="color-hex-tag">
                {activeHexLabel}
              </span>
            </div>
            <div id="selStrokeColor" className="color-picker-row">
              <div className="swatch-group">
                {STROKE_SWATCHES.map((sw) => (
                  <button
                    key={sw.key}
                    type="button"
                    title={sw.label}
                    aria-label={sw.label}
                    disabled={isBusy}
                    className={`color-swatch ${sw.key === 'auto' ? 'swatch-auto' : ''} ${config.strokeColorPref === sw.key ? 'active' : ''
                      }`}
                    style={sw.color ? { background: sw.color } : undefined}
                    onClick={() => onUpdateConfig({ strokeColorPref: sw.key })}
                  />
                ))}
              </div>
              <label
                htmlFor="clrStrokeCustom"
                className={`color-picker-chip ${isCustomHex ? 'active' : ''}`}
                style={isBusy ? { opacity: 0.45, pointerEvents: 'none' } : undefined}
                title="Elegir color personalizado libre"
              >
                <input
                  id="clrStrokeCustom"
                  type="color"
                  className="native-color-input"
                  disabled={isBusy}
                  value={config.strokeCustomHex}
                  onChange={(e) =>
                    onUpdateConfig({
                      strokeColorPref: 'custom',
                      strokeCustomHex: e.target.value,
                    })
                  }
                />
                <span>Personalizado</span>
              </label>
            </div>
          </div>

          <div className="btn-row-2">
            <div className="field-row">
              <label htmlFor="selCanvasBg" className="field-label-row">
                <span>Fondo Lienzo</span>
              </label>
              <select
                id="selCanvasBg"
                className="select-input"
                disabled={isBusy}
                value={config.canvasBg}
                onChange={(e) => onUpdateConfig({ canvasBg: e.target.value as CanvasBgMode })}
              >
                <option value="#000000">Negro TikTok (#000)</option>
                <option value="#0b0e14">Obsidiana (#0b0e14)</option>
                <option value="#f4f6fa">Papel Claro (#f4f6fa)</option>
                <option value="#ffffff">Blanco Puro (#fff)</option>
              </select>
            </div>

            <div className="field-row">
              <label htmlFor="selTraceMode" className="field-label-row">
                <span>Trazado Fourier</span>
              </label>
              <select
                id="selTraceMode"
                className="select-input"
                disabled={isBusy}
                value={config.traceMode}
                onChange={(e) => onUpdateConfig({ traceMode: e.target.value as TraceMode })}
              >
                <option value="single">1 Trazo TSP</option>
                <option value="multi">Multi-Brazo (Auto)</option>
              </select>
            </div>
          </div>

          <div className="btn-row-2">
            <div className="field-row">
              <label htmlFor="selRevealMode" className="field-label-row">
                <span>Revelado</span>
              </label>
              <select
                id="selRevealMode"
                className="select-input"
                disabled={isBusy}
                value={config.revealMode}
                onChange={(e) => onUpdateConfig({ revealMode: e.target.value as RevealMode })}
              >
                <option value="progressive">Escalera 20–100%</option>
                <option value="simultaneous">Directa (Completa)</option>
              </select>
            </div>

            {config.traceMode === 'single' && (
              <div id="rowBridgeStyle" className="field-row">
                <label htmlFor="selBridgeStyle" className="field-label-row">
                  <span>Saltos TSP</span>
                </label>
                <select
                  id="selBridgeStyle"
                  className="select-input"
                  disabled={isBusy}
                  value={config.bridgeStyle}
                  onChange={(e) => onUpdateConfig({ bridgeStyle: e.target.value as StudioConfig['bridgeStyle'] })}
                >
                  <option value="hidden">Ocultos (Recomendado)</option>
                  <option value="faint">Sutiles (22%)</option>
                  <option value="solid">Sólidos (1 Trazo)</option>
                </select>
              </div>
            )}
          </div>
        </section>

        {/* 3. Geometría, Armónicos & Parseval */}
        <section className="ctrl-card spectrum-card">
          <h2 className="ctrl-card-title">
            <span>3. Espectro & Complejidad</span>
            <span id="lblEnergyPct" className="field-val">
              {snapshot.parsevalEnergyPct > 0 ? `${snapshot.parsevalEnergyPct.toFixed(1)}% E` : '— % E'}
            </span>
          </h2>

          <div className="btn-row-2">
            <div className="field-row">
              <div className="field-label-row">
                <label htmlFor="rngSmooth">Suavizado</label>
                <span id="valSmooth" className="field-val">
                  {config.smoothLevel}%
                </span>
              </div>
              <input
                id="rngSmooth"
                type="range"
                min={0}
                max={90}
                disabled={isBusy}
                value={config.smoothLevel}
                onChange={(e) => onUpdateConfig({ smoothLevel: Number(e.target.value) })}
              />
            </div>

            <div className="field-row">
              <div className="field-label-row">
                <label htmlFor="rngEdgeDetail">Detalle</label>
                <span id="valEdgeDetail" className="field-val">
                  {config.edgeDetail}%
                </span>
              </div>
              <input
                id="rngEdgeDetail"
                type="range"
                min={15}
                max={100}
                disabled={isBusy}
                value={config.edgeDetail}
                onChange={(e) => onUpdateConfig({ edgeDetail: Number(e.target.value) })}
              />
            </div>
          </div>

          <div className="btn-row-2">
            {config.traceMode === 'multi' && (
              <div id="rowMaxArms" className="field-row">
                <div className="field-label-row">
                  <label htmlFor="rngMaxArms">Máx. Brazos</label>
                  <span id="valMaxArms" className="field-val">
                    {config.maxArms}
                  </span>
                </div>
                <input
                  id="rngMaxArms"
                  type="range"
                  min={2}
                  max={48}
                  disabled={isBusy}
                  value={config.maxArms}
                  onChange={(e) => onUpdateConfig({ maxArms: Number(e.target.value) })}
                />
              </div>
            )}

            <div className="field-row" style={{ gridColumn: config.traceMode === 'single' ? 'span 2' : undefined }}>
              <div className="field-label-row">
                <label htmlFor="rngHarmonics">Armónicos FFT</label>
                <span id="valHarmonics" className="field-val">
                  {config.harmonicsPct}%
                </span>
              </div>
              <input
                id="rngHarmonics"
                type="range"
                min={5}
                max={100}
                disabled={isBusy}
                value={config.harmonicsPct}
                onChange={(e) => onUpdateConfig({ harmonicsPct: Number(e.target.value) })}
              />
            </div>
          </div>

          <button
            id="btnGenerate"
            type="button"
            className={`btn btn-primary ${snapshot.hasImage && snapshot.needsRegenerate ? 'btn-tiktok' : ''}`}
            disabled={!snapshot.hasImage || isBusy}
            onClick={onGenerate}
          >
            {snapshot.isGenerating
              ? 'Calculando...'
              : snapshot.hasGenerated && snapshot.needsRegenerate
                ? 'Regenerar Simulación'
                : 'Generar Simulación'}
          </button>
        </section>

        {/* 4. Apariencia En Vivo & Sonido */}
        <section className="ctrl-card">
          <h2 className="ctrl-card-title">
            <span>4. Apariencia & Audio</span>
          </h2>

          <div className="btn-row-2">
            <div className="field-row">
              <div className="field-label-row">
                <label htmlFor="rngStrokeW">Grosor</label>
                <span id="valStrokeW" className="field-val">
                  {(config.strokeWidth / 10).toFixed(1)}px
                </span>
              </div>
              <input
                id="rngStrokeW"
                type="range"
                min={6}
                max={55}
                disabled={isBusy}
                value={config.strokeWidth}
                onChange={(e) => onUpdateConfig({ strokeWidth: Number(e.target.value) })}
              />
            </div>

            <div
              id="rowFillAlpha"
              className="field-row"
              style={{ opacity: noFill || isBusy ? 0.45 : 1, pointerEvents: noFill ? 'none' : 'auto' }}
            >
              <div className="field-label-row">
                <label htmlFor="rngFillAlpha">Relleno</label>
                <span id="valFillAlpha" className="field-val">
                  {noFill ? '0% (off)' : `${config.fillAlpha}%`}
                </span>
              </div>
              <input
                id="rngFillAlpha"
                type="range"
                min={0}
                max={100}
                disabled={noFill || isBusy}
                value={config.fillAlpha}
                onChange={(e) => onUpdateConfig({ fillAlpha: Number(e.target.value) })}
              />
            </div>
          </div>

          <div className="btn-row-2">
            <div className="field-row">
              <div className="field-label-row">
                <label htmlFor="rngCircleAlpha">Epiciclos</label>
                <span id="valCircleAlpha" className="field-val">
                  {config.circleAlpha}%
                </span>
              </div>
              <input
                id="rngCircleAlpha"
                type="range"
                min={0}
                max={100}
                disabled={isBusy}
                value={config.circleAlpha}
                onChange={(e) => onUpdateConfig({ circleAlpha: Number(e.target.value) })}
              />
            </div>

            <div className="field-row">
              <div className="field-label-row">
                <label htmlFor="rngSpeed">Velocidad</label>
                <span id="valSpeed" className="field-val">
                  {(config.speed / 10).toFixed(1)}x
                </span>
              </div>
              <input
                id="rngSpeed"
                type="range"
                min={3}
                max={40}
                disabled={isBusy}
                value={config.speed}
                onChange={(e) => onUpdateConfig({ speed: Number(e.target.value) })}
              />
            </div>
          </div>

          <div className="audio-box">
            <div className="audio-box-head">
              <span className="audio-box-title">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none" />
                  {config.soundEnabled ? (
                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  ) : (
                    <>
                      <line x1="22" y1="9" x2="16" y2="15" />
                      <line x1="16" y1="9" x2="22" y2="15" />
                    </>
                  )}
                </svg>
                <span>Sonido en Simulación</span>
              </span>
              <div className="audio-box-actions">
                <button
                  id="btnSidebarToggleSound"
                  type="button"
                  aria-pressed={config.soundEnabled}
                  disabled={isBusy}
                  className={`btn btn-compact btn-sound ${config.soundEnabled ? 'is-sound-on' : 'is-sound-off'}`}
                  onClick={onToggleSound}
                >
                  {config.soundEnabled ? 'Activado' : 'Silenciado'}
                </button>
                <button
                  id="btnTestSound"
                  type="button"
                  disabled={isBusy}
                  className="btn btn-compact"
                  onClick={onTestSound}
                >
                  Probar
                </button>
              </div>
            </div>

            <div className="field-row">
              <label htmlFor="selSoundPreset" className="field-label-row">
                <span>Estilo de Sonido</span>
              </label>
              <select
                id="selSoundPreset"
                className="select-input"
                disabled={isBusy}
                value={config.soundPreset}
                onChange={(e) => onUpdateConfig({ soundPreset: e.target.value as SoundPreset })}
              >
                <option value="tiktok_crystal">Cristal TikTok (Armónico)</option>
                <option value="soft_harmonic">Suave Meditativo</option>
                <option value="digital_pulse">Pulso Digital Synth</option>
              </select>
            </div>

            <div className="field-row">
              <div className="field-label-row">
                <label htmlFor="rngSoundVol">Efectos de Sonido</label>
                <span id="valSoundVol" className="field-val">
                  {config.soundVol}%
                </span>
              </div>
              <input
                id="rngSoundVol"
                type="range"
                min={0}
                max={100}
                disabled={isBusy}
                value={config.soundVol}
                onChange={(e) => onUpdateConfig({ soundVol: Number(e.target.value) })}
              />
            </div>
          </div>

          <label className="checkbox-row">
            <span>Mostrar fórmula matemática ∑ cₖ exp(i k ω₀ t)</span>
            <input
              id="chkShowFormula"
              type="checkbox"
              disabled={isBusy}
              checked={config.showFormula}
              onChange={(e) => onUpdateConfig({ showFormula: e.target.checked })}
            />
          </label>

          <label className="checkbox-row">
            <span>Guía fantasma de referencia</span>
            <input
              id="chkShowRefGhost"
              type="checkbox"
              disabled={isBusy}
              checked={config.showRefGhost}
              onChange={(e) => onUpdateConfig({ showRefGhost: e.target.checked })}
            />
          </label>
        </section>
      </div>
    </aside>
  );
};
