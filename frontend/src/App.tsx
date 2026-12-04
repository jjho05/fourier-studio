import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CanvasStage } from './components/CanvasStage';
import { ConfirmReplaceModal, type PendingSourceAction } from './components/ConfirmReplaceModal';
import { SidebarControls } from './components/SidebarControls';
import { TransportBar } from './components/TransportBar';
import { FourierStudioEngine } from './engine/studioEngine';
import type {
  ResolvedTheme,
  StageTab,
  StudioConfig,
  StudioStatusSnapshot,
  ThemePreference,
  VideoFormat,
} from './types/fourier';

const INITIAL_CONFIG: StudioConfig = {
  bgMode: 'auto',
  bgTol: 36,
  renderMode: 'vectors_only',
  strokeColorPref: 'auto',
  strokeCustomHex: '#22d3ee',
  canvasBg: '#000000',
  traceMode: 'single',
  bridgeStyle: 'hidden',
  revealMode: 'progressive',
  smoothLevel: 25,
  edgeDetail: 58,
  maxArms: 12,
  harmonicsPct: 82,
  strokeWidth: 16,
  fillAlpha: 92,
  circleAlpha: 84,
  speed: 10,
  soundEnabled: true,
  soundPreset: 'tiktok_crystal',
  soundVol: 70,
  showFormula: true,
  showRefGhost: false,
};

function resolveTheme(pref: ThemePreference): ResolvedTheme {
  if (pref === 'light' || pref === 'dark') return pref;
  const sysDark =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  return sysDark ? 'dark' : 'light';
}

function summarizeUrlLabel(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('data:image/')) return 'Imagen embebida (Data URL)';
  try {
    const u = new URL(trimmed);
    const tail = u.pathname.split('/').filter(Boolean).pop();
    return tail ? `${u.hostname}/…/${tail.slice(0, 22)}` : u.hostname;
  } catch {
    return trimmed.slice(0, 32);
  }
}

export const App: React.FC = () => {
  const [config, setConfig] = useState<StudioConfig>(INITIAL_CONFIG);
  const [videoFormat, setVideoFormat] = useState<VideoFormat>('mp4');
  const [pendingAction, setPendingAction] = useState<PendingSourceAction | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [themePref, setThemePref] = useState<ThemePreference>(() => {
    try {
      const saved = localStorage.getItem('fourierStudioTheme');
      if (saved === 'light' || saved === 'dark' || saved === 'auto') return saved;
    } catch {
      // ignore storage errors
    }
    return 'auto';
  });

  const engineRef = useRef<FourierStudioEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new FourierStudioEngine(INITIAL_CONFIG);
  }
  const engine = engineRef.current;

  const [snapshot, setSnapshot] = useState<StudioStatusSnapshot>(() => engine.getSnapshot());

  useEffect(() => {
    const unsub = engine.subscribe((snap) => {
      setSnapshot(snap);
      setConfig(engine.getConfig());
    });
    return () => {
      unsub();
      engine.unmount();
    };
  }, [engine]);

  // Tema Auto / Claro / Oscuro
  useEffect(() => {
    const apply = () => {
      document.documentElement.setAttribute('data-theme', resolveTheme(themePref));
    };
    apply();
    try {
      localStorage.setItem('fourierStudioTheme', themePref);
    } catch {
      // ignore
    }
    if (themePref === 'auto' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => apply();
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    return undefined;
  }, [themePref]);

  const runGuardedSourceAction = useCallback(
    (kind: PendingSourceAction['kind'], label: string, execute: () => Promise<void> | void) => {
      const liveSnap = engine.getSnapshot();
      if (liveSnap.isRecording || liveSnap.isGenerating || modalBusy) {
        engine.reportNotice('Espera a que termine o cancela la operación actual antes de cambiar de imagen.', true);
        return;
      }
      if (liveSnap.hasGenerated && !liveSnap.hasExportedCurrent) {
        setPendingAction({ kind, label, execute });
        return;
      }
      void execute();
    },
    [engine, modalBusy],
  );

  // Avisar al intentar cerrar o recargar si hay una simulación generada sin guardar
  useEffect(() => {
    if (!snapshot.hasGenerated || snapshot.hasExportedCurrent) return undefined;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [snapshot.hasGenerated, snapshot.hasExportedCurrent]);

  // Pegar imagen o URL directo desde Cmd/Ctrl+V
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (pendingAction || modalBusy) return;
      const items = e.clipboardData?.items;
      if (items) {
        for (const item of Array.from(items)) {
          if (item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file) {
              e.preventDefault();
              runGuardedSourceAction(
                'replace',
                file.name || 'Imagen del portapapeles',
                () => engine.loadFromClipboardBlob(file),
              );
              return;
            }
          }
        }
      }
      const txt = e.clipboardData?.getData('text')?.trim();
      const activeEl = document.activeElement as HTMLElement | null;
      if (txt && /^(https?:\/\/|data:image\/)/i.test(txt) && activeEl?.id !== 'txtImageUrl') {
        e.preventDefault();
        runGuardedSourceAction('replace', summarizeUrlLabel(txt), () => engine.loadFromUrl(txt));
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [engine, modalBusy, pendingAction, runGuardedSourceAction]);

  const handleUpdateConfig = useCallback(
    (partial: Partial<StudioConfig>) => {
      setConfig((prev) => ({ ...prev, ...partial }));
      engine.updateConfig(partial);
    },
    [engine],
  );

  const handleMountCanvas = useCallback(
    (canvas: HTMLCanvasElement | null, host: HTMLElement | null) => {
      engine.mountCanvas(canvas, host);
    },
    [engine],
  );

  const handlePasteButtonClick = useCallback(async () => {
    if (snapshot.isRecording || snapshot.isGenerating) {
      engine.reportNotice('Espera a que termine o cancela la operación actual.', true);
      return;
    }
    if (!navigator.clipboard || !navigator.clipboard.read) {
      engine.reportNotice(
        'Acceso al portapapeles restringido por el navegador. Presiona Cmd/Ctrl + V sobre la ventana.',
        true,
      );
      return;
    }
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          runGuardedSourceAction('replace', 'Imagen del portapapeles', () =>
            engine.loadFromClipboardBlob(blob),
          );
          return;
        }
      }
      if (navigator.clipboard.readText) {
        const clipText = (await navigator.clipboard.readText()).trim();
        if (/^(https?:\/\/|data:image\/)/i.test(clipText)) {
          runGuardedSourceAction('replace', summarizeUrlLabel(clipText), () =>
            engine.loadFromUrl(clipText),
          );
          return;
        }
      }
      engine.reportNotice('No se encontró ninguna imagen ni enlace válido en el portapapeles.', true);
    } catch {
      engine.reportNotice(
        'El navegador no permitió leer el portapapeles con el botón. Presiona Cmd/Ctrl + V directo.',
        true,
      );
    }
  }, [engine, runGuardedSourceAction, snapshot.isGenerating, snapshot.isRecording]);

  const handleJumpPreview = useCallback(() => {
    engine.setViewTab('mask');
    document.getElementById('canvasFrame')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [engine]);

  const handleConfirmDiscard = useCallback(async () => {
    if (!pendingAction) return;
    const action = pendingAction;
    setPendingAction(null);
    await action.execute();
  }, [pendingAction]);

  const handleConfirmSavePng = useCallback(async () => {
    if (!pendingAction) return;
    const action = pendingAction;
    setModalBusy(true);
    try {
      const saved = await engine.exportPng();
      if (saved) {
        setPendingAction(null);
        await action.execute();
      }
    } finally {
      setModalBusy(false);
    }
  }, [engine, pendingAction]);

  const handleConfirmExportVideo = useCallback(() => {
    setPendingAction(null);
    void engine.startOrAbortVideoExport(videoFormat);
  }, [engine, videoFormat]);

  return (
    <div className="studio-shell">
      <SidebarControls
        config={config}
        snapshot={snapshot}
        themePref={themePref}
        onThemeChange={setThemePref}
        onUpdateConfig={handleUpdateConfig}
        onLoadFile={(f) => runGuardedSourceAction('replace', f.name, () => engine.loadFromFile(f))}
        onLoadUrl={(u) => {
          const trimmed = u.trim();
          if (!trimmed) {
            engine.reportNotice('Pega un enlace de imagen válido antes de cargar.', true);
            return;
          }
          runGuardedSourceAction('replace', summarizeUrlLabel(trimmed), () => engine.loadFromUrl(trimmed));
        }}
        onLoadParametric={() =>
          runGuardedSourceAction('replace', 'Curva paramétrica π', () => engine.loadParametricTest())
        }
        onClearSource={() =>
          runGuardedSourceAction('clear', snapshot.imageName, () => engine.clearSource())
        }
        onPasteClipboardClick={() => void handlePasteButtonClick()}
        onClearPickedBg={() => engine.clearAllBgSeeds()}
        onJumpPreview={handleJumpPreview}
        onGenerate={() => void engine.generateSimulation(true)}
        onToggleSound={() => engine.toggleSound()}
        onTestSound={() => engine.testSoundPreset()}
      />

      <main className="stage-column">
        <CanvasStage
          snapshot={snapshot}
          canvasBg={config.canvasBg}
          onMountCanvas={handleMountCanvas}
          onAspectChange={(aspect) => engine.setAspect(aspect)}
          onViewTabChange={(t: StageTab) => engine.setViewTab(t)}
          onCanvasClick={(x, y) => engine.handleCanvasClick(x, y)}
          onUndoBgSeed={() => engine.undoLastBgSeed()}
          onClearBgSeeds={() => engine.clearAllBgSeeds()}
          onCompareOriginalChange={(active) => engine.setCompareOriginal(active)}
          onGenerateClick={() => void engine.generateSimulation(true)}
          onOverlayTestClick={() =>
            runGuardedSourceAction('replace', 'Curva paramétrica π', () => engine.loadParametricTest())
          }
        />

        <TransportBar
          engine={engine}
          snapshot={snapshot}
          soundEnabled={config.soundEnabled}
          videoFormat={videoFormat}
          onVideoFormatChange={setVideoFormat}
          onExportPng={() => void engine.exportPng()}
          onExportVideo={() => void engine.startOrAbortVideoExport(videoFormat)}
        />
      </main>

      <ConfirmReplaceModal
        pending={pendingAction}
        currentImageName={snapshot.imageName}
        videoFormat={videoFormat}
        isBusy={modalBusy}
        onCancel={() => setPendingAction(null)}
        onDiscardAndContinue={() => void handleConfirmDiscard()}
        onSavePngAndContinue={() => void handleConfirmSavePng()}
        onExportVideoInstead={handleConfirmExportVideo}
      />
    </div>
  );
};

export default App;
