import React, { useEffect, useRef } from 'react';
import type { VideoFormat } from '../types/fourier';

export interface PendingSourceAction {
  kind: 'replace' | 'clear';
  label: string;
  execute: () => Promise<void> | void;
}

interface ConfirmReplaceModalProps {
  pending: PendingSourceAction | null;
  currentImageName: string;
  videoFormat: VideoFormat;
  isBusy: boolean;
  onCancel: () => void;
  onDiscardAndContinue: () => void;
  onSavePngAndContinue: () => void;
  onExportVideoInstead: () => void;
}

/** Modal de confirmación para evitar perder una simulación generada sin guardar al reemplazar o quitar la imagen. */
export const ConfirmReplaceModal: React.FC<ConfirmReplaceModalProps> = ({
  pending,
  currentImageName,
  videoFormat,
  isBusy,
  onCancel,
  onDiscardAndContinue,
  onSavePngAndContinue,
  onExportVideoInstead,
}) => {
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!pending) return undefined;
    const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const getFocusable = (): HTMLElement[] => {
      if (!dialogRef.current) return [];
      return Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        e.preventDefault();
        onCancel();
        return;
      }
      if (e.key === 'Tab') {
        const focusables = getFocusable();
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || !dialogRef.current?.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !dialogRef.current?.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (prevFocus && document.contains(prevFocus)) {
        prevFocus.focus();
      }
    };
  }, [pending, isBusy, onCancel]);

  if (!pending) return null;

  const isClear = pending.kind === 'clear';
  const title = isClear ? '¿Quitar la simulación actual?' : '¿Reemplazar la simulación actual?';

  return (
    <div
      id="confirmReplaceBackdrop"
      className="confirm-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        id="confirmReplaceDialog"
        className="confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirmReplaceTitle"
        aria-describedby="confirmReplaceDesc"
      >
        <div className="confirm-modal-header">
          <div className="confirm-modal-title-wrap">
            <span className="confirm-modal-badge" aria-hidden="true">
              !
            </span>
            <h2 id="confirmReplaceTitle" className="confirm-modal-title">
              {title}
            </h2>
          </div>
          <button
            id="btnConfirmCloseX"
            type="button"
            className="confirm-close-x"
            aria-label="Cerrar aviso"
            disabled={isBusy}
            onClick={onCancel}
          >
            ×
          </button>
        </div>

        <p id="confirmReplaceDesc" className="confirm-modal-desc">
          Ya generaste la simulación de <strong>{currentImageName}</strong> y aún no has guardado ni PNG ni video.{' '}
          {isClear ? (
            <>Si limpias el lienzo se perderá el resultado actual.</>
          ) : (
            <>
              Si cargas <strong>{pending.label}</strong>, la simulación actual se reemplazará.
            </>
          )}
        </p>

        <div className="confirm-modal-actions">
          <button
            id="btnConfirmSavePng"
            type="button"
            className="btn btn-primary"
            autoFocus
            disabled={isBusy}
            onClick={onSavePngAndContinue}
          >
            {isClear ? 'Guardar PNG y quitar' : 'Guardar PNG y continuar'}
          </button>

          <button
            id="btnConfirmExportVideo"
            type="button"
            className="btn btn-tiktok"
            disabled={isBusy}
            onClick={onExportVideoInstead}
          >
            Exportar {videoFormat.toUpperCase()} antes
          </button>

          <div className="confirm-modal-secondary-row">
            <button
              id="btnConfirmDiscard"
              type="button"
              className="btn btn-danger-ghost"
              disabled={isBusy}
              onClick={onDiscardAndContinue}
            >
              {isClear ? 'Quitar sin guardar' : 'Reemplazar sin guardar'}
            </button>
            <button
              id="btnConfirmCancel"
              type="button"
              className="btn"
              disabled={isBusy}
              onClick={onCancel}
            >
              Cancelar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
