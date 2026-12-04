#!/usr/bin/env bash
# ==============================================================================
# Lanzador rápido de Fourier Studio para Ubuntu / Linux
# Uso:
#   ./Abrir_FourierStudio.sh           -> Arranca al instante (instala/compila solo si falta algo)
#   ./Abrir_FourierStudio.sh --build   -> Recompila también el frontend (index.html) antes de abrir
# ==============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
cd "$ROOT_DIR"

GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

info()  { echo -e "${BLUE}[Fourier Studio]${NC} $*"; }
ok()    { echo -e "${GREEN}[OK]${NC} $*"; }
warn()  { echo -e "${YELLOW}[Aviso]${NC} $*"; }
fail()  { echo -e "${RED}[Error]${NC} $*" >&2; exit 1; }

REBUILD_UI=false
if [[ "${1:-}" == "--build" || "${1:-}" == "-b" ]]; then
  REBUILD_UI=true
fi

# 1. Verificar Python 3 y compilador C (gcc/clang)
command -v python3 >/dev/null 2>&1 || fail "No se encontró python3. Instálalo con: sudo apt update && sudo apt install -y python3 python3-venv"

# 2. Compilar núcleo nativo C99 solo si no existe o cambió el código fuente
SO_FILE="$ROOT_DIR/backend/native/libfourier_core.so"
C_SRC="$ROOT_DIR/c_core/fourier_core.c"
C_HDR="$ROOT_DIR/c_core/fourier_core.h"

if [[ ! -f "$SO_FILE" || "$C_SRC" -nt "$SO_FILE" || "$C_HDR" -nt "$SO_FILE" ]]; then
  info "Compilando núcleo nativo C99 (libfourier_core.so)..."
  if ! command -v gcc >/dev/null 2>&1 && ! command -v clang >/dev/null 2>&1; then
    fail "Falta compilador C (gcc). Instálalo con: sudo apt update && sudo apt install -y build-essential"
  fi
  bash "$ROOT_DIR/c_core/build_native.sh"
  ok "Núcleo C99 compilado."
fi

# 3. Preparar entorno virtual (.venv) solo si hace falta
VENV_PY="$ROOT_DIR/.venv/bin/python"

if [[ ! -x "$VENV_PY" ]] || ! "$VENV_PY" -c "import fastapi, uvicorn, pydantic, numpy, requests" >/dev/null 2>&1; then
  info "Configurando entorno Python (.venv) e instalando dependencias rápidas..."
  if command -v uv >/dev/null 2>&1; then
    [[ -x "$VENV_PY" ]] || uv venv "$ROOT_DIR/.venv"
    uv pip install --python "$VENV_PY" fastapi "uvicorn[standard]" pydantic numpy requests
  else
    [[ -x "$VENV_PY" ]] || python3 -m venv "$ROOT_DIR/.venv"
    "$ROOT_DIR/.venv/bin/pip" install --upgrade pip -q
    "$ROOT_DIR/.venv/bin/pip" install fastapi "uvicorn[standard]" pydantic numpy requests
  fi
  ok "Dependencias de servidor listas."
fi

# 4. Recompilar interfaz web si no existe index.html o si se pasó --build
if [[ "$REBUILD_UI" == true || ! -f "$ROOT_DIR/index.html" ]]; then
  info "Compilando interfaz web (React + Vite)..."
  command -v npm >/dev/null 2>&1 || fail "No se encontró npm para compilar frontend."
  (
    cd "$ROOT_DIR/frontend"
    [[ -d node_modules ]] || npm install --no-audit --no-fund
    npm run build
  )
  ok "Interfaz web actualizada en index.html."
fi

# 5. Lanzar servidor híbrido y abrir navegador
info "Arrancando servidor híbrido (FastAPI + C99)... Presiona Ctrl+C para detenerlo."
exec "$VENV_PY" "$ROOT_DIR/iniciar.py"
