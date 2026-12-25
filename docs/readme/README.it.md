# ComfyUI-Doctor

[繁中](README.zh-TW.md) | [简中](README.zh-CN.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | Italiano | [Español](README.es.md) | [English](../../README.md) |

<div align="center">
<img src="../../assets/icon.png" alt="ComfyUI Doctor">
</div>

ComfyUI-Doctor è un assistente di diagnostica e debug in tempo reale per ComfyUI. Cattura gli errori runtime, identifica il probabile contesto del nodo, mostra suggerimenti locali applicabili e può usare opzionalmente un workflow di chat LLM per una risoluzione dei problemi più approfondita.

## Ultimi aggiornamenti

Gli ultimi aggiornamenti sono mantenuti nel README inglese. Vedi [Latest Updates](../../README.md#latest-updates---click-to-expand).

## Funzionalità principali

- Cattura in tempo reale dell'output console/error di ComfyUI fin dall'avvio.
- Suggerimenti integrati da 58 pattern di errore basati su JSON, inclusi 22 core patterns e 36 community-extension patterns.
- Estrazione validata del contesto del nodo per errori recenti di esecuzione workflow quando ComfyUI fornisce dati evento sufficienti.
- Le validation errors annidate idonee possono essere mostrate sul subgraph esterno usando dati graph pubblici, mantenendo le informazioni di origine.
- I model asset diagnostics usano in via prioritaria il live model registry di ComfyUI e analizzano subgraph annidati ed estensioni personalizzate con limiti definiti.
- I percorsi dei modelli sono protetti da real-path containment; i valori `Authorization` e `X-API-Key` vengono sempre mascherati.
- Le Doctor settings disattivano la host setting-change telemetry; Desktop runtime identity e private state storage source vengono determinati separatamente.
- Sidebar di Doctor con le pagine **Chat**, **Statistiche** e **Impostazioni**; come il pannello **Rapporto errori**, segue il tema chiaro o scuro di ComfyUI.
- Analisi LLM opzionale tramite OpenAI-compatible services, Anthropic, Gemini, xAI, OpenRouter, Ollama e LMStudio, con gestione unificata di provider request/response.
- Privacy controls per richieste LLM in uscita, inclusi modi di sanitization per path, chiavi, email e IP.
- Credential store lato server opzionale con admin guarding e supporto encryption-at-rest.
- Diagnostics locali, statistics, plugin trust report, telemetry controls e strumenti community feedback preview/submit.
- JSON error envelopes coerenti per gli errori dell'API Doctor.
- Supporto di UI e suggerimenti in inglese, cinese tradizionale, cinese semplificato, giapponese, coreano, tedesco, francese, italiano e spagnolo.
- Gli ID numerici e le stringhe opache dei nodi sono preservati, inclusi due punti e caratteri speciali. Locate e le correzioni consentite risolvono il bersaglio esatto; le correzioni su bersagli ambigui vengono rifiutate.
- Gli ingressi facoltativi dei nodi core Switch/Branch sono riconosciuti, mantenendo le diagnosi degli ingressi obbligatori mancanti e dei collegamenti interrotti.
- Le domande della chat non includono il workflow per impostazione predefinita; viene inviato solo se «Invia il workflow con le domande della chat» è attivo in Settings (disattivato di default). Le risposte della chat sono visualizzate tramite un sanitizer basato su allowlist e le immagini nelle risposte non vengono mai mostrate. Non viene inviato nemmeno quando l'errore proviene da un workflow diverso da quello aperto.
- I nodi con ID malformato o duplicato mantengono i propri risultati (senza destinazione per Locate o correzione); un singolo campo anomalo non interrompe più l'intero lint del workflow.

## Screenshot

<div align="center">
<img src="../../assets/chat-ui.png" alt="Doctor chat interface">
</div>

<div align="center">
<img src="../../assets/doctor-side-bar.png" alt="Doctor sidebar">
</div>

## Installazione

### ComfyUI-Manager

1. Apri ComfyUI e fai clic su **Manager**.
2. Seleziona **Install Custom Nodes**.
3. Cerca `ComfyUI-Doctor`.
4. Installa e riavvia ComfyUI.

### Installazione manuale

```bash
cd ComfyUI/custom_nodes/
git clone https://github.com/rookiestar28/ComfyUI-Doctor.git
```

Riavvia ComfyUI dopo il clone. Doctor dovrebbe stampare i suoi diagnostics di avvio e registrare la voce sidebar `Doctor`.

## Uso di base

### Diagnostica automatica

Dopo l'installazione, Doctor registra passivamente l'output runtime di ComfyUI, rileva tracebacks, abbina pattern di errore noti e mostra l'ultima diagnosi nella sidebar e nel pannello report destro opzionale.
Quando si usa l'analisi LLM opzionale, Doctor costruisce il prompt context dalla stessa pipeline strutturata che gestisce sanitization, node context, execution logs, workflow pruning e informazioni di sistema.

Il pannello destro **Rapporto errori** mostra l'**Ultima diagnosi** con il relativo **Suggerimento** e **Trova nodo sulla tela**; la scheda di errore corrispondente nella scheda **Chat** aggiunge **Analizza con l'IA**.

<div align="center">
<img src="../../assets/error-report.png" alt="Doctor error report panel">
</div>

<div align="center">
<img src="../../assets/Analyze%20with%20AI.png" alt="Doctor chat error card with Locate Node on Canvas and Analyze with AI">
</div>

### Sidebar Doctor

Apri **Doctor** nella sidebar sinistra di ComfyUI. La barra del titolo mostra un indicatore di stato, la versione di Doctor e un link a **GitHub**; cambi pagina con **Chat**, **Statistiche** e **Impostazioni**. La sidebar e il pannello **Rapporto errori** seguono il tema chiaro o scuro di ComfyUI.

- **Chat**: rivedi l'ultimo contesto di errore, usa **Trova nodo sulla tela** o **Analizza con l'IA**, fai domande di debug successive, applica una correzione suggerita con **Applica** nel riquadro **Correzione suggerita**, interrompi una risposta in corso con **Interrompi generazione** e usa **Rigenera l'ultimo** sotto la risposta più recente.
- **Statistiche**: ispeziona i trend recenti degli errori (**Statistiche errori**), **Diagnostica**, **Fiducia e Salute**, telemetry controls e feedback tools (**Feedback Rapido della Comunità (GitHub PR)**). **Esegui diagnostica** indica ogni controllo interrotto in anticipo o non eseguibile, e il suo punteggio copre solo i controlli completati. Una seconda esecuzione viene rifiutata finché ne è in corso una. **Conferma** e **Ignora** vengono mantenuti tra le esecuzioni.
- **Impostazioni**: scegli lingua, LLM provider, base URL, model, privacy mode, comportamento auto-open e credential storage lato server opzionale.
  Le impostazioni sono raggruppate in **Generale** (lingua e **Abilita Doctor (richiede riavvio)**), **Connessione IA** e **Privacy e comportamento**. **Salva impostazioni** salva le modifiche; la maggior parte si applica dopo l'aggiornamento dell'interfaccia e l'abilitazione di Doctor richiede un riavvio. **Key Store Avanzato (Server)** è una sezione compressa sotto **Salva impostazioni**.
  La base URL deve essere una destinazione LLM approvata sul server ComfyUI: i provider ufficiali integrati, Ollama/LM Studio in locale o gli URL che l'operatore del server elenca in `DOCTOR_LLM_ALLOWED_BASE_URLS` (vedi [Configuration and Security](../CONFIGURATION_SECURITY.md#llm-destinations)). Le chiavi salvate sul server vengono inviate solo alla destinazione a cui appartengono.

**Trova nodo sulla tela** e **Applica** agiscono solo sul workflow da cui proviene l'errore. Con un altro workflow aperto rifiutano e mostrano un avviso («Questo errore proviene da un workflow diverso da quello aperto ora» oppure «Questa correzione riguarda un workflow diverso da quello aperto ora»). Se il workflow di origine è sconosciuto, vale solo il controllo della classe del nodo.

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

Fai clic destro sul canvas, aggiungi **Smart Debug Node** e posizionalo inline per ispezionare i dati in transito senza modificare l'output del workflow.

## Configurazione LLM opzionale

I cloud providers richiedono un credential fornito tramite session-only UI field, variabili d'ambiente o server store opzionale protetto da admin. Provider locali come Ollama e LMStudio possono funzionare senza cloud credential.
Doctor normalizza i formati provider-specific request/response per OpenAI-compatible APIs, Anthropic e Ollama, così chat, single-shot analysis, model listing e connectivity checks condividono lo stesso comportamento backend.
Lo store opzionale sul server è **Key Store Avanzato (Server)** nelle impostazioni; aperto, mostra da dove proviene la chiave di ogni provider (**Ambiente**, **Server** o **Nessuna**).

<div align="center">
<img src="../../assets/key_store.png" alt="Doctor advanced key store">
</div>

Impostazioni consigliate:

- Imposta la **Modalità privacy** su **Base (Consigliato)** o **Rigorosa (Privacy massima)** per i cloud provider.
- Usa variabili d'ambiente per ambienti condivisi o simili alla produzione.
- Imposta `DOCTOR_ADMIN_TOKEN` e `DOCTOR_REQUIRE_ADMIN_TOKEN=1` sui server condivisi. Inserisci il token una volta per ogni caricamento della pagina in **Key Store Avanzato (Server)**; usa solo caratteri ASCII stampabili.
- Mantieni il local-only loopback convenience mode solo per uso desktop single-user. Si fida dell'indirizzo della connessione in ingresso, quindi un reverse proxy sulla stessa macchina fa sembrare locali le richieste remote, e i tentativi di amministrazione falliti non hanno limiti di frequenza.

## Documentazione

- [User Guide](../USER_GUIDE.md): UI walkthrough, diagnostics, privacy modes, LLM setup e feedback flow.
- [Architecture](../ARCHITECTURE.md): host startup, backend/frontend boundaries, data flows, security/storage boundaries e test lanes.
- [Configuration and Security](../CONFIGURATION_SECURITY.md): environment variables, admin guard behavior, credential storage, outbound safety, telemetry e CSP notes.
- [API Reference](../API_REFERENCE.md): endpoint pubblici Doctor e debugger.
- [OpenAPI Contract](../openapi.json): machine-readable API contract.
- [Validation Guide](../VALIDATION.md): comandi full-gate locali e lanes opzionali focused, integration, stress, compatibility, coverage e audit.
- [Security Audit](../SECURITY_AUDIT.md): quarterly audit cadence, report template, manual checks, optional external scanners e evidence handling.
- [Plugin Guide](../PLUGIN_GUIDE.md): community plugin trust model e plugin authoring notes.
- [Plugin Migration](../PLUGIN_MIGRATION.md): migration tooling per plugin manifests e allowlists.
- [Outbound Safety](../OUTBOUND_SAFETY.md): static checker e outbound request safety rules.
- [Contributing](../../CONTRIBUTING.md): setup, development workflow, validation expectations e PR readiness.

## Pattern di errore supportati

I pattern sono archiviati come file JSON in `patterns/` e possono essere aggiornati senza modifiche al codice.

| Pack | Count |
| --- | ---: |
| Core builtin patterns | 22 |
| Community extension patterns | 36 |
| **Total** | **58** |

I community packs coprono attualmente modalità di errore comuni di ControlNet, LoRA, VAE, AnimateDiff, IPAdapter, FaceRestore, checkpoint, sampler, scheduler e CLIP.

## Validazione

Per la validazione locale CI-parity, usa il full-test script del progetto:

```powershell
powershell -File scripts/run_full_tests_windows.ps1
```

```bash
bash scripts/run_full_tests_linux.sh
```

Il full gate copre supply-chain checks, secrets detection, pre-commit hooks, host-like startup validation, backend unit tests, frontend unit tests e frontend Playwright E2E tests. Vedi la [Validation Guide](../VALIDATION.md) per i comandi staged espliciti e le lanes opzionali.

## Requisiti

- Ambiente ComfyUI custom-node.
- Python 3.10 o più recente.
- Node.js solo per lo sviluppo: 22.12 o successivo (22.x) oppure 24.x per il full gate; `npm test` da solo (frontend E2E) funziona con `>=18 <26`.
- Non è richiesta alcuna runtime Python package dependency oltre all'ambiente bundled di ComfyUI e alla Python standard library.
- Doctor funziona quando ComfyUI è servito sotto un sottopercorso di reverse proxy: tutte le chiamate al backend passano dall'API dell'host, quindi il proxy deve inoltrare `<base>/api/...`.

## Licenza

MIT License

## Contribuire

Sono benvenuti contributi ai pattern e alla documentazione. Per modifiche al codice, esegui il full validation gate prima di aprire una pull request ed evita di committare stato locale generato, log, credentials o file interni di planning.
