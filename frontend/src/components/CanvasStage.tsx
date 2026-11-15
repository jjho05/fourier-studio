import React, { useEffect, useRef } from 'react';
import type { CanvasAspect, StageTab, StudioStatusSnapshot } from '../types/fourier';

interface CanvasStageProps {
  snapshot: StudioStatusSnapshot;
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

function getAspectCssVars(aspect: CanvasAspect): React.CSSProperties {
  if (aspect === '16:9') return { '--frame-w': 16, '--frame-h': 9 } as React.CSSProperties;
  if (aspect === '1:1') return { '--frame-w': 1, '--frame-h': 1 } as React.CSSProperties;
  return { '--frame-w': 9, '--frame-h': 16 } as React.CSSProperties;
}

export const CanvasStage: React.FC<CanvasStageProps> = ({
  snapshot,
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

  useEffect(() => {
    onMountCanvas(canvasRef.current, hostRef.current);
    return () => onMountCanvas(null, null);
  }, [onMountCanvas]);

  const isBusy = snapshot.isGenerating || snapshot.isRecording;
  const showMaskTools =
    snapshot.hasImage && snapshot.activeViewTab === 'mask' && !isBusy;

  return (
    <div className="stage-main">
      <header className="stage-topbar">
        <div className="stage-topbar-left">
          <div className="view-tabs" role="tablist" aria-label="Vistas del lienzo">
            {[
              { id: 'original', label: 'Original' },
              { id: 'mask', label: 'Vista previa y fondo' },
              { id: 'simulation', label: 'Simulación Fourier' },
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
                      ? 'Primero pulsa Generar Simulación'
                      : undefined
                  }
                  aria-selected={snapshot.activeViewTab === tab.id}
                  className={`view-tab ${snapshot.activeViewTab === tab.id ? 'active' : ''}`}
                  onClick={() => onViewTabChange(tab.id as StageTab)}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div id="aspectGroup" className="aspect-pill-group" role="group" aria-label="Formato del lienzo">
            <span className="aspect-group-label">Formato:</span>
            {ASPECT_OPTIONS.map((asp) => (
              <button
                key={asp}
                type="button"
                data-aspect={asp}
                disabled={isBusy}
                aria-pressed={snapshot.canvasAspect === asp}
                className={`aspect-btn ${snapshot.canvasAspect === asp ? 'active' : ''}`}
                onClick={() => onAspectChange(asp)}
              >
                {asp}
              </button>
            ))}
          </div>
        </div>

        <div className="stage-stats-row">
          <span id="statsInfo" className="stat-pill">
            {snapshot.statsInfo}
          </span>
          {snapshot.hasGenerated && (
            <span className="stat-pill">
              Motor: <strong>{snapshot.computeSource === 'c_native' ? 'C Nativo' : 'JS Local'}</strong> · Máscara:{' '}
              <strong>Algorítmica</strong>
            </span>
          )}
        </div>
      </header>

      {snapshot.readyToGenerate && !isBusy && (
        <div id="readyBanner" className="ready-banner">
          <div className="ready-banner-text">
            <strong id="readyBannerTitle">{snapshot.imageName} · Lista para vectorizar</strong>
            <span id="readyBannerSub">
              Ajusta color/grosor o quita fondo haciendo clic en la vista previa; luego genera la simulación.
            </span>
          </div>
          <button
            id="btnStageGenerate"
            type="button"
            className="btn btn-primary ready-banner-btn"
            onClick={onGenerateClick}
          >
            Generar Simulación
          </button>
        </div>
      )}

      {snapshot.hasGenerated && snapshot.needsRegenerate && !isBusy && (
        <div id="staleBanner" className="ready-banner is-stale">
          <div className="ready-banner-text">
            <strong>Ajustes modificados sin aplicar</strong>
            <span>
              La simulación en pantalla usa los parámetros anteriores; pulsa regenerar para actualizar epiciclos.
            </span>
          </div>
          <button
            id="btnStageRegenerate"
            type="button"
            className="btn btn-tiktok ready-banner-btn"
            onClick={onGenerateClick}
          >
            Regenerar ahora
          </button>
        </div>
      )}

      <div ref={hostRef} className="stage-viewport">
        <div id="canvasFrame" className="canvas-frame" style={getAspectCssVars(snapshot.canvasAspect)}>
          <canvas
            ref={canvasRef}
            id="fourierCanvas"
            className={showMaskTools ? 'is-eyedropper' : ''}
            onClick={(e) => onCanvasClick(e.clientX, e.clientY)}
          />

          {!snapshot.hasImage && (
            <div id="emptyOverlay" className="stage-overlay">
              <h2 className="overlay-title">Sube una imagen o URL para vectorizar</h2>
              <p className="overlay-desc">
                El sistema recorta el fondo automáticamente, vectoriza contornos y
                calcula epiciclos Fourier 2D en tiempo real.
              </p>
              <button
                id="btnOverlayCurve"
                type="button"
                className="btn btn-primary"
                onClick={onOverlayTestClick}
              >
                Probar con Curva π Interactiva
              </button>
            </div>
          )}

          {snapshot.isGenerating && (
            <div id="loadingOverlay" className="stage-overlay">
              <div className="spinner-ring" aria-hidden="true" />
              <p className="overlay-title">{snapshot.loadingMessage}</p>
            </div>
          )}

          {showMaskTools && (
            <div id="maskEyedropperPill" className="mask-tools-pill">
              <span>Clic en la figura/fondo para quitar ese color</span>
              <div className="btn-row-auto">
                {snapshot.pickedSeedsCount > 0 && (
                  <>
                    <button
                      id="btnUndoPickedBg"
                      type="button"
                      className="btn btn-compact"
                      onClick={onUndoBgSeed}
                    >
                      {snapshot.pickedSeedsCount > 1
                        ? `Deshacer (${snapshot.pickedSeedsCount})`
                        : 'Deshacer'}
                    </button>
                    <button
                      id="btnStageClearBg"
                      type="button"
                      className="btn btn-compact"
                      onClick={onClearBgSeeds}
                    >
                      Limpiar
                    </button>
                  </>
                )}
                <button
                  id="btnPeekOriginal"
                  type="button"
                  className="btn btn-compact"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    onCompareOriginalChange(true);
                  }}
                  onPointerUp={() => onCompareOriginalChange(false)}
                  onPointerLeave={() => onCompareOriginalChange(false)}
                  onPointerCancel={() => onCompareOriginalChange(false)}
                >
                  Comparar
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
