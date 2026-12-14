import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CanvasStage } from './components/CanvasStage';
import { SidebarControls } from './components/SidebarControls';
import { TransportBar } from './components/TransportBar';
import { extractDroppedImageFromDataTransfer } from './engine/imageLoader';
import { FourierStudioEngine } from './engine/studioEngine';
import type {
  CanvasAspect,
  ResolvedTheme,
  StageTab,
  StudioConfig,
  StudioStatusSnapshot,
  ThemePreference,
  VideoFormat,
} from './types/fourier';

const STROKE_BLUE_DARK = '#4db2ff';
const STROKE_BLUE_LIGHT = '#268ef5';

function resolveTheme(pref: ThemePreference): ResolvedTheme {
  if (pref === 'light' || pref === 'dark') return pref;
  const sysDark =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  return sysDark ? 'dark' : 'light';
}

function getInitialThemePref(): ThemePreference {
  try {
    const saved = localStorage.getItem('fourierStudioTheme');
    if (saved === 'light' || saved === 'dark' || saved === 'auto') return saved;
  } catch {
    // ignore storage errors
  }
  return 'auto';
}

function buildInitialConfig(theme: ResolvedTheme): StudioConfig {
  const isLight = theme === 'light';
  return {
    bgMode: 'auto',
    bgTol: 36,
    renderMode: 'vectors_only',
    strokeColorPref: 'auto',
    strokeCustomHex: isLight ? STROKE_BLUE_LIGHT : STROKE_BLUE_DARK,
    canvasBg: isLight ? '#f4f6fa' : '#000000',
    canvasBgPref: 'auto',
    canvasBgCustomHex: isLight ? '#e2e8f0' : '#0f172a',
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
    topText: '',
    watermark: '',
    loopPlayback: true,
    waveSignal: 'square',
    waveLayout: 'grid_iterations',
    waveMaxHarmonics: 25,
    waveAutoIterate: true,
    waveShowComponents: true,
  };
}

export const App: React.FC = () => {
  const [themePref, setThemePref] = useState<ThemePreference>(getInitialThemePref);
  const [videoFormat, setVideoFormat] = useState<VideoFormat>('mp4');
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const engineRef = useRef<FourierStudioEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new FourierStudioEngine(buildInitialConfig(resolveTheme(themePref)));
  }
  const engine = engineRef.current;

  const [config, setConfig] = useState<StudioConfig>(() => engine.getConfig());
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

  // Sincronizar tema Auto / Claro / Oscuro sin pisar el color de contorno elegido por el usuario
  useEffect(() => {
    const apply = () => {
      const resolved = resolveTheme(themePref);
      document.documentElement.setAttribute('data-theme', resolved);
      const cur = engine.getConfig();
      if (cur.canvasBgPref === 'auto') {
        const targetBg = resolved === 'light' ? '#f4f6fa' : '#000000';
        if (cur.canvasBg !== targetBg) {
          engine.updateConfig({ canvasBg: targetBg });
        }
      }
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
  }, [engine, themePref]);

  const executeDirectSourceAction = useCallback(
    (execute: () => Promise<void> | void) => {
      const liveSnap = engine.getSnapshot();
      if (liveSnap.isRecording || liveSnap.isGenerating) {
        engine.reportNotice('Espera a que termine la operación actual antes de cambiar de imagen.', true);
        return;
      }
      void execute();
    },
    [engine],
  );

  // Pegar imagen o URL directo desde Cmd/Ctrl+V sin diálogos intermedios
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (items) {
        for (const item of Array.from(items)) {
          if (item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file) {
              e.preventDefault();
              executeDirectSourceAction(() => engine.loadFromClipboardBlob(file));
              return;
            }
          }
        }
      }
      const txt = e.clipboardData?.getData('text')?.trim();
      const activeEl = document.activeElement as HTMLElement | null;
      if (txt && /^(https?:\/\/|data:image\/)/i.test(txt) && activeEl?.id !== 'txtImageUrl') {
        e.preventDefault();
        executeDirectSourceAction(() => engine.loadFromUrl(txt));
      }
    };
    window.addEventListener('paste', onPaste);

    let dragCounter = 0;
    const onDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer) return;
      e.preventDefault();
      dragCounter++;
      setIsDraggingFile(true);
    };
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setIsDraggingFile(true);
    };
    const onDragLeave = (e: DragEvent) => {
      e.preventDefault();
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0 || e.relatedTarget === null) {
        dragCounter = 0;
        setIsDraggingFile(false);
      }
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      dragCounter = 0;
      setIsDraggingFile(false);
      const { file, url } = extractDroppedImageFromDataTransfer(e.dataTransfer);
      if (file) {
        executeDirectSourceAction(() => engine.loadFromFile(file));
        return;
      }
      if (url) {
        executeDirectSourceAction(() => engine.loadFromUrl(url));
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);

    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [engine, executeDirectSourceAction]);

  const handleUpdateConfig = useCallback(
    (partial: Partial<StudioConfig>) => {
      let nextPartial = partial;
      if (partial.canvasBgPref === 'auto' && !partial.canvasBg) {
        const autoHex = resolveTheme(themePref) === 'light' ? '#f4f6fa' : '#000000';
        nextPartial = { ...partial, canvasBg: autoHex };
      }
      setConfig((prev) => ({ ...prev, ...nextPartial }));
      engine.updateConfig(nextPartial);
    },
    [engine, themePref],
  );

  const handleMountCanvas = useCallback(
    (canvas: HTMLCanvasElement | null, host: HTMLElement | null) => {
      engine.mountCanvas(canvas, host);
    },
    [engine],
  );

  const handlePasteButtonClick = useCallback(async () => {
    if (snapshot.isRecording || snapshot.isGenerating) {
      engine.reportNotice('Espera a que termine la operación actual.', true);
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
          executeDirectSourceAction(() => engine.loadFromClipboardBlob(blob));
          return;
        }
      }
      if (navigator.clipboard.readText) {
        const clipText = (await navigator.clipboard.readText()).trim();
        if (/^(https?:\/\/|data:image\/)/i.test(clipText)) {
          executeDirectSourceAction(() => engine.loadFromUrl(clipText));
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
  }, [engine, executeDirectSourceAction, snapshot.isGenerating, snapshot.isRecording]);

  return (
    <div className="studio-shell">
      {isDraggingFile && (
        <div className="global-drop-overlay" aria-hidden="true">
          <div className="global-drop-box">
            <strong>Suelta tu imagen aquí</strong>
            <span>PNG, JPG, WebP, SVG o imagen arrastrada desde el navegador</span>
          </div>
        </div>
      )}
      <SidebarControls
        config={config}
        snapshot={snapshot}
        themePref={themePref}
        onThemeChange={setThemePref}
        onUpdateConfig={handleUpdateConfig}
        onLoadFile={(f) => executeDirectSourceAction(() => engine.loadFromFile(f))}
        onLoadUrl={(u) => {
          const trimmed = u.trim();
          if (!trimmed) {
            engine.reportNotice('Pega un enlace de imagen válido antes de cargar.', true);
            return;
          }
          executeDirectSourceAction(() => engine.loadFromUrl(trimmed));
        }}
        onClearSource={() => executeDirectSourceAction(() => engine.clearSource())}
        onPasteClipboardClick={() => void handlePasteButtonClick()}
        onClearPickedBg={() => engine.clearAllBgSeeds()}
        onGenerate={() => void engine.generateSimulation(true)}
        onTestSound={() => engine.testSoundPreset()}
      />

      <main className="stage-column">
        <CanvasStage
          snapshot={snapshot}
          canvasBg={config.canvasBg}
          onMountCanvas={handleMountCanvas}
          onViewTabChange={(t: StageTab) => engine.setViewTab(t)}
          onAspectChange={(asp: CanvasAspect) => engine.setAspect(asp)}
          onCanvasClick={(x, y) => engine.handleCanvasClick(x, y)}
          onUndoBgSeed={() => engine.undoLastBgSeed()}
          onClearBgSeeds={() => engine.clearAllBgSeeds()}
          onCompareOriginalChange={(active) => engine.setCompareOriginal(active)}
          onToggleCompareOriginal={() => engine.toggleCompareOriginal()}
          onStartParametricPi={() => executeDirectSourceAction(() => engine.loadParametricTest())}
          onReturnManualMode={() => engine.returnToManualImageMode()}
        />

        <TransportBar
          engine={engine}
          snapshot={snapshot}
          soundEnabled={config.soundEnabled}
          loopPlayback={config.loopPlayback}
          videoFormat={videoFormat}
          onVideoFormatChange={setVideoFormat}
          onExportPng={() => void engine.exportPng()}
          onExportVideo={() => void engine.startOrAbortVideoExport(videoFormat)}
        />
      </main>
    </div>
  );
};

export default App;
