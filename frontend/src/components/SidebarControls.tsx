import React, { useEffect, useRef, useState } from 'react';
import { isNoFillRenderMode } from '../engine/fourierMath';
import type {
  BgMode,
  RenderMode,
  RevealMode,
  SoundPreset,
  StudioConfig,
  StudioStatusSnapshot,
  ThemePreference,
  WaveLayoutMode,
  WaveSignalType,
} from '../types/fourier';

interface SidebarControlsProps {
  config: StudioConfig;
  snapshot: StudioStatusSnapshot;
  themePref: ThemePreference;
  onThemeChange: (pref: ThemePreference) => void;
  onUpdateConfig: (partial: Partial<StudioConfig>) => void;
  onLoadFile: (file: File) => void;
  onLoadUrl: (url: string) => void;
  onClearSource: () => void;
  onPasteClipboardClick: () => void;
  onClearPickedBg: () => void;
  onGenerate: () => void;
  onTestSound: () => void;
}

const RENDER_MODE_ITEMS: ReadonlyArray<{ id: RenderMode; label: string }> = [
  { id: 'vectors_only', label: 'Trazos' },
  { id: 'tiktok_exact', label: 'Relleno' },
  { id: 'photo_exact', label: 'Foto HD' },
  { id: 'silhouette_only', label: 'Silueta' },
];

const CANVAS_BG_SWATCHES: ReadonlyArray<{ key: string; label: string; color?: string }> = [
  { key: 'auto', label: 'Automático (según tema)' },
  { key: '#000000', label: 'Negro puro (#000000)', color: '#000000' },
  { key: '#0b0e14', label: 'Obsidiana (#0b0e14)', color: '#0b0e14' },
  { key: '#0f172a', label: 'Azul medianoche (#0f172a)', color: '#0f172a' },
  { key: '#1e1b4b', label: 'Índigo profundo (#1e1b4b)', color: '#1e1b4b' },
  { key: '#064e3b', label: 'Esmeralda oscuro (#064e3b)', color: '#064e3b' },
  { key: '#e2e8f0', label: 'Gris pizarra (#e2e8f0)', color: '#e2e8f0' },
  { key: '#ffffff', label: 'Blanco puro (#ffffff)', color: '#ffffff' },
];

const STROKE_SWATCHES: ReadonlyArray<{ key: string; label: string; color?: string }> = [
  { key: 'none', label: 'Sin contorno (solo relleno)' },
  { key: 'auto', label: 'Automático (contraste)' },
  { key: 'white', label: 'Blanco (#f8fafc)', color: '#f8fafc' },
  { key: '#0b0e14', label: 'Negro (#0b0e14)', color: '#0b0e14' },
  { key: '#4db2ff', label: 'Azul (#4db2ff)', color: '#4db2ff' },
  { key: 'cyan', label: 'Cian (#22d3ee)', color: '#22d3ee' },
  { key: 'coral', label: 'Coral (#fb7185)', color: '#fb7185' },
  { key: '#facc15', label: 'Amarillo (#facc15)', color: '#facc15' },
  { key: 'image', label: 'Color de la imagen' },
];

function rangeFillStyle(val: number, min: number, max: number): React.CSSProperties {
  const pct = Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100));
  return { '--range-pct': `${pct.toFixed(1)}%` } as React.CSSProperties;
}

interface CanvasBgPickerProps {
  config: StudioConfig;
  isBusy: boolean;
  onUpdateConfig: (partial: Partial<StudioConfig>) => void;
}

const CanvasBgPicker: React.FC<CanvasBgPickerProps> = ({ config, isBusy, onUpdateConfig }) => {
  const isCustomCanvasBgHex =
    config.canvasBgPref === 'custom' ||
    (config.canvasBgPref !== 'auto' &&
      !CANVAS_BG_SWATCHES.some((s) => s.key === config.canvasBgPref));
  const canvasBgLabel = config.canvasBgPref === 'auto' ? 'Auto' : config.canvasBg;

  return (
    <div className="macos-color-block">
      <div className="macos-slider-head">
        <span>Color del fondo</span>
        <span id="lblCanvasBgHex" className="macos-val-text">{canvasBgLabel}</span>
      </div>
      <div id="selCanvasBg" className="macos-swatch-bar">
        {CANVAS_BG_SWATCHES.map((sw) => {
          const isSelected = config.canvasBgPref === sw.key;
          return (
            <button
              key={sw.key}
              type="button"
              aria-label={sw.label}
              title={sw.label}
              disabled={isBusy}
              className={`macos-swatch ${sw.key === 'auto' ? 'is-auto' : ''} ${
                isSelected ? 'is-selected' : ''
              }`}
              style={sw.color ? { backgroundColor: sw.color } : undefined}
              onClick={() =>
                onUpdateConfig(
                  sw.key === 'auto'
                    ? { canvasBgPref: 'auto' }
                    : { canvasBgPref: sw.key, canvasBg: sw.key },
                )
              }
            />
          );
        })}
        <label
          htmlFor="clrCanvasBgCustom"
          className={`macos-custom-color ${isCustomCanvasBgHex ? 'is-selected' : ''}`}
          style={isBusy ? { opacity: 0.45, pointerEvents: 'none' } : undefined}
          title="Elegir cualquier color de fondo personalizado"
        >
          <input
            id="clrCanvasBgCustom"
            type="color"
            disabled={isBusy}
            value={isCustomCanvasBgHex ? config.canvasBg : config.canvasBgCustomHex}
            onChange={(e) =>
              onUpdateConfig({
                canvasBgPref: 'custom',
                canvasBg: e.target.value,
                canvasBgCustomHex: e.target.value,
              })
            }
          />
        </label>
      </div>
    </div>
  );
};

export const SidebarControls: React.FC<SidebarControlsProps> = ({
  config,
  snapshot,
  themePref,
  onThemeChange,
  onUpdateConfig,
  onLoadFile,
  onLoadUrl,
  onClearSource,
  onPasteClipboardClick,
  onClearPickedBg,
  onGenerate,
  onTestSound,
}) => {
  const [urlInput, setUrlInput] = useState('');
  const [showUrlBar, setShowUrlBar] = useState(false);
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [openBgAdv, setOpenBgAdv] = useState(false);
  const [openStyleAdv, setOpenStyleAdv] = useState(false);
  const [openFourierAdv, setOpenFourierAdv] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sourceMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!sourceMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (sourceMenuRef.current && !sourceMenuRef.current.contains(e.target as Node)) {
        setSourceMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [sourceMenuOpen]);

  const noFill = isNoFillRenderMode(config.renderMode);
  const isBusy = snapshot.isGenerating || snapshot.isRecording;
  const health = snapshot.backendHealth;
  const isCustomStrokeHex =
    config.strokeColorPref === 'custom' ||
    (config.strokeColorPref.startsWith('#') &&
      !STROKE_SWATCHES.some((s) => s.key === config.strokeColorPref));
  const strokeHexLabel =
    config.strokeColorPref === 'none'
      ? noFill
        ? 'Auto'
        : 'Sin contorno'
      : config.strokeColorPref === 'auto'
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

  const handleSidebarDrop = () => {
    setIsDragOver(false);
  };

  return (
    <aside
      className="sidebar macos-sidebar"
      aria-label="Inspector de Fourier Studio"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={handleSidebarDrop}
    >
      {/* Toolbar superior estilo macOS (una sola fila limpia) */}
      <header className="macos-toolbar">
        <div className="macos-brand-bar">
          <div className="macos-title-group">
            <span className="macos-app-glyph" aria-hidden="true" />
            <h1 className="macos-app-title">Fourier Studio</h1>
            <span
              id="engineModePill"
              className={`macos-engine-chip ${health.available ? 'is-online' : ''}`}
              title={
                health.available
                  ? `Motor nativo conectado (${health.cNativeLib || 'C99'})`
                  : 'Motor local en navegador'
              }
            >
              <span className="macos-engine-dot" />
              C99
            </span>
          </div>

          <div className="macos-seg macos-seg-sm" role="group" aria-label="Apariencia">
            {(['auto', 'light', 'dark'] as ThemePreference[]).map((pref) => (
              <button
                key={pref}
                type="button"
                className={`macos-seg-btn ${themePref === pref ? 'is-active' : ''}`}
                onClick={() => onThemeChange(pref)}
              >
                {pref === 'auto' ? 'Auto' : pref === 'light' ? 'Claro' : 'Oscuro'}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="macos-inspector-scroll">
        {snapshot.activeViewTab === 'waves' ? (
          <>
            {/* =======================================================
                INSPECTOR DE ONDAS DE SEÑAL (FOURIER 1D)
               ======================================================= */}
            <section className="macos-section">
              <div className="macos-section-head">
                <h2 className="macos-section-title">Señal periódica</h2>
                <span className="macos-meta-label">Serie 1D</span>
              </div>

              <div className="macos-prop-row">
                <label htmlFor="selWaveSignal" className="macos-prop-label">Forma de onda</label>
                <div className="macos-select-wrap">
                  <select
                    id="selWaveSignal"
                    className="macos-select"
                    value={config.waveSignal}
                    onChange={(e) => onUpdateConfig({ waveSignal: e.target.value as WaveSignalType })}
                  >
                    <option value="square">Onda cuadrada</option>
                    <option value="sawtooth">Diente de sierra</option>
                    <option value="triangle">Onda triangular</option>
                    <option value="pulse">Tren de pulsos</option>
                    <option value="rectified">Senoidal rectificada</option>
                    {snapshot.hasGenerated && (
                      <option value="image_signal">Señal de tu imagen 2D</option>
                    )}
                  </select>
                </div>
              </div>

              <div className="macos-slider-group">
                <div className="macos-slider-head">
                  <span>Disposición visual</span>
                </div>
                <div className="macos-seg macos-seg-grid2" role="tablist" aria-label="Disposición de gráficas">
                  {(
                    [
                      { id: 'grid_iterations', label: 'Cuadrícula 2×2' },
                      { id: 'harmonic_cascade', label: 'Onda por onda' },
                    ] as ReadonlyArray<{ id: WaveLayoutMode; label: string }>
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={config.waveLayout === item.id}
                      className={`macos-seg-btn ${config.waveLayout === item.id ? 'is-active' : ''}`}
                      onClick={() => onUpdateConfig({ waveLayout: item.id })}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            <section className="macos-section macos-section-last">
              <div className="macos-section-head">
                <h2 className="macos-section-title">Iteración y ondas</h2>
                <span className="macos-meta-label">N = {config.waveMaxHarmonics}</span>
              </div>

              <div className="macos-slider-group">
                <div className="macos-slider-head">
                  <span>Armónicos máximos (N)</span>
                  <span className="macos-val-text">{config.waveMaxHarmonics}</span>
                </div>
                <input
                  id="rngWaveHarmonics"
                  type="range"
                  className="macos-range"
                  style={rangeFillStyle(config.waveMaxHarmonics, 1, 60)}
                  min={1}
                  max={60}
                  step={1}
                  value={config.waveMaxHarmonics}
                  onChange={(e) => onUpdateConfig({ waveMaxHarmonics: Number(e.target.value) })}
                />
              </div>

              <div className="macos-slider-group">
                <div className="macos-slider-head">
                  <span>Velocidad de oscilación</span>
                  <span className="macos-val-text">{(config.speed / 10).toFixed(1)}×</span>
                </div>
                <input
                  type="range"
                  className="macos-range"
                  style={rangeFillStyle(config.speed, 2, 30)}
                  min={2}
                  max={30}
                  step={1}
                  value={config.speed}
                  onChange={(e) => onUpdateConfig({ speed: Number(e.target.value) })}
                />
              </div>

              <div className="macos-slider-group">
                <div className="macos-slider-head">
                  <span>Grosor de trazo</span>
                  <span className="macos-val-text">{(config.strokeWidth / 10).toFixed(1)} px</span>
                </div>
                <input
                  type="range"
                  className="macos-range"
                  style={rangeFillStyle(config.strokeWidth, 8, 45)}
                  min={8}
                  max={45}
                  step={1}
                  value={config.strokeWidth}
                  onChange={(e) => onUpdateConfig({ strokeWidth: Number(e.target.value) })}
                />
              </div>

              <div className="macos-slider-group">
                <div className="macos-slider-head">
                  <span>Opacidad de fasores</span>
                  <span className="macos-val-text">{config.circleAlpha}%</span>
                </div>
                <input
                  type="range"
                  className="macos-range"
                  style={rangeFillStyle(config.circleAlpha, 0, 100)}
                  min={0}
                  max={100}
                  step={2}
                  value={config.circleAlpha}
                  onChange={(e) => onUpdateConfig({ circleAlpha: Number(e.target.value) })}
                />
              </div>

              <CanvasBgPicker config={config} isBusy={isBusy} onUpdateConfig={onUpdateConfig} />

              <div className="macos-toggle-group">
                <label className="macos-toggle-row">
                  <span>Iterar automáticamente (1 → N)</span>
                  <span className="macos-switch">
                    <input
                      type="checkbox"
                      checked={config.waveAutoIterate}
                      onChange={(e) => onUpdateConfig({ waveAutoIterate: e.target.checked })}
                    />
                    <span className="macos-switch-track" />
                  </span>
                </label>

                <label className="macos-toggle-row">
                  <span>Animar ondas individuales</span>
                  <span className="macos-switch">
                    <input
                      type="checkbox"
                      checked={config.waveShowComponents}
                      onChange={(e) => onUpdateConfig({ waveShowComponents: e.target.checked })}
                    />
                    <span className="macos-switch-track" />
                  </span>
                </label>

                <label className="macos-toggle-row">
                  <span>Mostrar ecuación de la onda</span>
                  <span className="macos-switch">
                    <input
                      type="checkbox"
                      checked={config.showFormula}
                      onChange={(e) => onUpdateConfig({ showFormula: e.target.checked })}
                    />
                    <span className="macos-switch-track" />
                  </span>
                </label>
              </div>
            </section>
          </>
        ) : (
          <>
        {/* =======================================================
            SECCIÓN 1: IMAGEN DE ORIGEN Y MÁSCARA
           ======================================================= */}
        <section className="macos-section">
          <div className="macos-section-head">
            <h2 className="macos-section-title">Imagen</h2>
            <div className="macos-head-right" ref={sourceMenuRef}>
              <span id="statusBadge" className="macos-meta-label">
                {snapshot.hasImage ? snapshot.imageDims : 'Sin archivo'}
              </span>
              <button
                type="button"
                className={`macos-icon-btn ${sourceMenuOpen ? 'is-active' : ''}`}
                aria-label="Más opciones de entrada"
                title="Más opciones"
                disabled={isBusy}
                onClick={() => setSourceMenuOpen((v) => !v)}
              >
                ⋯
              </button>

              <div className={`macos-context-menu ${sourceMenuOpen ? 'is-open' : ''}`} role="menu">
                <button
                  id="btnPasteClipboard"
                  type="button"
                  role="menuitem"
                  className="macos-menu-item"
                  disabled={isBusy}
                  onClick={() => {
                    setSourceMenuOpen(false);
                    onPasteClipboardClick();
                  }}
                >
                  <span>Pegar desde portapapeles</span>
                  <span className="macos-kbd">⌘V</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="macos-menu-item"
                  disabled={isBusy}
                  onClick={() => {
                    setSourceMenuOpen(false);
                    setShowUrlBar((v) => !v);
                  }}
                >
                  <span>{showUrlBar ? 'Ocultar enlace URL' : 'Importar desde enlace URL…'}</span>
                </button>
                {snapshot.hasImage && (
                  <>
                    <div className="macos-menu-sep" />
                    <button
                      id="btnClearImage"
                      type="button"
                      role="menuitem"
                      className="macos-menu-item is-danger"
                      disabled={isBusy}
                      onClick={() => {
                        setSourceMenuOpen(false);
                        onClearSource();
                      }}
                    >
                      <span>Quitar imagen</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          <input
            ref={fileInputRef}
            id="imageUpload"
            type="file"
            accept="image/*,.svg"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onLoadFile(file);
              e.target.value = '';
            }}
          />

          {!snapshot.hasImage ? (
            <div
              id="dropzone"
              className={`macos-dropzone ${isDragOver ? 'is-dragover' : ''}`}
              onClick={(e) => {
                const target = e.target as HTMLElement;
                if (target.closest('button') || isBusy) return;
                fileInputRef.current?.click();
              }}
            >
              <svg className="macos-dropzone-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
                <rect x="3" y="4" width="18" height="16" rx="3" />
                <circle cx="8.5" cy="9.5" r="1.5" />
                <path d="M21 15l-4.5-4.5a1.5 1.5 0 0 0-2.12 0L6 19" />
              </svg>
              <p className="macos-dropzone-title">Arrastra una imagen o haz clic</p>
              <p className="macos-dropzone-hint">PNG, JPG, WebP, SVG o pega con Ctrl+V</p>
              <div className="macos-dropzone-btns">
                <button
                  type="button"
                  className="macos-btn"
                  disabled={isBusy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  Seleccionar archivo…
                </button>
              </div>
            </div>
          ) : (
            <div
              id="dropzone"
              className={`macos-file-card ${isDragOver ? 'is-dragover' : ''}`}
            >
              <div className="macos-file-info">
                <span className="macos-file-badge" aria-hidden="true">IMG</span>
                <div className="macos-file-text">
                  <span className="macos-file-name" title={snapshot.imageName}>
                    {snapshot.imageName || 'Imagen activa'}
                  </span>
                  <span id="previewSummaryMeta" className="macos-file-sub">
                    {snapshot.previewSummaryMeta}
                  </span>
                </div>
              </div>
              <div className="macos-file-actions">
                <button
                  type="button"
                  className="macos-btn macos-btn-xs"
                  disabled={isBusy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  Cambiar…
                </button>
              </div>
            </div>
          )}

          <div className={`macos-url-drawer ${showUrlBar || snapshot.urlFeedbackError ? 'is-visible' : ''}`}>
            <div className="macos-url-bar">
              <input
                id="txtImageUrl"
                type="url"
                className="macos-input"
                placeholder="https://ejemplo.com/imagen.png"
                value={urlInput}
                disabled={isBusy}
                onChange={(e) => setUrlInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && urlInput.trim()) {
                    e.preventDefault();
                    onLoadUrl(urlInput);
                  }
                }}
              />
              <button
                id="btnLoadUrl"
                type="button"
                className="macos-btn"
                disabled={isBusy || !urlInput.trim()}
                onClick={() => onLoadUrl(urlInput)}
              >
                Importar
              </button>
            </div>
            {snapshot.urlFeedback && (
              <p
                id="urlFeedback"
                className={`macos-feedback ${snapshot.urlFeedbackError ? 'is-error' : ''}`}
              >
                {snapshot.urlFeedback}
              </p>
            )}
          </div>

          <div className="macos-prop-row">
            <label htmlFor="selBgMode" className="macos-prop-label">Recorte</label>
            <div className="macos-select-wrap">
              <select
                id="selBgMode"
                className="macos-select"
                disabled={isBusy}
                value={config.bgMode}
                onChange={(e) => onUpdateConfig({ bgMode: e.target.value as BgMode })}
              >
                <option value="auto">Automático (Bordes)</option>
                <option value="remove">Quitar fondo exterior</option>
                <option value="remove_holes">Quitar fondo y huecos</option>
                <option value="keep">Sin recorte (Original)</option>
              </select>
            </div>
          </div>

          {snapshot.pickedSeedsCount > 0 && (
            <button
              id="btnClearPickedBg"
              type="button"
              className="macos-btn macos-btn-ghost macos-w-full"
              disabled={isBusy}
              onClick={onClearPickedBg}
            >
              Restaurar {snapshot.pickedSeedsCount} muestra(s) manuales
            </button>
          )}

          <div className="macos-disclosure">
            <button
              type="button"
              className="macos-disclosure-btn"
              aria-expanded={openBgAdv}
              onClick={() => setOpenBgAdv((v) => !v)}
            >
              <span className="macos-disclosure-title">
                <span className={`macos-disclosure-arrow ${openBgAdv ? 'is-open' : ''}`}>›</span>
                Sensibilidad de recorte
              </span>
              <span className="macos-disclosure-meta">{config.bgTol}%</span>
            </button>
            {openBgAdv && (
              <div className="macos-disclosure-content">
                <div className="macos-slider-group">
                  <div className="macos-slider-head">
                    <span>Tolerancia de fondo</span>
                    <span id="valBgTol" className="macos-val-text">{config.bgTol}%</span>
                  </div>
                  <input
                    id="rngBgTol"
                    type="range"
                    className="macos-range"
                    style={rangeFillStyle(config.bgTol, 5, 90)}
                    min={5}
                    max={90}
                    step={1}
                    value={config.bgTol}
                    disabled={isBusy}
                    onChange={(e) => onUpdateConfig({ bgTol: Number(e.target.value) })}
                  />
                </div>
              </div>
            )}
          </div>
        </section>

        {/* =======================================================
            SECCIÓN 2: ESTILO Y TRAZO
           ======================================================= */}
        <section className="macos-section">
          <div className="macos-section-head">
            <h2 className="macos-section-title">Estilo y trazo</h2>
            <span className="macos-meta-label">
              {config.traceMode === 'single' ? '1 trazo continuo' : `Multi ≤ ${config.maxArms}`}
            </span>
          </div>

          <div
            id="renderQuickTabs"
            className="macos-seg macos-seg-grid4"
            role="tablist"
            aria-label="Modo de dibujo"
          >
            {RENDER_MODE_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={config.renderMode === item.id}
                disabled={isBusy}
                className={`macos-seg-btn ${config.renderMode === item.id ? 'is-active' : ''}`}
                onClick={() => onUpdateConfig({ renderMode: item.id })}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div
            id="selTraceMode"
            className="macos-seg macos-seg-grid2"
            role="tablist"
            aria-label="Tipo de trazado y brazos"
          >
            <button
              type="button"
              role="tab"
              aria-selected={config.traceMode === 'single'}
              disabled={isBusy}
              className={`macos-seg-btn ${config.traceMode === 'single' ? 'is-active' : ''}`}
              onClick={() => onUpdateConfig({ traceMode: 'single' })}
            >
              1 trazo (1 brazo)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={config.traceMode === 'multi'}
              disabled={isBusy}
              className={`macos-seg-btn ${config.traceMode === 'multi' ? 'is-active' : ''}`}
              onClick={() => onUpdateConfig({ traceMode: 'multi' })}
            >
              Multibrazos
            </button>
          </div>

          {config.traceMode === 'multi' && (
            <div id="rowMaxArms" className="macos-slider-group">
              <div className="macos-slider-head">
                <span>Cantidad de brazos</span>
                <span id="valMaxArms" className="macos-val-text">{config.maxArms}</span>
              </div>
              <input
                id="rngMaxArms"
                type="range"
                className="macos-range"
                style={rangeFillStyle(config.maxArms, 2, 28)}
                min={2}
                max={28}
                step={1}
                value={config.maxArms}
                disabled={isBusy}
                onChange={(e) => onUpdateConfig({ maxArms: Number(e.target.value) })}
              />
            </div>
          )}

          <div className="macos-color-block">
            <div className="macos-slider-head">
              <span>Color del contorno</span>
              <span id="lblStrokeHex" className="macos-val-text">{strokeHexLabel}</span>
            </div>
            <div id="selStrokeColor" className="macos-swatch-bar">
              {STROKE_SWATCHES.map((sw) => {
                const isNoneDisabled = sw.key === 'none' && noFill;
                const isSelected =
                  sw.key === 'auto' && noFill && config.strokeColorPref === 'none'
                    ? true
                    : config.strokeColorPref === sw.key;
                return (
                  <button
                    key={sw.key}
                    type="button"
                    aria-label={sw.label}
                    title={
                      isNoneDisabled
                        ? 'Sin contorno solo aplica en modos con relleno (Relleno / Foto HD)'
                        : sw.label
                    }
                    disabled={isBusy || isNoneDisabled}
                    className={`macos-swatch ${
                      sw.key === 'none'
                        ? 'is-none'
                        : sw.key === 'auto'
                          ? 'is-auto'
                          : sw.key === 'image'
                            ? 'is-image'
                            : ''
                    } ${isSelected ? 'is-selected' : ''}`}
                    style={sw.color ? { backgroundColor: sw.color } : undefined}
                    onClick={() => onUpdateConfig({ strokeColorPref: sw.key })}
                  />
                );
              })}
              <label
                htmlFor="clrStrokeCustom"
                className={`macos-custom-color ${isCustomStrokeHex ? 'is-selected' : ''}`}
                style={isBusy ? { opacity: 0.45, pointerEvents: 'none' } : undefined}
                title="Elegir cualquier color personalizado"
              >
                <input
                  id="clrStrokeCustom"
                  type="color"
                  disabled={isBusy}
                  value={config.strokeCustomHex}
                  onChange={(e) =>
                    onUpdateConfig({
                      strokeColorPref: 'custom',
                      strokeCustomHex: e.target.value,
                    })
                  }
                />
              </label>
            </div>
          </div>

          <CanvasBgPicker config={config} isBusy={isBusy} onUpdateConfig={onUpdateConfig} />

          {!(config.strokeColorPref === 'none' && !noFill) && (
            <div className="macos-slider-group">
              <div className="macos-slider-head">
                <span>Grosor de línea</span>
                <span id="valStrokeW" className="macos-val-text">
                  {(config.strokeWidth / 10).toFixed(1)} px
                </span>
              </div>
              <input
                id="rngStrokeW"
                type="range"
                className="macos-range"
                style={rangeFillStyle(config.strokeWidth, 8, 45)}
                min={8}
                max={45}
                step={1}
                value={config.strokeWidth}
                disabled={isBusy}
                onChange={(e) => onUpdateConfig({ strokeWidth: Number(e.target.value) })}
              />
            </div>
          )}

          <div className="macos-disclosure">
            <button
              type="button"
              className="macos-disclosure-btn"
              aria-expanded={openStyleAdv}
              onClick={() => setOpenStyleAdv((v) => !v)}
            >
              <span className="macos-disclosure-title">
                <span className={`macos-disclosure-arrow ${openStyleAdv ? 'is-open' : ''}`}>›</span>
                Topología y secuencia
              </span>
              <span className="macos-disclosure-meta">
                {config.revealMode === 'progressive' ? 'Progresiva' : 'Directa'}
              </span>
            </button>
            {openStyleAdv && (
              <div className="macos-disclosure-content">
                <div className="macos-prop-row">
                  <label htmlFor="selRevealMode" className="macos-prop-label">Iteración</label>
                  <div className="macos-select-wrap">
                    <select
                      id="selRevealMode"
                      className="macos-select"
                      disabled={isBusy}
                      value={config.revealMode}
                      onChange={(e) => onUpdateConfig({ revealMode: e.target.value as RevealMode })}
                    >
                      <option value="progressive">Progresiva (5 etapas)</option>
                      <option value="simultaneous">Directa (100%)</option>
                    </select>
                  </div>
                </div>

                {config.traceMode === 'single' && (
                  <div id="rowBridgeStyle" className="macos-prop-row">
                    <label htmlFor="selBridgeStyle" className="macos-prop-label">Saltos TSP</label>
                    <div className="macos-select-wrap">
                      <select
                        id="selBridgeStyle"
                        className="macos-select"
                        disabled={isBusy}
                        value={config.bridgeStyle}
                        onChange={(e) =>
                          onUpdateConfig({ bridgeStyle: e.target.value as StudioConfig['bridgeStyle'] })
                        }
                      >
                        <option value="hidden">Ocultos (Calca limpia)</option>
                        <option value="faint">Sutiles</option>
                        <option value="solid">Línea continua</option>
                      </select>
                    </div>
                  </div>
                )}

                {!noFill && (
                  <div id="rowFillAlpha" className="macos-slider-group">
                    <div className="macos-slider-head">
                      <span>Opacidad de relleno</span>
                      <span id="valFillAlpha" className="macos-val-text">{config.fillAlpha}%</span>
                    </div>
                    <input
                      id="rngFillAlpha"
                      type="range"
                      className="macos-range"
                      style={rangeFillStyle(config.fillAlpha, 0, 100)}
                      min={0}
                      max={100}
                      step={2}
                      value={config.fillAlpha}
                      disabled={isBusy}
                      onChange={(e) => onUpdateConfig({ fillAlpha: Number(e.target.value) })}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* =======================================================
            SECCIÓN 3: SERIES DE FOURIER
           ======================================================= */}
        <section className="macos-section macos-section-last">
          <div className="macos-section-head">
            <h2 className="macos-section-title">Series de Fourier</h2>
            <span id="lblEnergyPct" className="macos-meta-label">
              {snapshot.hasGenerated ? `${snapshot.parsevalEnergyPct.toFixed(1)}% energía` : 'FFT 2D'}
            </span>
          </div>

          <div className="macos-slider-group">
            <div className="macos-slider-head">
              <span>Detalle de contornos</span>
              <span id="valEdgeDetail" className="macos-val-text">{config.edgeDetail}%</span>
            </div>
            <input
              id="rngEdgeDetail"
              type="range"
              className="macos-range"
              style={rangeFillStyle(config.edgeDetail, 0, 100)}
              min={0}
              max={100}
              step={1}
              value={config.edgeDetail}
              disabled={isBusy}
              onChange={(e) => onUpdateConfig({ edgeDetail: Number(e.target.value) })}
            />
          </div>

          <div className="macos-slider-group">
            <div className="macos-slider-head">
              <span>Armónicos activos</span>
              <span id="valHarmonics" className="macos-val-text">{config.harmonicsPct}%</span>
            </div>
            <input
              id="rngHarmonics"
              type="range"
              className="macos-range"
              style={rangeFillStyle(config.harmonicsPct, 5, 100)}
              min={5}
              max={100}
              step={1}
              value={config.harmonicsPct}
              disabled={isBusy}
              onChange={(e) => onUpdateConfig({ harmonicsPct: Number(e.target.value) })}
            />
          </div>

          <button
            id="btnGenerate"
            type="button"
            className={`macos-cta-btn ${
              snapshot.hasGenerated && !snapshot.needsRegenerate ? 'is-synced' : 'is-primary'
            }`}
            disabled={!snapshot.hasImage || isBusy}
            onClick={onGenerate}
          >
            {snapshot.isGenerating
              ? 'Calculando epiciclos…'
              : snapshot.hasGenerated && snapshot.needsRegenerate
                ? 'Actualizar simulación'
                : snapshot.hasGenerated
                  ? '✓ Simulación al día · Recalcular'
                  : 'Generar simulación'}
          </button>

          <div className="macos-disclosure">
            <button
              type="button"
              className="macos-disclosure-btn"
              aria-expanded={openFourierAdv}
              onClick={() => setOpenFourierAdv((v) => !v)}
            >
              <span className="macos-disclosure-title">
                <span className={`macos-disclosure-arrow ${openFourierAdv ? 'is-open' : ''}`}>›</span>
                Calibración, vista y timbre
              </span>
              <span className="macos-disclosure-meta">
                {(config.speed / 10).toFixed(1)}×
              </span>
            </button>
            {openFourierAdv && (
              <div className="macos-disclosure-content">
                {config.smoothLevel !== undefined && (
                  <div className="macos-slider-group">
                    <div className="macos-slider-head">
                      <span>Suavizado previo</span>
                      <span id="valSmooth" className="macos-val-text">{config.smoothLevel}%</span>
                    </div>
                    <input
                      id="rngSmooth"
                      type="range"
                      className="macos-range"
                      style={rangeFillStyle(config.smoothLevel, 0, 100)}
                      min={0}
                      max={100}
                      step={1}
                      value={config.smoothLevel}
                      disabled={isBusy}
                      onChange={(e) => onUpdateConfig({ smoothLevel: Number(e.target.value) })}
                    />
                  </div>
                )}

                <div className="macos-slider-group">
                  <div className="macos-slider-head">
                    <span>Opacidad de epiciclos</span>
                    <span id="valCircleAlpha" className="macos-val-text">{config.circleAlpha}%</span>
                  </div>
                  <input
                    id="rngCircleAlpha"
                    type="range"
                    className="macos-range"
                    style={rangeFillStyle(config.circleAlpha, 0, 100)}
                    min={0}
                    max={100}
                    step={2}
                    value={config.circleAlpha}
                    disabled={isBusy}
                    onChange={(e) => onUpdateConfig({ circleAlpha: Number(e.target.value) })}
                  />
                </div>

                <div className="macos-slider-group">
                  <div className="macos-slider-head">
                    <span>Velocidad de trazo</span>
                    <span id="valSpeed" className="macos-val-text">
                      {(config.speed / 10).toFixed(1)}×
                    </span>
                  </div>
                  <input
                    id="rngSpeed"
                    type="range"
                    className="macos-range"
                    style={rangeFillStyle(config.speed, 2, 30)}
                    min={2}
                    max={30}
                    step={1}
                    value={config.speed}
                    disabled={isBusy}
                    onChange={(e) => onUpdateConfig({ speed: Number(e.target.value) })}
                  />
                </div>

                <div className="macos-toggle-group">
                  <label className="macos-toggle-row">
                    <span>Mostrar ecuación Σ(t)</span>
                    <span className="macos-switch">
                      <input
                        id="chkShowFormula"
                        type="checkbox"
                        checked={config.showFormula}
                        disabled={isBusy}
                        onChange={(e) => onUpdateConfig({ showFormula: e.target.checked })}
                      />
                      <span className="macos-switch-track" />
                    </span>
                  </label>
                  {!noFill && (
                    <label className="macos-toggle-row">
                      <span>Guía translúcida de imagen</span>
                      <span className="macos-switch">
                        <input
                          id="chkShowRefGhost"
                          type="checkbox"
                          checked={config.showRefGhost}
                          disabled={isBusy}
                          onChange={(e) => onUpdateConfig({ showRefGhost: e.target.checked })}
                        />
                        <span className="macos-switch-track" />
                      </span>
                    </label>
                  )}
                </div>

                <div className="macos-audio-card">
                  <div className="macos-audio-head">
                    <span className="macos-prop-label">Título y marca en video</span>
                    <button
                      type="button"
                      className="macos-btn macos-btn-xs"
                      disabled={isBusy}
                      onClick={() => onUpdateConfig({ topText: '', watermark: '' })}
                    >
                      Limpiar
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                    {[
                      { label: 'General', top: 'CAN YOU GUESS\nWHAT THIS IS?' },
                      { label: 'Fourier', top: 'FOURIER SERIES\nREVEAL' },
                      { label: '¿Qué es?', top: '¿ADIVINAS\nQUÉ ES?' },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        className={`macos-btn macos-btn-xs ${config.topText === preset.top ? 'is-active' : ''}`}
                        disabled={isBusy}
                        onClick={() => onUpdateConfig({ topText: preset.top })}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <textarea
                    className="macos-input"
                    rows={2}
                    style={{ resize: 'vertical', minHeight: '42px', fontFamily: 'inherit' }}
                    placeholder="Título opcional arriba..."
                    disabled={isBusy}
                    value={config.topText}
                    onChange={(e) => onUpdateConfig({ topText: e.target.value })}
                  />
                  <input
                    type="text"
                    className="macos-input"
                    placeholder="Marca de agua opcional (@cuenta)"
                    disabled={isBusy}
                    value={config.watermark}
                    onChange={(e) => onUpdateConfig({ watermark: e.target.value })}
                  />
                </div>

                <div className="macos-audio-card">
                  <div className="macos-audio-head">
                    <span className="macos-prop-label">Timbre de audio</span>
                    <button
                      id="btnTestSound"
                      type="button"
                      className="macos-btn macos-btn-xs"
                      disabled={!config.soundEnabled}
                      onClick={onTestSound}
                    >
                      Probar
                    </button>
                  </div>
                  <div className="macos-select-wrap">
                    <select
                      id="selSoundPreset"
                      className="macos-select"
                      disabled={isBusy || !config.soundEnabled}
                      value={config.soundPreset}
                      onChange={(e) => onUpdateConfig({ soundPreset: e.target.value as SoundPreset })}
                    >
                      <option value="tiktok_crystal">Cristal armónico</option>
                      <option value="soft_harmonic">Armónico suave</option>
                      <option value="digital_pulse">Pulso digital</option>
                    </select>
                  </div>
                  <div className="macos-slider-group">
                    <div className="macos-slider-head">
                      <span>Volumen</span>
                      <span id="valSoundVol" className="macos-val-text">{config.soundVol}%</span>
                    </div>
                    <input
                      id="rngSoundVol"
                      type="range"
                      className="macos-range"
                      style={rangeFillStyle(config.soundVol, 0, 100)}
                      min={0}
                      max={100}
                      step={2}
                      value={config.soundVol}
                      disabled={isBusy || !config.soundEnabled}
                      onChange={(e) => onUpdateConfig({ soundVol: Number(e.target.value) })}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
          </>
        )}
      </div>
    </aside>
  );
};
