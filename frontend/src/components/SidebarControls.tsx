import React, { useEffect, useRef, useState } from 'react';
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
  { key: 'white', label: 'Blanco (#f8fafc)', color: '#f8fafc' },
  { key: 'cyan', label: 'Cian (#22d3ee)', color: '#22d3ee' },
  { key: 'coral', label: 'Coral (#fb7185)', color: '#fb7185' },
  { key: '#facc15', label: 'Ámbar (#facc15)', color: '#facc15' },
  { key: '#a855f7', label: 'Violeta (#a855f7)', color: '#a855f7' },
  { key: '#10b981', label: 'Verde (#10b981)', color: '#10b981' },
  { key: 'image', label: 'Color original de imagen', color: '#64748b' },
];

const RENDER_MODE_ITEMS: ReadonlyArray<{ id: RenderMode; label: string }> = [
  { id: 'vectors_only', label: 'Trazos' },
  { id: 'tiktok_exact', label: 'Relleno' },
  { id: 'photo_exact', label: 'Foto HD' },
  { id: 'silhouette_only', label: 'Silueta' },
];

function rangeFillStyle(val: number, min: number, max: number): React.CSSProperties {
  const pct = Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100));
  return { '--range-pct': `${pct.toFixed(1)}%` } as React.CSSProperties;
}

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
  const [showUrlBar, setShowUrlBar] = useState(false);
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [openBgAdv, setOpenBgAdv] = useState(false);
  const [openStyleAdv, setOpenStyleAdv] = useState(false);
  const [openFourierAdv, setOpenFourierAdv] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sourceMenuRef = useRef<HTMLDivElement | null>(null);
  const step1Ref = useRef<HTMLElement | null>(null);
  const step2Ref = useRef<HTMLElement | null>(null);
  const step3Ref = useRef<HTMLElement | null>(null);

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

  const isCustomHex =
    config.strokeColorPref === 'custom' ||
    (config.strokeColorPref.startsWith('#') &&
      !STROKE_SWATCHES.some((s) => s.key === config.strokeColorPref));

  const activeHexLabel =
    config.strokeColorPref === 'auto'
      ? 'Auto'
      : config.strokeColorPref === 'white'
        ? '#F8FAFC'
        : config.strokeColorPref === 'cyan'
          ? '#22D3EE'
          : config.strokeColorPref === 'coral'
            ? '#FB7185'
            : config.strokeColorPref === 'image'
              ? 'Imagen'
              : config.strokeColorPref === 'custom'
                ? config.strokeCustomHex.toUpperCase()
                : config.strokeColorPref.toUpperCase();

  const handleDrop = (e: React.DragEvent<HTMLElement>) => {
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

  const scrollToSection = (ref: React.RefObject<HTMLElement | null>) => {
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const activeStep = !snapshot.hasImage
    ? 1
    : !snapshot.hasGenerated || snapshot.needsRegenerate
      ? 3
      : 2;

  return (
    <aside
      className="sidebar macos-sidebar"
      aria-label="Inspector de Fourier Studio"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={handleDrop}
    >
      {/* Toolbar superior estilo macOS */}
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
                  ? `Motor híbrido conectado · FastAPI + ${health.cNativeLib || 'C99'}`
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

        {/* Flujo minimalista de 3 pasos */}
        <nav className="macos-stepper" aria-label="Flujo del sistema">
          <button
            type="button"
            className={`macos-step ${snapshot.hasImage ? 'is-done' : 'is-current'}`}
            onClick={() => scrollToSection(step1Ref)}
          >
            <span className="macos-step-badge">{snapshot.hasImage ? '✓' : '1'}</span>
            <span>Origen</span>
          </button>
          <span className="macos-step-line" aria-hidden="true" />
          <button
            type="button"
            className={`macos-step ${activeStep === 2 ? 'is-current' : snapshot.hasImage ? 'is-ready' : ''}`}
            onClick={() => scrollToSection(step2Ref)}
          >
            <span className="macos-step-badge">2</span>
            <span>Estilo</span>
          </button>
          <span className="macos-step-line" aria-hidden="true" />
          <button
            type="button"
            className={`macos-step ${
              snapshot.hasGenerated && !snapshot.needsRegenerate
                ? 'is-done'
                : activeStep === 3
                  ? 'is-current'
                  : ''
            }`}
            onClick={() => scrollToSection(step3Ref)}
          >
            <span className="macos-step-badge">
              {snapshot.hasGenerated && !snapshot.needsRegenerate ? '✓' : '3'}
            </span>
            <span>Fourier</span>
          </button>
        </nav>
      </header>

      <div className="macos-inspector-scroll">
        {/* =======================================================
            SECCIÓN 1: ORIGEN Y RECORTE
           ======================================================= */}
        <section ref={step1Ref} className="macos-section">
          <div className="macos-section-head">
            <h2 className="macos-section-title">Imagen de origen</h2>
            <div className="macos-head-right" ref={sourceMenuRef}>
              <span id="statusBadge" className="macos-meta-label">
                {snapshot.hasImage ? snapshot.imageDims : 'Sin archivo'}
              </span>
              {/* Botón de menú contextual macOS (⋯) */}
              <button
                type="button"
                className={`macos-icon-btn ${sourceMenuOpen ? 'is-active' : ''}`}
                aria-label="Más opciones de origen"
                title="Opciones de entrada"
                disabled={isBusy}
                onClick={() => setSourceMenuOpen((v) => !v)}
              >
                ⋯
              </button>

              <div className={`macos-context-menu ${sourceMenuOpen ? 'is-open' : ''}`} role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="macos-menu-item"
                  disabled={isBusy}
                  onClick={() => {
                    setSourceMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                >
                  <span>Abrir archivo local…</span>
                  <span className="macos-kbd">⌘O</span>
                </button>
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
                  <span>{showUrlBar ? 'Ocultar campo de URL' : 'Importar desde URL…'}</span>
                </button>
                <button
                  id="btnTestCurve"
                  type="button"
                  role="menuitem"
                  className="macos-menu-item"
                  disabled={isBusy}
                  onClick={() => {
                    setSourceMenuOpen(false);
                    onLoadParametric();
                  }}
                >
                  <span>Cargar figura de prueba (π)</span>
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
                      <span>Quitar imagen actual</span>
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

          {/* Estado vacío vs Estado con archivo cargado (Cero saturación) */}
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
                  className="macos-btn macos-btn-secondary"
                  disabled={isBusy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  Elegir archivo…
                </button>
                <button
                  type="button"
                  className="macos-btn macos-btn-ghost"
                  disabled={isBusy}
                  onClick={() => setShowUrlBar((v) => !v)}
                >
                  URL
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
                  id="btnJumpPreview"
                  type="button"
                  className="macos-btn macos-btn-xs"
                  onClick={onJumpPreview}
                >
                  {snapshot.activeViewTab === 'simulation' ? 'Recorte' : 'Simulación'}
                </button>
                <button
                  type="button"
                  className="macos-btn macos-btn-xs"
                  disabled={isBusy}
                  onClick={() => fileInputRef.current?.click()}
                  title="Cambiar imagen"
                >
                  Cambiar
                </button>
              </div>
            </div>
          )}

          {/* Barra URL desplegable bajo demanda (conservada en DOM) */}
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
                className="macos-btn macos-btn-secondary"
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

          {/* Propiedad principal de recorte */}
          <div className="macos-prop-row">
            <span className="macos-prop-label">
              Recorte
              <span id="valBgMode" className="sr-only">{config.bgMode}</span>
            </span>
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
              Restaurar {snapshot.pickedSeedsCount} muestra(s) de fondo
            </button>
          )}

          {/* Disclosure de Tolerancia */}
          <div className="macos-disclosure">
            <button
              type="button"
              className="macos-disclosure-btn"
              aria-expanded={openBgAdv}
              onClick={() => setOpenBgAdv((v) => !v)}
            >
              <span className="macos-disclosure-title">
                <span className={`macos-disclosure-arrow ${openBgAdv ? 'is-open' : ''}`}>›</span>
                Ajuste fino de máscara
              </span>
              <span className="macos-disclosure-meta">Tol. {config.bgTol}%</span>
            </button>
            {openBgAdv && (
              <div className="macos-disclosure-content">
                <div className="macos-slider-group">
                  <div className="macos-slider-head">
                    <span>Tolerancia de color</span>
                    <span id="valBgTol" className="macos-mono-val">{config.bgTol}%</span>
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
                {snapshot.pickedSeedsCount === 0 && (
                  <p className="macos-caption">
                    En la vista Recorte puedes hacer clic sobre la imagen para borrar zonas específicas.
                  </p>
                )}
              </div>
            )}
          </div>
        </section>

        {/* =======================================================
            SECCIÓN 2: ESTILO Y TRAZO
           ======================================================= */}
        <section ref={step2Ref} className="macos-section">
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

          <select
            id="selRenderMode"
            className="sr-only"
            aria-label="Modo de dibujo"
            disabled={isBusy}
            value={config.renderMode}
            onChange={(e) => onUpdateConfig({ renderMode: e.target.value as RenderMode })}
          >
            <option value="vectors_only">Solo Trazos</option>
            <option value="tiktok_exact">Con Relleno</option>
            <option value="photo_exact">Foto Exacta HD</option>
            <option value="silhouette_only">Solo Silueta</option>
          </select>

          <div className="macos-color-block">
            <div className="macos-slider-head">
              <span>Color de línea</span>
              <span id="lblStrokeHex" className="macos-mono-val">{activeHexLabel}</span>
            </div>
            <div id="selStrokeColor" className="macos-swatch-bar">
              {STROKE_SWATCHES.map((sw) => (
                <button
                  key={sw.key}
                  type="button"
                  title={sw.label}
                  aria-label={sw.label}
                  disabled={isBusy}
                  className={`macos-swatch ${sw.key === 'auto' ? 'is-auto' : ''} ${
                    config.strokeColorPref === sw.key ? 'is-selected' : ''
                  }`}
                  style={sw.color ? { backgroundColor: sw.color } : undefined}
                  onClick={() => onUpdateConfig({ strokeColorPref: sw.key })}
                />
              ))}
              <label
                htmlFor="clrStrokeCustom"
                className={`macos-custom-color ${isCustomHex ? 'is-selected' : ''}`}
                title="Elegir color personalizado"
              >
                <input
                  id="clrStrokeCustom"
                  type="color"
                  value={config.strokeCustomHex}
                  disabled={isBusy}
                  onChange={(e) =>
                    onUpdateConfig({
                      strokeCustomHex: e.target.value,
                      strokeColorPref: 'custom',
                    })
                  }
                />
              </label>
            </div>
          </div>

          <div className="macos-prop-row">
            <label htmlFor="selCanvasBg" className="macos-prop-label">Fondo</label>
            <div className="macos-select-wrap">
              <select
                id="selCanvasBg"
                className="macos-select"
                disabled={isBusy}
                value={config.canvasBg}
                onChange={(e) => onUpdateConfig({ canvasBg: e.target.value as CanvasBgMode })}
              >
                <option value="#000000">Negro puro (#000000)</option>
                <option value="#0b0e14">Grafito oscuro (#0B0E14)</option>
                <option value="#f4f6fa">Papel cálido (#F4F6FA)</option>
                <option value="#ffffff">Blanco puro (#FFFFFF)</option>
              </select>
            </div>
          </div>

          <div className="macos-disclosure">
            <button
              type="button"
              className="macos-disclosure-btn"
              aria-expanded={openStyleAdv}
              onClick={() => setOpenStyleAdv((v) => !v)}
            >
              <span className="macos-disclosure-title">
                <span className={`macos-disclosure-arrow ${openStyleAdv ? 'is-open' : ''}`}>›</span>
                Ruta TSP, grosor y relleno
              </span>
              <span className="macos-disclosure-meta">
                {(config.strokeWidth / 10).toFixed(1)} px
              </span>
            </button>
            {openStyleAdv && (
              <div className="macos-disclosure-content">
                <div className="macos-prop-row">
                  <label htmlFor="selTraceMode" className="macos-prop-label">Topología</label>
                  <div className="macos-select-wrap">
                    <select
                      id="selTraceMode"
                      className="macos-select"
                      disabled={isBusy}
                      value={config.traceMode}
                      onChange={(e) => onUpdateConfig({ traceMode: e.target.value as TraceMode })}
                    >
                      <option value="single">1 trazo continuo (TSP)</option>
                      <option value="multi">Múltiples brazos</option>
                    </select>
                  </div>
                </div>

                <div className="macos-prop-row">
                  <label htmlFor="selRevealMode" className="macos-prop-label">Secuencia</label>
                  <div className="macos-select-wrap">
                    <select
                      id="selRevealMode"
                      className="macos-select"
                      disabled={isBusy}
                      value={config.revealMode}
                      onChange={(e) => onUpdateConfig({ revealMode: e.target.value as RevealMode })}
                    >
                      <option value="progressive">Progresiva (20→100%)</option>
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

                <div className="macos-slider-group">
                  <div className="macos-slider-head">
                    <span>Grosor de trazo</span>
                    <span id="valStrokeW" className="macos-mono-val">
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

                {!noFill && (
                  <div id="rowFillAlpha" className="macos-slider-group">
                    <div className="macos-slider-head">
                      <span>Opacidad de relleno</span>
                      <span id="valFillAlpha" className="macos-mono-val">{config.fillAlpha}%</span>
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
        <section ref={step3Ref} className="macos-section macos-section-last">
          <div className="macos-section-head">
            <h2 className="macos-section-title">Series de Fourier</h2>
            <span id="lblEnergyPct" className="macos-meta-label macos-mono-val">
              {snapshot.hasGenerated ? `${snapshot.parsevalEnergyPct.toFixed(1)}% energía` : 'FFT 2D'}
            </span>
          </div>

          <div className="macos-slider-group">
            <div className="macos-slider-head">
              <span>Detalle de contornos</span>
              <span id="valEdgeDetail" className="macos-mono-val">{config.edgeDetail}%</span>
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
              <span id="valHarmonics" className="macos-mono-val">{config.harmonicsPct}%</span>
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
                Calibración, vista y audio
              </span>
              <span className="macos-disclosure-meta">
                {(config.speed / 10).toFixed(1)}× · {config.soundEnabled ? 'Audio' : 'Silencio'}
              </span>
            </button>
            {openFourierAdv && (
              <div className="macos-disclosure-content">
                <div className="macos-slider-group">
                  <div className="macos-slider-head">
                    <span>Suavizado previo</span>
                    <span id="valSmooth" className="macos-mono-val">{config.smoothLevel}%</span>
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

                {config.traceMode === 'multi' && (
                  <div id="rowMaxArms" className="macos-slider-group">
                    <div className="macos-slider-head">
                      <span>Máximo de brazos</span>
                      <span id="valMaxArms" className="macos-mono-val">{config.maxArms}</span>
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

                <div className="macos-slider-group">
                  <div className="macos-slider-head">
                    <span>Opacidad de epiciclos</span>
                    <span id="valCircleAlpha" className="macos-mono-val">{config.circleAlpha}%</span>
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
                    <span id="valSpeed" className="macos-mono-val">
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
                    <span className="macos-prop-label">Audio armónico</span>
                    <div className="macos-audio-btns">
                      <button
                        id="btnSidebarToggleSound"
                        type="button"
                        className={`macos-btn macos-btn-xs ${config.soundEnabled ? 'is-accent' : ''}`}
                        onClick={onToggleSound}
                      >
                        {config.soundEnabled ? 'Activo' : 'Silencio'}
                      </button>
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
                  </div>
                  {config.soundEnabled && (
                    <>
                      <div className="macos-select-wrap">
                        <select
                          id="selSoundPreset"
                          className="macos-select"
                          disabled={isBusy}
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
                          <span id="valSoundVol" className="macos-mono-val">{config.soundVol}%</span>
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
                          disabled={isBusy}
                          onChange={(e) => onUpdateConfig({ soundVol: Number(e.target.value) })}
                        />
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </aside>
  );
};
