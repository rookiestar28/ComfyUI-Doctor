# ComfyUI-Doctor

[繁中](README.zh-TW.md) | [简中](README.zh-CN.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | Español | [English](../../README.md) |

<div align="center">
<img src="../../assets/icon.png" alt="ComfyUI Doctor">
</div>

ComfyUI-Doctor es un asistente de diagnóstico y depuración en tiempo real para ComfyUI. Captura errores en runtime, identifica el contexto de node más probable, muestra sugerencias locales accionables y puede usar opcionalmente un workflow de chat LLM para una solución de problemas más profunda.

## Últimas actualizaciones

Las últimas actualizaciones se mantienen en el README en inglés. Consulta [Latest Updates](../../README.md#latest-updates---click-to-expand).

## Funciones principales

- Captura en tiempo real de la salida console/error de ComfyUI desde el inicio.
- Sugerencias integradas desde 58 patrones de error basados en JSON, incluidos 22 core patterns y 36 community-extension patterns.
- Extracción validada del contexto de node para errores recientes de ejecución de workflow cuando ComfyUI proporciona suficientes datos de eventos.
- Los validation errors anidados elegibles pueden mostrarse en el subgraph externo usando datos graph públicos, conservando la información de origen.
- Los model asset diagnostics usan preferentemente el live model registry de ComfyUI y analizan subgraphs anidados y extensiones personalizadas con límites definidos.
- Las rutas de modelos se protegen con real-path containment; los valores `Authorization` y `X-API-Key` siempre se ocultan.
- Los Doctor settings desactivan la host setting-change telemetry; Desktop runtime identity y private state storage source se determinan por separado.
- Sidebar de Doctor con las páginas **Chat**, **Estadísticas** y **Configuración**; como el panel **Informe de errores**, sigue el tema claro u oscuro de ComfyUI.
- Análisis LLM opcional mediante OpenAI-compatible services, Anthropic, Gemini, xAI, OpenRouter, Ollama y LMStudio, con manejo unificado de provider request/response.
- Privacy controls para solicitudes LLM salientes, incluidos modos de sanitization para rutas, claves, correos e IP.
- Credential store opcional del lado del servidor con admin guarding y soporte encryption-at-rest.
- Diagnostics locales, statistics, plugin trust report, telemetry controls y herramientas community feedback preview/submit.
- JSON error envelopes consistentes para fallos de la API Doctor.
- Soporte de UI y sugerencias en inglés, chino tradicional, chino simplificado, japonés, coreano, alemán, francés, italiano y español.
- Se conservan los ID numéricos y las cadenas opacas de los nodos, incluidos los dos puntos y caracteres especiales. Locate y las correcciones permitidas resuelven el destino exacto; se rechazan las correcciones de destinos ambiguos.
- Se reconocen las entradas opcionales de los nodos Switch/Branch del núcleo y se mantienen los diagnósticos de entradas obligatorias ausentes y enlaces rotos.
- Las preguntas del chat no incluyen el workflow por defecto; solo se envía si «Enviar el workflow con las preguntas del chat» está activado en Settings (desactivado por defecto). Las respuestas del chat se muestran con un sanitizador basado en lista de permitidos y nunca se muestran las imágenes de las respuestas. Tampoco se envía cuando el error proviene de un workflow distinto del que está abierto.
- Los nodos con ID mal formado o duplicado conservan sus hallazgos (sin destino de Locate ni de corrección); un solo campo anómalo ya no interrumpe todo el lint del workflow.

## Capturas de pantalla

<div align="center">
<img src="../../assets/chat-ui.png" alt="Doctor chat interface">
</div>

<div align="center">
<img src="../../assets/doctor-side-bar.png" alt="Doctor sidebar">
</div>

## Instalación

### ComfyUI-Manager

1. Abre ComfyUI y haz clic en **Manager**.
2. Selecciona **Install Custom Nodes**.
3. Busca `ComfyUI-Doctor`.
4. Instala y reinicia ComfyUI.

### Instalación manual

```bash
cd ComfyUI/custom_nodes/
git clone https://github.com/rookiestar28/ComfyUI-Doctor.git
```

Reinicia ComfyUI después de clonar. Doctor debería imprimir sus diagnostics de inicio y registrar la entrada de sidebar `Doctor`.

## Uso básico

### Diagnóstico automático

Después de la instalación, Doctor registra pasivamente la salida runtime de ComfyUI, detecta tracebacks, compara patrones de error conocidos y muestra el diagnóstico más reciente en la sidebar y en el panel de informe derecho opcional.
Cuando se usa el análisis LLM opcional, Doctor construye el prompt context desde la misma pipeline estructurada que maneja sanitization, node context, execution logs, workflow pruning e información del sistema.

El panel derecho **Informe de errores** muestra el **Último diagnóstico** con su **Sugerencia** y **Localizar nodo en lienzo**; la tarjeta de error correspondiente en la pestaña **Chat** añade **Analizar con IA**.

<div align="center">
<img src="../../assets/error-report.png" alt="Doctor error report panel">
</div>

<div align="center">
<img src="../../assets/Analyze%20with%20AI.png" alt="Doctor chat error card with Locate Node on Canvas and Analyze with AI">
</div>

### Sidebar Doctor

Abre **Doctor** en la sidebar izquierda de ComfyUI. La barra de título muestra un indicador de estado, la versión de Doctor y un enlace a **GitHub**, y cambias de página con **Chat**, **Estadísticas** y **Configuración**. La sidebar y el panel **Informe de errores** siguen el tema claro u oscuro de ComfyUI.

- **Chat**: revisa el contexto del error más reciente, usa **Localizar nodo en lienzo** o **Analizar con IA**, haz preguntas de depuración de seguimiento, aplica una corrección sugerida con **Aplicar** en el cuadro **Corrección sugerida**, detén una respuesta en curso con **Detener generación** y usa **Regenerar el último** bajo la respuesta más reciente.
- **Estadísticas**: inspecciona tendencias recientes de errores (**Estadísticas de errores**), **Diagnósticos**, **Confianza y Salud**, telemetry controls y feedback tools (**Comentarios Rápidos de la Comunidad (GitHub PR)**). **Ejecutar diagnóstico** nombra cualquier comprobación que se detuvo antes de tiempo o no pudo ejecutarse, y su puntuación solo abarca las comprobaciones completadas. Se rechaza una segunda ejecución mientras hay una en curso. **Confirmar** e **Ignorar** se conservan entre ejecuciones.
- **Configuración**: elige idioma, LLM provider, base URL, model, privacy mode, comportamiento auto-open y credential storage opcional del lado del servidor.
  La configuración está agrupada en **Generales** (idioma y **Habilitar Doctor (requiere reinicio)**), **Conexión de IA** y **Privacidad y comportamiento**. **Guardar configuración** guarda los cambios; la mayoría se aplica tras actualizar la interfaz y habilitar Doctor requiere reinicio. **Almacenamiento Avanzado de Claves (Servidor)** es una sección plegada debajo de **Guardar configuración**.
  La base URL debe ser un destino LLM aprobado en el servidor de ComfyUI: los providers oficiales integrados, Ollama/LM Studio en local o las URL que el operador del servidor incluya en `DOCTOR_LLM_ALLOWED_BASE_URLS` (consulta [Configuration and Security](../CONFIGURATION_SECURITY.md#llm-destinations)). Las claves guardadas en el servidor solo se envían a su destino correspondiente.

**Localizar nodo en lienzo** y **Aplicar** actúan solo sobre el workflow del que proviene el error. Con otro workflow abierto se niegan y muestran un aviso («Este error proviene de un flujo de trabajo distinto al abierto ahora» o «Esta corrección es de un flujo de trabajo distinto al abierto ahora»). Si se desconoce el workflow de origen, solo se aplica la comprobación de la clase del nodo.

<div align="center">
<img src="../../assets/statistics_panel.png" alt="Doctor statistics tab">
</div>

<div align="center">
<img src="../../assets/Diagnostics.png" alt="Doctor diagnostics and Trust and Health cards">
</div>

<div align="center">
<img src="../../assets/feedback.png" alt="Doctor community feedback form">
</div>

<div align="center">
<img src="../../assets/settings.png" alt="Doctor settings tab">
</div>

### Smart Debug Node

Haz clic derecho en el canvas, agrega **Smart Debug Node** y colócalo inline para inspeccionar los datos que pasan sin cambiar la salida del workflow.

## Configuración LLM opcional

Los cloud providers requieren un credential proporcionado mediante session-only UI field, variables de entorno o el server store opcional protegido por admin. Providers locales como Ollama y LMStudio pueden ejecutarse sin cloud credential.
Doctor normaliza los formatos provider-specific request/response para OpenAI-compatible APIs, Anthropic y Ollama, de modo que chat, single-shot analysis, model listing y connectivity checks compartan el mismo comportamiento backend.
El almacén opcional del servidor es **Almacenamiento Avanzado de Claves (Servidor)** en Configuración; al abrirlo muestra de dónde procede la clave de cada provider (**Entorno**, **Servidor** o **Ninguna**).

<div align="center">
<img src="../../assets/key_store.png" alt="Doctor advanced key store">
</div>

Valores recomendados:

- Establece el **Modo de privacidad** en **Básico (Recomendado)** o **Estricto (Privacidad máxima)** para cloud providers.
- Usa variables de entorno para entornos compartidos o similares a producción.
- Configura `DOCTOR_ADMIN_TOKEN` y `DOCTOR_REQUIRE_ADMIN_TOKEN=1` en servidores compartidos. Introduce el token una vez por carga de página en **Almacenamiento Avanzado de Claves (Servidor)**; usa solo caracteres ASCII imprimibles.
- Mantén el local-only loopback convenience mode solo para uso desktop de un único usuario. Confía en la dirección de la conexión entrante, por lo que un reverse proxy en la misma máquina hace que las solicitudes remotas parezcan locales, y los intentos fallidos de administrador no tienen límite de frecuencia.

## Documentación

- [User Guide](../USER_GUIDE.md): UI walkthrough, diagnostics, privacy modes, LLM setup y feedback flow.
- [Architecture](../ARCHITECTURE.md): host startup, backend/frontend boundaries, data flows, security/storage boundaries y test lanes.
- [Configuration and Security](../CONFIGURATION_SECURITY.md): environment variables, admin guard behavior, credential storage, outbound safety, telemetry y CSP notes.
- [API Reference](../API_REFERENCE.md): endpoints públicos de Doctor y debugger.
- [OpenAPI Contract](../openapi.json): machine-readable API contract.
- [Validation Guide](../VALIDATION.md): comandos full-gate locales y lanes opcionales de focused, integration, stress, compatibility, coverage y audit.
- [Security Audit](../SECURITY_AUDIT.md): quarterly audit cadence, report template, manual checks, optional external scanners y evidence handling.
- [Plugin Guide](../PLUGIN_GUIDE.md): community plugin trust model y plugin authoring notes.
- [Plugin Migration](../PLUGIN_MIGRATION.md): migration tooling para plugin manifests y allowlists.
- [Outbound Safety](../OUTBOUND_SAFETY.md): static checker y outbound request safety rules.
- [Contributing](../../CONTRIBUTING.md): setup, development workflow, validation expectations y PR readiness.

## Patrones de error soportados

Los patrones se almacenan como archivos JSON en `patterns/` y pueden actualizarse sin cambios de código.

| Pack | Count |
| --- | ---: |
| Core builtin patterns | 22 |
| Community extension patterns | 36 |
| **Total** | **58** |

Los community packs cubren actualmente modos de fallo comunes de ControlNet, LoRA, VAE, AnimateDiff, IPAdapter, FaceRestore, checkpoint, sampler, scheduler y CLIP.

## Validación

Para validación local CI-parity, usa el full-test script del proyecto:

```powershell
powershell -File scripts/run_full_tests_windows.ps1
```

```bash
bash scripts/run_full_tests_linux.sh
```

El full gate cubre supply-chain checks, secrets detection, pre-commit hooks, host-like startup validation, backend unit tests, frontend unit tests y frontend Playwright E2E tests. Consulta la [Validation Guide](../VALIDATION.md) para comandos staged explícitos y lanes opcionales.

## Requisitos

- Entorno ComfyUI custom-node.
- Python 3.10 o más reciente.
- Node.js solo para desarrollo: 22.12 o posterior (22.x) o 24.x para el full gate; `npm test` por sí solo (frontend E2E) funciona con `>=18 <26`.
- No se requiere runtime Python package dependency adicional más allá del bundled environment de ComfyUI y la Python standard library.
- Doctor funciona cuando ComfyUI se sirve bajo una subruta de reverse proxy: todas las llamadas al backend pasan por la API propia del host, por lo que el proxy debe reenviar `<base>/api/...`.

## Licencia

MIT License

## Contribuir

Las contribuciones de patrones y documentación son bienvenidas. Para cambios de código, ejecuta el full validation gate antes de abrir una pull request y evita commitear estado local generado, logs, credentials o archivos internos de planning.
