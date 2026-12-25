# ComfyUI-Doctor

[繁中](README.zh-TW.md) | [简中](README.zh-CN.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | Deutsch | [Français](README.fr.md) | [Italiano](README.it.md) | [Español](README.es.md) | [English](../../README.md) |

<div align="center">
<img src="../../assets/icon.png" alt="ComfyUI Doctor">
</div>

ComfyUI-Doctor ist ein Echtzeit-Diagnose- und Debugging-Assistent für ComfyUI. Er erfasst Laufzeitfehler, identifiziert wahrscheinlichen Node-Kontext, zeigt umsetzbare lokale Hinweise an und kann optional einen LLM-Chat-Workflow für tiefere Fehlersuche verwenden.

## Neueste Änderungen

Die neuesten Änderungen werden in der englischen README gepflegt. Siehe [Latest Updates](../../README.md#latest-updates---click-to-expand).

## Kernfunktionen

- Echtzeit-Erfassung von ComfyUI console/error-Ausgaben ab dem Start.
- Integrierte Vorschläge aus 58 JSON-basierten Fehlermustern, darunter 22 core patterns und 36 community-extension patterns.
- Validierte Node-Kontextextraktion für aktuelle workflow-Ausführungsfehler, wenn ComfyUI genügend Ereignisdaten bereitstellt.
- Geeignete verschachtelte validation errors können anhand öffentlicher graph-Daten am äußeren subgraph angezeigt werden, ohne die Quellinformationen zu verlieren.
- Model-asset diagnostics verwenden bevorzugt ComfyUIs live model registry und prüfen verschachtelte subgraphs sowie benutzerdefinierte Erweiterungen mit festen Grenzen.
- Modellpfade werden durch real-path containment geschützt; Werte von `Authorization` und `X-API-Key` werden immer maskiert.
- Doctor settings deaktivieren host setting-change telemetry; Desktop runtime identity und private state storage source werden getrennt bestimmt.
- Doctor-Sidebar mit den Seiten **Chat**, **Statistik** und **Einstellungen**, die wie das Panel **Fehlerbericht** dem hellen oder dunklen Design von ComfyUI folgen.
- Optionale LLM-Analyse über OpenAI-compatible services, Anthropic, Gemini, xAI, OpenRouter, Ollama und LMStudio mit einheitlicher provider request/response-Verarbeitung.
- Privacy controls für ausgehende LLM-Anfragen, einschließlich Sanitization-Modi für Pfade, Schlüssel, E-Mails und IP-Adressen.
- Optionaler serverseitiger credential store mit admin guarding und encryption-at-rest support.
- Lokale diagnostics, statistics, plugin trust report, telemetry controls und community feedback preview/submit tools.
- Konsistente JSON error envelopes für Doctor API-Fehler.
- UI- und Vorschlagssprachunterstützung für Englisch, traditionelles Chinesisch, vereinfachtes Chinesisch, Japanisch, Koreanisch, Deutsch, Französisch, Italienisch und Spanisch.
- Numerische und opake Zeichenfolgen als Knoten-IDs bleiben einschließlich Doppelpunkten und Sonderzeichen erhalten. Locate und zulässige Korrekturen lösen das genaue Ziel auf; mehrdeutige Korrekturziele werden abgelehnt.
- Optionale Eingänge der Core-Knoten Switch/Branch werden erkannt; echte fehlende Pflichteingänge und defekte Links werden weiterhin gemeldet.
- Chat-Fragen enthalten den Workflow standardmäßig nicht; er wird nur gesendet, wenn „Workflow mit Chat-Fragen senden“ in den Settings aktiviert ist (standardmäßig aus). Chat-Antworten werden über einen Allowlist-Sanitizer dargestellt, Bilder aus Antworten werden nie angezeigt. Auch dann wird er nicht gesendet, wenn der Fehler aus einem anderen als dem geöffneten Workflow stammt.
- Knoten mit fehlerhafter oder doppelter ID behalten ihre Befunde (ohne Locate- oder Korrekturziel); ein einzelnes ungewöhnliches Feld bricht den gesamten Workflow-Lint nicht mehr ab.

## Screenshots

<div align="center">
<img src="../../assets/chat-ui.png" alt="Doctor chat interface">
</div>

<div align="center">
<img src="../../assets/doctor-side-bar.png" alt="Doctor sidebar">
</div>

## Installation

### ComfyUI-Manager

1. Öffne ComfyUI und klicke auf **Manager**.
2. Wähle **Install Custom Nodes**.
3. Suche nach `ComfyUI-Doctor`.
4. Installiere es und starte ComfyUI neu.

### Manuelle Installation

```bash
cd ComfyUI/custom_nodes/
git clone https://github.com/rookiestar28/ComfyUI-Doctor.git
```

Starte ComfyUI nach dem Clone neu. Doctor sollte seine Startdiagnose ausgeben und den `Doctor`-Sidebar-Eintrag registrieren.

## Grundlegende Verwendung

### Automatische Diagnose

Nach der Installation zeichnet Doctor die ComfyUI-Laufzeitausgabe passiv auf, erkennt Tracebacks, gleicht bekannte Fehlermuster ab und zeigt die neueste Diagnose in der Sidebar und im optionalen rechten Berichtspanel an.
Bei optionaler LLM-Analyse erstellt Doctor den prompt context über dieselbe strukturierte Pipeline, die Sanitization, Node-Kontext, Ausführungslogs, workflow pruning und Systeminformationen verarbeitet.

Das rechte Panel **Fehlerbericht** zeigt die **Letzte Diagnose** mit **Vorschlag** und **Knoten auf Canvas finden**; die zugehörige Fehlerkarte im Tab **Chat** bietet zusätzlich **Mit KI analysieren**.

<div align="center">
<img src="../../assets/error-report.png" alt="Doctor error report panel">
</div>

<div align="center">
<img src="../../assets/Analyze%20with%20AI.png" alt="Doctor chat error card with Locate Node on Canvas and Analyze with AI">
</div>

### Doctor-Sidebar

Öffne **Doctor** in der linken Sidebar von ComfyUI. Die Titelleiste zeigt einen Statuspunkt, die Doctor-Version und einen **GitHub**-Link; zwischen den Seiten wechselst du mit **Chat**, **Statistik** und **Einstellungen**. Die Sidebar und das Panel **Fehlerbericht** folgen dem hellen oder dunklen Design von ComfyUI.

- **Chat**: aktuellen Fehlerkontext prüfen, **Knoten auf Canvas finden** oder **Mit KI analysieren** nutzen, weitere Debugging-Fragen stellen, einen Korrekturvorschlag über **Anwenden** im Feld **Vorgeschlagene Korrektur** übernehmen, eine laufende Antwort mit **Generierung stoppen** abbrechen und unter der neuesten Antwort **Zuletzt regenerieren** verwenden.
- **Statistik**: aktuelle Fehlertrends (**Fehlerstatistik**), **Diagnose**, **Vertrauen & Gesundheit**, telemetry controls und feedback tools (**Schnelles Community-Feedback (GitHub PR)**) prüfen. **Diagnose ausführen** nennt jede Prüfung, die vorzeitig endete oder nicht laufen konnte; der Score umfasst nur abgeschlossene Prüfungen. Ein zweiter Lauf wird abgelehnt, solange einer läuft. **Bestätigen** und **Ignorieren** bleiben über erneute Läufe erhalten.
- **Einstellungen**: Sprache, LLM provider, base URL, model, privacy mode, Auto-Open-Verhalten und optionalen serverseitigen credential storage auswählen.
  Die Einstellungen sind gruppiert: **Allgemein** (Sprache und **Doctor aktivieren (Neustart erforderlich)**), **KI-Verbindung** und **Datenschutz und Verhalten**. **Einstellungen speichern** speichert die Änderungen; die meisten gelten nach einem Neuladen der Oberfläche, die Aktivierung von Doctor erfordert einen Neustart. **Erweiterter Schlüsselspeicher (Serverseitig)** ist ein eingeklappter Bereich unter **Einstellungen speichern**.
  Die base URL muss ein auf dem ComfyUI-Server freigegebenes LLM-Ziel sein: die integrierten offiziellen Provider, lokales Ollama/LM Studio oder URLs, die der Serverbetreiber in `DOCTOR_LLM_ALLOWED_BASE_URLS` einträgt (siehe [Configuration and Security](../CONFIGURATION_SECURITY.md#llm-destinations)). Serverseitig gespeicherte Schlüssel werden nur an ihr zugehöriges Ziel gesendet.

**Knoten auf Canvas finden** und **Anwenden** wirken nur auf den Workflow, aus dem der Fehler stammt. Ist ein anderer Workflow geöffnet, lehnen sie mit einem Hinweis ab („Dieser Fehler stammt aus einem anderen Workflow als dem jetzt geöffneten“ bzw. „Diese Korrektur gehört zu einem anderen Workflow als dem jetzt geöffneten“). Ist der Quell-Workflow unbekannt, gilt nur die Prüfung der Node-Klasse.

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

Klicke mit der rechten Maustaste auf den Canvas, füge **Smart Debug Node** hinzu und platziere ihn inline, um durchlaufende Daten zu prüfen, ohne den workflow output zu verändern.

## Optionale LLM-Einrichtung

Cloud provider benötigen ein credential, das über das session-only UI field, Umgebungsvariablen oder den optionalen admin-gated server store bereitgestellt wird. Lokale provider wie Ollama und LMStudio können ohne cloud credential laufen.
Doctor normalisiert provider-specific request/response-Formate für OpenAI-compatible APIs, Anthropic und Ollama, sodass chat, single-shot analysis, model listing und connectivity checks dasselbe Backend-Verhalten teilen.
Der optionale Server-Speicher ist **Erweiterter Schlüsselspeicher (Serverseitig)** in den Einstellungen; geöffnet zeigt er, woher der Schlüssel jedes Providers stammt (**Umgebung**, **Server** oder **Keine**).

<div align="center">
<img src="../../assets/key_store.png" alt="Doctor advanced key store">
</div>

Empfohlene Defaults:

- Für cloud provider den **Datenschutzmodus** auf **Grundlegend (Empfohlen)** oder **Streng (Maximaler Datenschutz)** setzen.
- In gemeinsam genutzten oder produktionsähnlichen Umgebungen Umgebungsvariablen verwenden.
- Auf gemeinsam genutzten Servern `DOCTOR_ADMIN_TOKEN` und `DOCTOR_REQUIRE_ADMIN_TOKEN=1` setzen. Das Token pro Seitenaufruf einmal unter **Erweiterter Schlüsselspeicher (Serverseitig)** eingeben; nur druckbare ASCII-Zeichen verwenden.
- Den local-only loopback convenience mode nur für Single-User-Desktop-Nutzung behalten. Er vertraut der Adresse der verbindenden Gegenstelle, daher lässt ein Reverse-Proxy auf demselben Rechner entfernte Anfragen lokal erscheinen, und fehlgeschlagene Admin-Versuche werden nicht ratenbegrenzt.

## Dokumentation

- [User Guide](../USER_GUIDE.md): UI walkthrough, diagnostics, privacy modes, LLM setup und feedback flow.
- [Architecture](../ARCHITECTURE.md): host startup, backend/frontend boundaries, data flows, security/storage boundaries und test lanes.
- [Configuration and Security](../CONFIGURATION_SECURITY.md): environment variables, admin guard behavior, credential storage, outbound safety, telemetry und CSP notes.
- [API Reference](../API_REFERENCE.md): öffentliche Doctor- und debugger endpoints.
- [OpenAPI Contract](../openapi.json): machine-readable API contract.
- [Validation Guide](../VALIDATION.md): lokale full-gate commands und optionale focused, integration, stress, compatibility, coverage und audit lanes.
- [Security Audit](../SECURITY_AUDIT.md): quarterly audit cadence, report template, manual checks, optional external scanners und evidence handling.
- [Plugin Guide](../PLUGIN_GUIDE.md): community plugin trust model und plugin authoring notes.
- [Plugin Migration](../PLUGIN_MIGRATION.md): migration tooling für plugin manifests und allowlists.
- [Outbound Safety](../OUTBOUND_SAFETY.md): static checker und outbound request safety rules.
- [Contributing](../../CONTRIBUTING.md): setup, development workflow, validation expectations und PR readiness.

## Unterstützte Fehlermuster

Patterns werden als JSON-Dateien unter `patterns/` gespeichert und können ohne Codeänderungen aktualisiert werden.

| Pack | Count |
| --- | ---: |
| Core builtin patterns | 22 |
| Community extension patterns | 36 |
| **Total** | **58** |

Community packs decken derzeit häufige Fehlermodi für ControlNet, LoRA, VAE, AnimateDiff, IPAdapter, FaceRestore, checkpoint, sampler, scheduler und CLIP ab.

## Validierung

Für lokale CI-parity validation verwende das full-test script des Projekts:

```powershell
powershell -File scripts/run_full_tests_windows.ps1
```

```bash
bash scripts/run_full_tests_linux.sh
```

Das full gate umfasst supply-chain checks, secrets detection, pre-commit hooks, host-like startup validation, backend unit tests, frontend unit tests und frontend Playwright E2E tests. Explizite staged commands und optionale lanes stehen im [Validation Guide](../VALIDATION.md).

## Anforderungen

- ComfyUI custom-node environment.
- Python 3.10 oder neuer.
- Node.js nur für die Entwicklung: 22.12 oder neuer (22.x) oder 24.x für das full gate; `npm test` allein (frontend E2E) läuft mit `>=18 <26`.
- Zur Laufzeit ist keine zusätzliche Python package dependency über ComfyUIs bundled environment und die Python standard library hinaus erforderlich.
- Doctor funktioniert, wenn ComfyUI unter einem Reverse-Proxy-Unterpfad bereitgestellt wird: Alle Backend-Aufrufe laufen über die eigene API des Hosts, daher muss der Proxy `<base>/api/...` weiterleiten.

## Lizenz

MIT License

## Mitwirken

Beiträge zu Patterns und Dokumentation sind willkommen. Führe bei Codeänderungen vor dem Öffnen eines pull request das vollständige validation gate aus und vermeide das Committen generierter lokaler Zustände, Logs, credentials oder interner planning files.
