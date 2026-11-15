# Fourier Studio

Prototipo interactivo para convertir imagenes y curvas vectoriales en animaciones dibujadas con series de Fourier (epicirculos), con optimizacion de recorrido en un solo trazo y exportacion de video en alta definicion con audio sincronizado.

---

## Descripcion general

Fourier Studio es una aplicacion web y motor de calculo que descompone cualquier dibujo, logotipo o silueta en circulos giratorios enlazados (epicirculos) en el plano complejo. A medida que los circulos rotan a frecuencias constantes, la punta del ultimo circulo dibuja la figura original con precision matematica.

El proyecto esta disenado para ser accesible, rapido y totalmente explicativo:

- Funciona sin conexion: La aplicacion completa esta empaquetada en un unico archivo (`index.html`) que abre en cualquier navegador web moderno sin requerir servidores, instalaciones ni internet.
- Aceleracion nativa opcional: Incluye un nucleo numerico escrito en C99 (`libfourier_core`) y un servidor en Python con FastAPI para procesar imagenes complejas en menos de un milisegundo.
- Cero redes neuronales: Todo el procesamiento visual y geometrico se realiza mediante algoritmos clasicos y deterministas de vision por computadora.

---

## Caracteristicas principales

- Extraccion limpia de bordes: Quita fondos uniformes por tolerancia de color (o cuentagotas), filtra el ruido y detecta los contornos principales de la imagen de forma automatica.
- Trazo continuo sin cruces (TSP 2-opt): Conecta todos los segmentos del dibujo en una sola trayectoria continua mediante el algoritmo del agente viajero (2-opt), evitando saltos rectos o lineas desordenadas.
- Modo multibrazo: Permite repartir figuras compuestas o con texto entre 2 y 48 brazos independientes que dibujan en paralelo.
- Progresion en 5 etapas didacticas: Muestra la convergencia de la figura en cinco niveles de parecido (20 %, 40 %, 60 %, 80 % y 100 %) con pausas de 1.0 segundo entre cada etapa para observar como los circulos grandes definen la forma general y los pequenos afinan los detalles.
- Formula en tiempo real: Despliega en vivo la ecuacion matematica exacta, el angulo de giro y los armonicos dominantes que componen la figura seleccionada.
- Audio y video 1080p: Genera sonido sintetizado ligado a la velocidad de giro con un acorde al completar el dibujo, y exporta videos en formato .mp4 o .mov a 1080p y 60 cuadros por segundo (en formatos vertical 9:16, cuadrado 1:1 u horizontal 16:9).

---

## Fundamento matematico

Un contorno cerrado de N puntos en el plano cartesiano (x_n, y_n) se representa como una sucesion de numeros complejos:

$$z[n] = x_n + i \cdot y_n \quad (n = 0, 1, \dots, N-1)$$

### 1. Coeficientes de Fourier (FFT Radix-2)
Cada circulo giratorio tiene un radio y una fase inicial determinados por los coeficientes complejos $c_k$:

$$c_k = \frac{1}{N} \sum_{n=0}^{N-1} z[n] \cdot e^{-i \frac{2\pi \cdot k \cdot n}{N}}$$

### 2. Reconstruccion continua del trazo
La posicion del lapiz en cada instante $t$ se obtiene sumando las rotaciones circulares:

$$z(t) \approx \sum_{k=-M}^{M} c_k \cdot e^{i \cdot k \cdot \omega_0 \cdot t}, \quad t \in [0, 2\pi)$$

### 3. Conservacion de energia (Identidad de Parseval)
La energia geometrica total equivale a la suma de los cuadrados de los radios de todos los circulos. Esto permite medir con precision que porcentaje de la forma original se ha reconstruido en cada instante:

$$\text{Energia total} = \sum_{k} |c_k|^2$$

Al ordenar los epicirculos de mayor a menor tamano, una fraccion pequena de armonicos (por ejemplo, el corte de 82 %) recupera mas del 99.9 % de la forma, logrando un error medio menor a 0.05 pixeles en resolucion 1080p.

---

## Como ejecutar el proyecto

### Opcion 1: Uso directo sin instalacion (Recomendado)

Abre directamente el archivo `index.html` en tu navegador favorito (Chrome, Edge, Firefox, Brave o Safari). 

Tambien puedes usar los accesos directos:
- En macOS: Doble clic en `Abrir_FourierStudio.command`
- En Windows: Doble clic en `Abrir_FourierStudio.bat`

No necesitas instalar Node.js, Python ni librerias externas.

---

### Opcion 2: Modo hibrido con acelerador en C99

Si deseas aprovechar el motor nativo en C para calculos ultra rapidos:

1. Instalar dependencias de Python:
```bash
pip install -r requirements.txt
```

2. (Opcional en Linux o si deseas recompilar la libreria nativa en C):
```bash
bash c_core/build_native.sh
```
*Nota: Para macOS Apple Silicon, la libreria precompilada ya viene incluida en `backend/native/libfourier_core.dylib`.*

3. Iniciar el servidor:
```bash
python3 iniciar.py
```
El navegador se abrira automaticamente en `http://127.0.0.1:4190`.

---

## Estructura del repositorio

```text
fourier-studio/
├── Abrir_FourierStudio.command     # Lanzador para macOS
├── Abrir_FourierStudio.bat         # Lanzador para Windows
├── iniciar.py                      # Servidor local hibrido en Python
├── index.html                      # Aplicacion web autonoma completa (~1.87 MB)
├── requirements.txt                # Dependencias de Python
├── LICENSE                         # Licencia de codigo abierto MIT
├── README.md                       # Documentacion tecnica del proyecto
│
├── c_core/                         # Nucleo numerico en C99
│   ├── fourier_core.c              # Algoritmos FFT Radix-2, TSP 2-opt, Chaikin y RDP
│   ├── fourier_core.h              # Encabezados y estructuras
│   └── build_native.sh             # Script de compilacion a libreria compartida
│
├── backend/                        # API local y puente ctypes
│   ├── server.py                   # Rutas de FastAPI
│   ├── native_c.py                 # Enlace con la libreria nativa en C
│   ├── url_fetcher.py              # Descargador seguro de imagenes por enlace
│   └── native/                     # Libreria compartida compilada
│
├── frontend/                       # Codigo fuente de la interfaz (React 19 + TypeScript)
│   ├── package.json
│   ├── vite.config.ts              # Configuracion para empaquetar en un solo archivo HTML
│   ├── src/                        # Componentes de interfaz y motores matematicos
│   └── tests/                      # Pruebas unitarias en Vitest
│
└── tests/                          # Pruebas automatizadas de integracion y backend
    ├── test_c_and_backend.py       # Pruebas de algoritmos C99 y FastAPI (Pytest)
    └── test_e2e_v3.py              # Pruebas de extremo a extremo (Playwright)
```

---

## Desarrollo y compilacion del frontend

Para modificar la interfaz o los motores de TypeScript:

```bash
cd frontend

# Instalar dependencias de desarrollo
npm install

# Iniciar servidor de desarrollo
npm run dev

# Ejecutar pruebas unitarias matematicas
npm test

# Compilar todo en el archivo autonomo ../index.html
npm run build
```

---

## Pruebas automatizadas

El proyecto incluye dos suites de pruebas para garantizar la precision numerica y la estabilidad:

```bash
# Pruebas de backend y modulo C99 (Pytest)
pytest tests/test_c_and_backend.py

# Pruebas matematicas del frontend (Vitest)
cd frontend && npm test
```

---

## Licencia

Este proyecto es software libre distribuido bajo la licencia [MIT](LICENSE).
