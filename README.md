# Art Gen

Estudio de dirección de arte que lleva un encargo (marca + pieza) hasta piezas reveladas, medidas y entregadas. El método es el de **DESIGN TOP**: mundos que salen del sujeto, un surco de looks gastados que se evita, la ruta escrita como contrato y un sorteo en lugar del gusto. Las imágenes se generan con **Google Flow**, usando tu propia cuenta de Google, sin salir de la web.

Web: https://isaaclorenzo.github.io/art-gen/

## Cómo funciona

```
Navegador (GitHub Pages)  ──HTTP──▶  Motor local (127.0.0.1:7777)
  · interfaz y método                  · gflow-cli → Google Flow (tu cuenta)
  · medición de paleta (OKLab)         · investigación: web de la marca, Wikipedia,
  · proyectos en localStorage            Openverse, Art Institute of Chicago, Commons
                                       · razonamiento: proveedores abiertos sin OAuth
```

La web es estática, pero quien genera es el **motor**, un servidor Node sin dependencias que corre en tu equipo. Por eso no hace falta ninguna clave: Google Flow usa la sesión de tu navegador y el modelo de lenguaje se llama desde el motor.

### Fases

| Fase | Qué hace |
| --- | --- |
| **Estudiar** | Lee la web de la marca (colores medidos en su CSS, tipografías declaradas, imágenes propias) y su ficha enciclopédica. Reúne referencias de la marca, de la categoría y de archivo, todas con licencia. Propone tres parejas tipográficas del catálogo DESIGN TOP. |
| **Dirigir** | Nombra el surco (lo que haría cualquiera) y deriva cinco mundos del sujeto. Escribe cada ruta viable como contrato: tesis, firma, qué rechaza, paleta, titular y pruebas de sustitución y memoria. La eliges tú o la sortea el método. |
| **Producir** | Escribe cuatro composiciones distintas dentro de la ruta, un prompt por pieza con la lista negativa anti-slop, y las revela con Google Flow (Nano Banana 2, Nano Banana Pro o Imagen 4). |
| **Verificar** | Mide cada imagen contra la paleta de la ruta: presencia de cada color (ΔE en OKLab), qué parte del área cae dentro de la paleta y contraste. Puedes corregir el prompt, pedir variaciones o ampliar a 2K o 4K. |
| **Entregar** | Tablero con las piezas aprobadas, la ruta, la paleta y la tipografía, más la guía en Markdown y el proyecto en JSON. |

El hilo de la izquierda acepta instrucciones en cualquier fase («más contraste», «sin personas»…).

## Instalación (Windows)

Requisitos:

1. **Node.js 20 o superior.**
2. **gflow-cli**: `uv tool install gflow-cli`.
3. **Google Chrome.** Google Flow solo acepta Chrome; Edge y Brave no sirven.

Luego:

```powershell
# Registra artgen:// (el botón «Iniciar motor» de la web), crea un acceso directo y arranca el motor
powershell -ExecutionPolicy Bypass -File motor\instalar.ps1

# Opcional: que el motor arranque con Windows
powershell -ExecutionPolicy Bypass -File motor\instalar.ps1 -AlIniciar

# Desinstalar
powershell -ExecutionPolicy Bypass -File motor\instalar.ps1 -Desinstalar
```

Abre la web y pulsa **Continuar con Google**. La primera vez se abre Chrome para iniciar sesión en Google Flow; a partir de ahí todo ocurre dentro de Art Gen.

Si no quieres instalar nada, puedes arrancar el motor a mano con `node motor/server.mjs`.

### Variables del motor

| Variable | Por defecto | Uso |
| --- | --- | --- |
| `ARTGEN_OUT` | `~/Downloads/Imagenes_claude/ArtGen` | Carpeta donde se guardan las imágenes. |
| `ARTGEN_ORIGINS` | — | Orígenes extra autorizados, separados por comas. |
| `GFLOW_BIN` | autodetección | Ruta a `gflow.exe`. |

## Razonamiento

Sin claves ni OAuth. El motor prueba en orden:

1. [ch.at](https://ch.at): rápido, respuestas cortas.
2. [Pollinations](https://pollinations.ai): modelo `openai`, con un límite anónimo de una respuesta cada 45 segundos.

Si una respuesta no es JSON válido, pasa al siguiente. Cada etapa del método se divide en llamadas cortas para caber en esos límites. En **Ajustes** puedes poner tu propio endpoint compatible con OpenAI (base, modelo y clave). La clave solo se guarda en tu navegador.

## Seguridad

- El motor escucha solo en `127.0.0.1` y rechaza los orígenes que no están autorizados (403).
- La investigación bloquea las direcciones privadas y de loopback para evitar SSRF.
- `/media` no permite salir de la carpeta de salida.
- La interfaz construye el DOM sin `innerHTML`: los textos del modelo y de la web nunca se interpretan como HTML.

## Desarrollo

```powershell
node motor/servir-web.mjs   # interfaz en http://localhost:5173
node motor/server.mjs       # motor en http://127.0.0.1:7777
```

No hay paso de build: son módulos ES servidos tal cual.

## Créditos

- Método de dirección de arte y catálogo tipográfico: **DESIGN TOP**.
- El análisis de Lovart en [`docs/destripe-lovart.md`](docs/destripe-lovart.md) sigue las fases de **Craft Anything** (estudiar, dirigir, producir, verificar, entregar) y está hecho en limpio, solo a partir de evidencia pública.
- Generación de imágenes: Google Flow mediante [gflow-cli](https://pypi.org/project/gflow-cli/).
- Referencias: Openverse, Art Institute of Chicago y Wikimedia Commons, cada una con su licencia.
