import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { CanvasAspect, CanvasBgMode, StageTab, StudioStatusSnapshot } from '../types/fourier';
import { isLightCanvasBg } from '../engine/renderer2d';

interface CanvasStageProps {
  snapshot: StudioStatusSnapshot;
  canvasBg: CanvasBgMode;
  onMountCanvas: (canvas: HTMLCanvasElement | null, host: HTMLElement | null) => void;
  onViewTabChange: (tab: StageTab) => void;
  onAspectChange: (aspect: CanvasAspect) => void;
  onCanvasClick: (clientX: number, clientY: number) => void;
  onUndoBgSeed: () => void;
  onClearBgSeeds: () => void;
  onCompareOriginalChange: (active: boolean) => void;
  onToggleCompareOriginal: () => void;
  onStartParametricPi: () => void;
  onReturnManualMode: () => void;
}

const MIN_ZOOM = 0.4;
const MAX_ZOOM = 6.0;

const ASPECT_OPTIONS: ReadonlyArray<{ id: CanvasAspect; label: string; title: string }> = [
  { id: '9:16', label: '9:16', title: 'Vertical (1080×1920)' },
  { id: '1:1', label: '1:1', title: 'Cuadrado (1080×1080)' },
  { id: '16:9', label: '16:9', title: 'Horizontal (1920×1080)' },
];

export const CanvasStage: React.FC<CanvasStageProps> = ({
  snapshot,
  canvasBg,
  onMountCanvas,
  onViewTabChange,
  onAspectChange,
  onCanvasClick,
  onUndoBgSeed,
  onClearBgSeeds,
  onCompareOriginalChange,
  onToggleCompareOriginal,
  onStartParametricPi,
  onReturnManualMode,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [showOriginPip, setShowOriginPip] = useState(true);

  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    originPanX: number;
    originPanY: number;
    moved: boolean;
  }>({
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    originPanX: 0,
    originPanY: 0,
    moved: false,
  });

  useEffect(() => {
    onMountCanvas(canvasRef.current, hostRef.current);
    return () => onMountCanvas(null, null);
  }, [onMountCanvas]);

  const resetViewport = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const stepZoom = useCallback((factor: number) => {
    setZoom((prev) => {
      const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number((prev * factor).toFixed(3))));
      if (Math.abs(next - 1) < 0.03) return 1;
      return next;
    });
  }, []);

  // Zoom suave hacia el cursor
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const cx = rect.width / 2;
      const cy = rect.height / 2;
      const mx = e.clientX - rect.left - cx;
      const my = e.clientY - rect.top - cy;

      const intensity = e.ctrlKey ? 0.009 : 0.0018;
      const delta = -e.deltaY * intensity;
      const factor = Math.exp(delta);

      setZoom((prevZoom) => {
        const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prevZoom * factor));
        const ratio = nextZoom / prevZoom;
        setPan((prevPan) => ({
          x: mx - (mx - prevPan.x) * ratio,
          y: my - (my - prevPan.y) * ratio,
        }));
        return nextZoom;
      });
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, []);

  const isBusy = snapshot.isGenerating || snapshot.isRecording;
  const isWaveMode = snapshot.activeViewTab === 'waves';
  const isPiMode = !isWaveMode && snapshot.isParametricSource;
  const isSpecialMode = isWaveMode || isPiMode;
  const showMaskTools = snapshot.hasImage && snapshot.activeViewTab === 'mask' && !isBusy;
  const isLightWorkspace = isLightCanvasBg(canvasBg);
  const showOriginCornerPip =
    snapshot.hasImage &&
    snapshot.hasGenerated &&
    snapshot.activeViewTab === 'simulation' &&
    Boolean(snapshot.sourceThumbUrl);
  const frameAspect =
    snapshot.canvasAspect === '16:9'
      ? { w: 16, h: 9 }
      : snapshot.canvasAspect === '1:1'
        ? { w: 1, h: 1 }
        : { w: 9, h: 16 };

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (
      target.closest('button') ||
      target.closest('.mask-tools-pill') ||
      target.closest('.workspace-zoom-hud') ||
      target.closest('.workspace-origin-pip')
    ) {
      return;
    }
    if (e.button !== 0 && e.button !== 1) return;

    dragStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originPanX: pan.x,
      originPanY: pan.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st.active || st.pointerId !== e.pointerId) return;

    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    if (!st.moved && Math.hypot(dx, dy) > 4) {
      st.moved = true;
      setIsPanning(true);
    }
    if (st.moved) {
      setPan({
        x: st.originPanX + dx,
        y: st.originPanY + dy,
      });
    }
  };

  const handleViewportPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st.active || st.pointerId !== e.pointerId) return;

    const wasMoved = st.moved;
    st.active = false;
    st.pointerId = -1;
    setIsPanning(false);

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (!wasMoved && e.button === 0 && showMaskTools) {
      onCanvasClick(e.clientX, e.clientY);
    }
  };

  const gridSize = Math.max(14, Math.min(64, Math.round(26 * zoom)));
  const workspaceStyle: React.CSSProperties = {
    backgroundColor: canvasBg,
    '--ws-dot': isLightWorkspace ? 'rgba(15, 23, 42, 0.11)' : 'rgba(255, 255, 255, 0.075)',
    backgroundSize: `${gridSize}px ${gridSize}px`,
    backgroundPosition: `calc(50% + ${pan.x.toFixed(1)}px) calc(50% + ${pan.y.toFixed(1)}px)`,
  } as React.CSSProperties;

  return (
    <div className="stage-main">
      {/* Barra superior: [Original | Recorte | Simulación] + [Simulación π | Ondas de señal] + regreso a imagen manual */}
      <header className="stage-topbar macos-stage-bar">
        <div className="stage-topbar-left">
          <div className="macos-seg" role="tablist" aria-label="Vistas de imagen">
            {[
              { id: 'original', label: 'Original' },
              { id: 'mask', label: 'Vista previa' },
              { id: 'simulation', label: 'Simulación' },
            ].map((tab) => {
              const tabDisabled =
                isBusy ||
                (tab.id !== 'original' && !snapshot.hasImage) ||
                (tab.id === 'simulation' && !snapshot.hasGenerated);
              const isTabActive = !isWaveMode && snapshot.activeViewTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  disabled={tabDisabled}
                  title={
                    tab.id === 'simulation' && !snapshot.hasGenerated
                      ? 'Primero pulsa Generar simulación'
                      : undefined
                  }
                  aria-selected={isTabActive}
                  className={`macos-seg-btn view-tab ${isTabActive ? 'is-active active' : ''}`}
                  onClick={() => {
                    if (isWaveMode && tab.id === 'original' && snapshot.isParametricSource) {
                      onReturnManualMode();
                      return;
                    }
                    onViewTabChange(tab.id as StageTab);
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="macos-seg" role="group" aria-label="Formato de video y lienzo">
            {ASPECT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={isBusy}
                title={opt.title}
                aria-pressed={snapshot.canvasAspect === opt.id}
                className={`macos-seg-btn aspect-btn ${snapshot.canvasAspect === opt.id ? 'is-active' : ''}`}
                onClick={() => onAspectChange(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {!isWaveMode && snapshot.hasImage && snapshot.activeViewTab !== 'simulation' && (
            <button
              id="btnCompareSplit"
              type="button"
              disabled={isBusy}
              aria-pressed={snapshot.compareOriginal}
              title="Comparar lado a lado la imagen original contra la vista previa recortada"
              className={`macos-btn macos-btn-xs compare-toggle-btn ${
                snapshot.compareOriginal ? 'is-active' : ''
              }`}
              onClick={onToggleCompareOriginal}
            >
              {snapshot.compareOriginal ? 'Comparando ✓' : 'Comparar'}
            </button>
          )}

          <div className="macos-seg" role="group" aria-label="Modos especiales de Fourier">
            <button
              id="btnTestCurve"
              type="button"
              disabled={isBusy}
              aria-pressed={isPiMode}
              title={isPiMode ? 'Salir de Simulación π y volver a imagen manual' : 'Simular curva paramétrica π'}
              className={`macos-seg-btn ${isPiMode ? 'is-active' : ''}`}
              onClick={() => {
                if (isPiMode) onReturnManualMode();
                else onStartParametricPi();
              }}
            >
              Simulación π
            </button>
            <button
              id="btnWavesMode"
              type="button"
              disabled={isBusy}
              aria-pressed={isWaveMode}
              title={isWaveMode ? 'Salir de Ondas y volver a imagen manual' : 'Ver gráficas de ondas de señal con Fourier'}
              className={`macos-seg-btn ${isWaveMode ? 'is-active' : ''}`}
              onClick={() => {
                if (isWaveMode) onReturnManualMode();
                else onViewTabChange('waves');
              }}
            >
              Ondas de señal
            </button>
          </div>

          {isSpecialMode && (
            <button
              id="btnReturnManual"
              type="button"
              disabled={isBusy}
              className="macos-btn macos-btn-xs is-accent"
              title="Volver al modo de ingresar imágenes manualmente"
              onClick={onReturnManualMode}
            >
              {!snapshot.isParametricSource && snapshot.hasImage ? '← Volver a imagen' : '← Subir imagen'}
            </button>
          )}
        </div>

        <div className="stage-stats-row">
          <span id="statsInfo" className="macos-stage-telemetry">
            {isWaveMode
              ? 'Ondas 1D · Fasores y proyección temporal en vivo'
              : snapshot.statsInfo}
          </span>
        </div>
      </header>

      {/* Área de trabajo abierta adaptable a tema Claro / Oscuro con Zoom y Pan */}
      <div
        ref={hostRef}
        className={`stage-viewport workspace-canvas-area ${isLightWorkspace ? 'is-light-ws' : 'is-dark-ws'} ${
          isPanning ? 'is-panning' : ''
        } ${showMaskTools && !isPanning ? 'is-eyedropper-ready' : ''}`}
        style={workspaceStyle}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={handleViewportPointerUp}
        onDoubleClick={(e) => {
          const target = e.target as HTMLElement;
          if (target.closest('button') || target.closest('.workspace-zoom-hud')) return;
          resetViewport();
        }}
      >
        <div
          id="canvasFrame"
          className="canvas-frame workspace-artboard"
          style={{
            '--frame-w': frameAspect.w,
            '--frame-h': frameAspect.h,
            transform: `translate3d(${pan.x.toFixed(1)}px, ${pan.y.toFixed(1)}px, 0) scale(${zoom.toFixed(4)})`,
          } as React.CSSProperties}
        >
          <canvas
            ref={canvasRef}
            id="fourierCanvas"
            className={showMaskTools && !isPanning ? 'is-eyedropper' : ''}
          />
        </div>

        {!snapshot.hasImage && !isWaveMode && (
          <div id="emptyOverlay" className="stage-overlay workspace-empty-state">
            <h2 className="overlay-title">Espacio de trabajo Fourier</h2>
            <p className="overlay-desc">
              Arrastra una imagen aquí, pégala con Ctrl+V, selecciónala o prueba la curva π al instante.
            </p>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' }}>
              <button
                id="btnOverlayUpload"
                type="button"
                className="macos-btn is-accent"
                onClick={() => document.getElementById('imageUpload')?.click()}
              >
                Seleccionar imagen…
              </button>
              <button
                type="button"
                className="macos-btn"
                onClick={onStartParametricPi}
              >
                Probar Simulación π
              </button>
            </div>
          </div>
        )}

        {snapshot.isGenerating && (
          <div
            id="loadingOverlay"
            className="stage-overlay workspace-loading-state"
            style={{ backgroundColor: canvasBg }}
          >
            <div className="spinner-ring" aria-hidden="true" />
            <p className="overlay-title">{snapshot.loadingMessage}</p>
          </div>
        )}

        {showMaskTools && (
          <div id="maskEyedropperPill" className="mask-tools-pill macos-hud-pill">
            <span>Clic para quitar fondo · Arrastra para mover</span>
            <div className="btn-row-auto">
              {snapshot.pickedSeedsCount > 0 && (
                <>
                  <button
                    id="btnUndoPickedBg"
                    type="button"
                    className="macos-btn macos-btn-xs"
                    onClick={onUndoBgSeed}
                  >
                    {snapshot.pickedSeedsCount > 1
                      ? `Deshacer (${snapshot.pickedSeedsCount})`
                      : 'Deshacer'}
                  </button>
                  <button
                    id="btnStageClearBg"
                    type="button"
                    className="macos-btn macos-btn-xs"
                    onClick={onClearBgSeeds}
                  >
                    Limpiar
                  </button>
                </>
              )}
              <button
                id="btnPeekOriginal"
                type="button"
                className={`macos-btn macos-btn-xs ${snapshot.compareOriginal ? 'is-active' : ''}`}
                onClick={onToggleCompareOriginal}
                onPointerDown={(e) => {
                  if (e.shiftKey) {
                    e.preventDefault();
                    onCompareOriginalChange(true);
                  }
                }}
              >
                {snapshot.compareOriginal ? 'Vista individual' : 'Comparar lado a lado'}
              </button>
            </div>
          </div>
        )}

        {showOriginCornerPip && (
          <div className={`workspace-origin-pip ${showOriginPip ? '' : 'is-collapsed'}`}>
            <div className="origin-pip-head">
              <span className="origin-pip-label">Original</span>
              <button
                type="button"
                className="origin-pip-toggle"
                title={showOriginPip ? 'Minimizar miniatura' : 'Mostrar imagen original'}
                aria-label={showOriginPip ? 'Minimizar miniatura' : 'Mostrar imagen original'}
                onClick={() => setShowOriginPip((v) => !v)}
              >
                {showOriginPip ? '−' : '+'}
              </button>
            </div>
            {showOriginPip && (
              <div className="origin-pip-frame">
                <img
                  src={snapshot.sourceThumbUrl}
                  alt={`Original: ${snapshot.imageName}`}
                  draggable={false}
                />
              </div>
            )}
          </div>
        )}

        <div className="workspace-zoom-hud" aria-label="Controles de zoom del área de trabajo">
          <button
            type="button"
            className="zoom-hud-btn"
            title="Alejar"
            aria-label="Alejar"
            onClick={() => stepZoom(1 / 1.25)}
          >
            −
          </button>
          <button
            type="button"
            className="zoom-hud-readout"
            title="Restablecer vista (100%)"
            onClick={resetViewport}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            className="zoom-hud-btn"
            title="Acercar"
            aria-label="Acercar"
            onClick={() => stepZoom(1.25)}
          >
            +
          </button>
          {(Math.abs(zoom - 1) > 0.01 || Math.hypot(pan.x, pan.y) > 2) && (
            <button
              type="button"
              className="zoom-hud-reset"
              title="Centrar en pantalla"
              onClick={resetViewport}
            >
              Centrar
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
