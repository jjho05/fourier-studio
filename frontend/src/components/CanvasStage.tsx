import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { CanvasAspect, CanvasBgMode, StageTab, StudioStatusSnapshot } from '../types/fourier';

interface CanvasStageProps {
  snapshot: StudioStatusSnapshot;
  canvasBg: CanvasBgMode;
  onMountCanvas: (canvas: HTMLCanvasElement | null, host: HTMLElement | null) => void;
  onAspectChange: (aspect: CanvasAspect) => void;
  onViewTabChange: (tab: StageTab) => void;
  onCanvasClick: (clientX: number, clientY: number) => void;
  onUndoBgSeed: () => void;
  onClearBgSeeds: () => void;
  onCompareOriginalChange: (active: boolean) => void;
  onGenerateClick: () => void;
  onOverlayTestClick: () => void;
}

const ASPECT_OPTIONS: ReadonlyArray<CanvasAspect> = ['9:16', '1:1', '16:9'];
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 6.0;

function getAspectCssVars(aspect: CanvasAspect): React.CSSProperties {
  if (aspect === '16:9') return { '--frame-w': 16, '--frame-h': 9 } as React.CSSProperties;
  if (aspect === '1:1') return { '--frame-w': 1, '--frame-h': 1 } as React.CSSProperties;
  return { '--frame-w': 9, '--frame-h': 16 } as React.CSSProperties;
}

export const CanvasStage: React.FC<CanvasStageProps> = ({
  snapshot,
  canvasBg,
  onMountCanvas,
  onAspectChange,
  onViewTabChange,
  onCanvasClick,
  onUndoBgSeed,
  onClearBgSeeds,
  onCompareOriginalChange,
  onGenerateClick,
  onOverlayTestClick,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);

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

  // Resetear encuadre al cambiar proporción
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [snapshot.canvasAspect]);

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

  // Zoom suave anclado a la posición del cursor (rueda o pinch en trackpad)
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
  const showMaskTools = snapshot.hasImage && snapshot.activeViewTab === 'mask' && !isBusy;
  const isLightWorkspace = canvasBg === '#ffffff' || canvasBg === '#f4f6fa';

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('.mask-tools-pill') || target.closest('.workspace-zoom-hud')) {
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
    '--ws-dot': isLightWorkspace ? 'rgba(15, 23, 42, 0.09)' : 'rgba(255, 255, 255, 0.075)',
    '--ws-mark': isLightWorkspace ? 'rgba(15, 23, 42, 0.22)' : 'rgba(255, 255, 255, 0.18)',
    backgroundSize: `${gridSize}px ${gridSize}px`,
    backgroundPosition: `calc(50% + ${pan.x.toFixed(1)}px) calc(50% + ${pan.y.toFixed(1)}px)`,
  } as React.CSSProperties;

  return (
    <div className="stage-main">
      {/* Barra superior minimalista de una sola fila */}
      <header className="stage-topbar macos-stage-bar">
        <div className="stage-topbar-left">
          <div className="macos-seg" role="tablist" aria-label="Vistas del área de trabajo">
            {[
              { id: 'original', label: 'Original' },
              { id: 'mask', label: 'Recorte' },
              { id: 'simulation', label: 'Simulación' },
            ].map((tab) => {
              const tabDisabled =
                isBusy ||
                !snapshot.hasImage ||
                (tab.id === 'simulation' && !snapshot.hasGenerated);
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
                  aria-selected={snapshot.activeViewTab === tab.id}
                  className={`macos-seg-btn view-tab ${snapshot.activeViewTab === tab.id ? 'is-active active' : ''}`}
                  onClick={() => onViewTabChange(tab.id as StageTab)}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div id="aspectGroup" className="macos-seg" role="group" aria-label="Proporción de exportación">
            {ASPECT_OPTIONS.map((asp) => (
              <button
                key={asp}
                type="button"
                data-aspect={asp}
                disabled={isBusy}
                aria-pressed={snapshot.canvasAspect === asp}
                className={`macos-seg-btn aspect-btn ${snapshot.canvasAspect === asp ? 'is-active active' : ''}`}
                onClick={() => onAspectChange(asp)}
              >
                {asp}
              </button>
            ))}
          </div>
        </div>

        <div className="stage-stats-row">
          <span id="statsInfo" className="macos-stage-telemetry">
            {snapshot.statsInfo}
          </span>
        </div>
      </header>

      {snapshot.readyToGenerate && !isBusy && (
        <div id="readyBanner" className="macos-floating-banner">
          <div className="ready-banner-text">
            <strong id="readyBannerTitle">{snapshot.imageName} lista para trazar</strong>
            <span id="readyBannerSub">
              Haz clic sobre el fondo si deseas limpiar más zonas o inicia el cálculo.
            </span>
          </div>
          <button
            id="btnStageGenerate"
            type="button"
            className="macos-btn is-accent"
            onClick={onGenerateClick}
          >
            Generar simulación
          </button>
        </div>
      )}

      {snapshot.hasGenerated && snapshot.needsRegenerate && !isBusy && (
        <div id="staleBanner" className="macos-floating-banner is-stale">
          <div className="ready-banner-text">
            <strong>Parámetros modificados</strong>
            <span>Actualiza la simulación para aplicar los nuevos ajustes.</span>
          </div>
          <button
            id="btnStageRegenerate"
            type="button"
            className="macos-btn is-accent"
            onClick={onGenerateClick}
          >
            Actualizar
          </button>
        </div>
      )}

      {/* Área de trabajo continua con Zoom y Pan */}
      <div
        ref={hostRef}
        className={`stage-viewport workspace-canvas-area ${isPanning ? 'is-panning' : ''} ${
          showMaskTools && !isPanning ? 'is-eyedropper-ready' : ''
        }`}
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
            ...getAspectCssVars(snapshot.canvasAspect),
            transform: `translate3d(${pan.x.toFixed(1)}px, ${pan.y.toFixed(1)}px, 0) scale(${zoom.toFixed(4)})`,
          }}
        >
          {/* Guías de esquina sutiles de mesa de trabajo (sin encerrar en un rectángulo) */}
          {snapshot.hasImage && (
            <div className="artboard-corner-guides" aria-hidden="true">
              <span className="corner-mark tl" />
              <span className="corner-mark tr" />
              <span className="corner-mark bl" />
              <span className="corner-mark br" />
            </div>
          )}

          <canvas
            ref={canvasRef}
            id="fourierCanvas"
            className={showMaskTools && !isPanning ? 'is-eyedropper' : ''}
          />
        </div>

        {!snapshot.hasImage && (
          <div id="emptyOverlay" className="stage-overlay workspace-empty-state">
            <h2 className="overlay-title">Espacio de trabajo Fourier</h2>
            <p className="overlay-desc">
              Importa una imagen desde el inspector lateral o prueba la curva demostrativa.
              Puedes usar la rueda del ratón para hacer zoom y arrastrar libremente.
            </p>
            <button
              id="btnOverlayCurve"
              type="button"
              className="macos-btn is-accent"
              onClick={onOverlayTestClick}
            >
              Probar figura π
            </button>
          </div>
        )}

        {snapshot.isGenerating && (
          <div id="loadingOverlay" className="stage-overlay workspace-loading-state">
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
                className="macos-btn macos-btn-xs"
                onPointerDown={(e) => {
                  e.preventDefault();
                  onCompareOriginalChange(true);
                }}
                onPointerUp={() => onCompareOriginalChange(false)}
                onPointerLeave={() => onCompareOriginalChange(false)}
                onPointerCancel={() => onCompareOriginalChange(false)}
              >
                Original
              </button>
            </div>
          </div>
        )}

        {/* Controles flotantes de Zoom y Encuadre (macOS HUD) */}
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
