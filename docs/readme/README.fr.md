# ComfyUI-Doctor

[繁中](README.zh-TW.md) | [简中](README.zh-CN.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Deutsch](README.de.md) | Français | [Italiano](README.it.md) | [Español](README.es.md) | [English](../../README.md) |

<div align="center">
<img src="../../assets/icon.png" alt="ComfyUI Doctor">
</div>

ComfyUI-Doctor est un assistant de diagnostic et de débogage en temps réel pour ComfyUI. Il capture les erreurs d'exécution, identifie le contexte de node le plus probable, affiche des suggestions locales actionnables et peut utiliser en option un workflow de chat LLM pour un dépannage plus approfondi.

## Dernières mises à jour

Les dernières mises à jour sont maintenues dans le README anglais. Consultez [Latest Updates](../../README.md#latest-updates---click-to-expand).

## Fonctionnalités principales

- Capture en temps réel des sorties console/error de ComfyUI dès le démarrage.
- Suggestions intégrées à partir de 58 patterns d'erreur JSON, dont 22 core patterns et 36 community-extension patterns.
- Extraction validée du contexte de node pour les erreurs récentes d'exécution de workflow lorsque ComfyUI fournit suffisamment de données d'événement.
- Les validation errors imbriquées éligibles peuvent être affichées sur le subgraph externe à partir de données graph publiques, tout en conservant leur provenance.
- Les diagnostics de model assets utilisent en priorité le live model registry de ComfyUI et analysent les subgraphs imbriqués et extensions personnalisées avec des limites strictes.
- Les chemins de modèle sont protégés par real-path containment ; les valeurs `Authorization` et `X-API-Key` sont toujours masquées.
- Les Doctor settings désactivent la host setting-change telemetry ; la Desktop runtime identity et la private state storage source sont déterminées séparément.
- Sidebar Doctor avec les pages **Discussion**, **Statistiques** et **Paramètres** ; comme le panneau **Rapport d'erreur**, elle suit le thème clair ou sombre de ComfyUI.
- Analyse LLM optionnelle via OpenAI-compatible services, Anthropic, Gemini, xAI, OpenRouter, Ollama et LMStudio, avec traitement unifié des provider request/response.
- Privacy controls pour les requêtes LLM sortantes, avec modes de sanitization des chemins, clés, e-mails et adresses IP.
- Credential store côté serveur optionnel avec admin guarding et support encryption-at-rest.
- Diagnostics locaux, statistiques, plugin trust report, telemetry controls et outils community feedback preview/submit.
- JSON error envelopes cohérentes pour les échecs de l'API Doctor.
- Prise en charge de l'interface et des suggestions en anglais, chinois traditionnel, chinois simplifié, japonais, coréen, allemand, français, italien et espagnol.
- Les identifiants numériques et les chaînes opaques des nœuds sont préservés, y compris les deux-points et caractères spéciaux. Locate et les corrections autorisées résolvent la cible exacte ; les cibles ambiguës ne peuvent pas être modifiées.
- Les entrées facultatives des nœuds Switch/Branch du cœur sont reconnues, tout en conservant les diagnostics des entrées obligatoires manquantes et des liens cassés.
- Les questions du chat n'incluent pas le workflow par défaut ; il n'est envoyé que si « Envoyer le workflow avec les questions du chat » est activé dans Settings (désactivé par défaut). Les réponses du chat sont affichées via un sanitizer à liste d'autorisation, et les images des réponses ne sont jamais affichées. Il n'est pas non plus envoyé lorsque l'erreur provient d'un autre workflow que celui qui est ouvert.
- Les nœuds dont l'ID est mal formé ou dupliqué conservent leurs constats (sans cible Locate ni correction) ; un seul champ inhabituel n'interrompt plus tout le lint du workflow.

## Captures d'écran

<div align="center">
<img src="../../assets/chat-ui.png" alt="Doctor chat interface">
</div>

<div align="center">
<img src="../../assets/doctor-side-bar.png" alt="Doctor sidebar">
</div>

## Installation

### ComfyUI-Manager

1. Ouvrez ComfyUI et cliquez sur **Manager**.
2. Sélectionnez **Install Custom Nodes**.
3. Recherchez `ComfyUI-Doctor`.
4. Installez-le puis redémarrez ComfyUI.

### Installation manuelle

```bash
cd ComfyUI/custom_nodes/
git clone https://github.com/rookiestar28/ComfyUI-Doctor.git
```

Redémarrez ComfyUI après le clone. Doctor devrait afficher ses diagnostics de démarrage et enregistrer l'entrée de sidebar `Doctor`.

## Utilisation de base

### Diagnostics automatiques

Après l'installation, Doctor enregistre passivement la sortie runtime de ComfyUI, détecte les tracebacks, fait correspondre les patterns d'erreur connus et affiche le dernier diagnostic dans la sidebar et le panneau de rapport droit optionnel.
Lorsque l'analyse LLM optionnelle est utilisée, Doctor construit le prompt context à partir de la même pipeline structurée qui gère la sanitization, le contexte de node, les execution logs, le workflow pruning et les informations système.

Le panneau droit **Rapport d'erreur** affiche le **Dernier diagnostic** avec sa **Suggestion** et **Localiser le nœud sur le canevas** ; la carte d'erreur correspondante de l'onglet **Discussion** ajoute **Analyser avec l'IA**.

<div align="center">
<img src="../../assets/error-report.png" alt="Doctor error report panel">
</div>

<div align="center">
<img src="../../assets/Analyze%20with%20AI.png" alt="Doctor chat error card with Locate Node on Canvas and Analyze with AI">
</div>

### Sidebar Doctor

Ouvrez **Doctor** dans la sidebar gauche de ComfyUI. La barre de titre affiche un voyant d'état, la version de Doctor et un lien **GitHub** ; vous changez de page avec **Discussion**, **Statistiques** et **Paramètres**. La sidebar et le panneau **Rapport d'erreur** suivent le thème clair ou sombre de ComfyUI.

- **Discussion** : consulter le dernier contexte d'erreur, utiliser **Localiser le nœud sur le canevas** ou **Analyser avec l'IA**, poser des questions de débogage complémentaires, appliquer une correction suggérée avec **Appliquer** dans le cadre **Correction suggérée**, arrêter une réponse en cours avec **Arrêter la génération** et utiliser **Régénérer le dernier** sous la réponse la plus récente.
- **Statistiques** : inspecter les tendances d'erreur récentes (**Statistiques d'erreurs**), **Diagnostics**, **Confiance et Santé**, telemetry controls et feedback tools (**Retour Rapide de la Communauté (GitHub PR)**). **Lancer le diagnostic** nomme toute vérification interrompue ou impossible à exécuter, et son score ne couvre que les vérifications terminées. Une seconde exécution est refusée tant qu'une autre est en cours. **Confirmer** et **Ignorer** sont conservés d'une exécution à l'autre.
- **Paramètres** : choisir la langue, le LLM provider, la base URL, le model, le privacy mode, le comportement auto-open et le credential storage côté serveur optionnel.
  Les paramètres sont regroupés en **Général** (langue et **Activer Doctor (redémarrage requis)**), **Connexion IA** et **Confidentialité et comportement**. **Enregistrer les paramètres** enregistre les modifications ; la plupart s'appliquent après un rafraîchissement de l'interface, et l'activation de Doctor nécessite un redémarrage. **Stockage avancé des clés (Côté serveur)** est une section repliée sous **Enregistrer les paramètres**.
  La base URL doit être une destination LLM approuvée sur le serveur ComfyUI : les providers officiels intégrés, Ollama/LM Studio en local, ou les URL que l'opérateur du serveur liste dans `DOCTOR_LLM_ALLOWED_BASE_URLS` (voir [Configuration and Security](../CONFIGURATION_SECURITY.md#llm-destinations)). Les clés stockées côté serveur ne sont envoyées qu'à leur destination d'origine.

**Localiser le nœud sur le canevas** et **Appliquer** n'agissent que sur le workflow d'où provient l'erreur. Si un autre workflow est ouvert, ils refusent avec un avis (« Cette erreur provient d'un autre workflow que celui ouvert actuellement » ou « Ce correctif concerne un autre workflow que celui ouvert actuellement »). Lorsque le workflow d'origine est inconnu, seul le contrôle de la classe du nœud s'applique.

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

Faites un clic droit sur le canvas, ajoutez **Smart Debug Node** et placez-le inline pour inspecter les données qui passent sans modifier la sortie du workflow.

## Configuration LLM optionnelle

Les cloud providers nécessitent un credential fourni via le session-only UI field, des variables d'environnement ou le server store optionnel protégé par admin. Les providers locaux comme Ollama et LMStudio peuvent fonctionner sans cloud credential.
Doctor normalise les formats provider-specific request/response pour OpenAI-compatible APIs, Anthropic et Ollama afin que chat, single-shot analysis, model listing et connectivity checks partagent le même comportement backend.
Le magasin serveur facultatif est **Stockage avancé des clés (Côté serveur)** dans les paramètres ; une fois ouvert, il indique d'où provient la clé de chaque provider (**Environnement**, **Serveur** ou **Aucune**).

<div align="center">
<img src="../../assets/key_store.png" alt="Doctor advanced key store">
</div>

Valeurs recommandées :

- Régler le **Mode de confidentialité** sur **De base (Recommandé)** ou **Strict (Confidentialité maximale)** pour les cloud providers.
- Utiliser des variables d'environnement pour les environnements partagés ou proches de la production.
- Définir `DOCTOR_ADMIN_TOKEN` et `DOCTOR_REQUIRE_ADMIN_TOKEN=1` sur les serveurs partagés. Saisir le jeton une fois par chargement de page dans **Stockage avancé des clés (Côté serveur)** ; n'utiliser que des caractères ASCII imprimables.
- Réserver le local-only loopback convenience mode à un usage desktop mono-utilisateur. Il fait confiance à l'adresse de la connexion entrante ; un reverse proxy sur la même machine fait donc paraître locales des requêtes distantes, et les tentatives d'administration échouées ne sont pas limitées en fréquence.

## Documentation

- [User Guide](../USER_GUIDE.md) : UI walkthrough, diagnostics, privacy modes, LLM setup et feedback flow.
- [Architecture](../ARCHITECTURE.md) : host startup, backend/frontend boundaries, data flows, security/storage boundaries et test lanes.
- [Configuration and Security](../CONFIGURATION_SECURITY.md) : environment variables, admin guard behavior, credential storage, outbound safety, telemetry et CSP notes.
- [API Reference](../API_REFERENCE.md) : endpoints publics Doctor et debugger.
- [OpenAPI Contract](../openapi.json) : machine-readable API contract.
- [Validation Guide](../VALIDATION.md) : commandes full-gate locales et lanes optionnelles focused, integration, stress, compatibility, coverage et audit.
- [Security Audit](../SECURITY_AUDIT.md) : quarterly audit cadence, report template, manual checks, optional external scanners et evidence handling.
- [Plugin Guide](../PLUGIN_GUIDE.md) : community plugin trust model et plugin authoring notes.
- [Plugin Migration](../PLUGIN_MIGRATION.md) : migration tooling pour plugin manifests et allowlists.
- [Outbound Safety](../OUTBOUND_SAFETY.md) : static checker et outbound request safety rules.
- [Contributing](../../CONTRIBUTING.md) : setup, development workflow, validation expectations et PR readiness.

## Patterns d'erreur pris en charge

Les patterns sont stockés sous forme de fichiers JSON dans `patterns/` et peuvent être mis à jour sans changement de code.

| Pack | Count |
| --- | ---: |
| Core builtin patterns | 22 |
| Community extension patterns | 36 |
| **Total** | **58** |

Les community packs couvrent actuellement les modes d'échec courants de ControlNet, LoRA, VAE, AnimateDiff, IPAdapter, FaceRestore, checkpoint, sampler, scheduler et CLIP.

## Validation

Pour la validation locale CI-parity, utilisez le full-test script du projet :

```powershell
powershell -File scripts/run_full_tests_windows.ps1
```

```bash
bash scripts/run_full_tests_linux.sh
```

Le full gate couvre supply-chain checks, secrets detection, pre-commit hooks, host-like startup validation, backend unit tests, frontend unit tests et frontend Playwright E2E tests. Consultez le [Validation Guide](../VALIDATION.md) pour les commandes staged explicites et les lanes optionnelles.

## Prérequis

- Environnement ComfyUI custom-node.
- Python 3.10 ou plus récent.
- Node.js pour le développement uniquement : 22.12 ou plus récent (22.x), ou 24.x, pour le full gate ; `npm test` seul (frontend E2E) fonctionne avec `>=18 <26`.
- Aucune runtime Python package dependency n'est requise au-delà de l'environnement bundled de ComfyUI et de la Python standard library.
- Doctor fonctionne lorsque ComfyUI est servi sous un sous-chemin de reverse proxy : tous les appels backend passent par l'API propre à l'hôte, le proxy doit donc transmettre `<base>/api/...`.

## Licence

MIT License

## Contribution

Les contributions aux patterns et à la documentation sont bienvenues. Pour les changements de code, exécutez le full validation gate avant d'ouvrir une pull request et évitez de committer l'état local généré, les logs, credentials ou fichiers internes de planning.
