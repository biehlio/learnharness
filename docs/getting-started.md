# Getting started

Download LearnHarness from [learnharness.ai](https://learnharness.ai) or [GitHub Releases](https://github.com/amosblomqvist/learnharness/releases). For running from source, see [Development](development.md).

## Connect models

Open **Settings → Providers** and configure a connection:

- **Provider API keys:** use your own account and pay that provider's rates.
- **Subscription connections:** ChatGPT, GitHub Copilot, and Grok use their respective sign-in flows and account limits. They do not silently fall back to API-key billing.
- **[Claude Code](claude-code.md):** use a separately installed and authenticated CLI. Its own configuration controls routing and billing; this is not a subscription-only guarantee.
- **[Custom endpoint](custom-providers.md):** connect one OpenAI-compatible server, including a local model server. LearnHarness does not install or download models.

Choose **Strong**, **Cheap**, and **Vision** models in Settings. There are no factory model selections. New sessions start with Strong; background roles use their assigned slots or role overrides. A model selected inside an existing session belongs to that session and does not change background-role choices.

If a model search has no matches, use **Refresh** under the no-match message to explicitly check Pi for new models from supported, configured API-key providers. The same refresh is available under **Settings → Agent → Model catalog**. It does not run automatically.

In the desktop setup dialog, a connected ChatGPT account can still have an unavailable model catalog. If setup reports that error, use **Retry** to reload the catalog once the connection recovers.

Optional web search supports Tavily, Brave, Exa, Firecrawl, and hosted Ollama search; configure a key for the engine you want to use. Research can still fetch known URLs without a search key. Dictation has separate engine setup below.

## Start a session

Choose **Teach** and describe what you want to understand. The agent probes your starting point, presents a plan, and teaches through explanations and checks. Reply naturally to accept or revise the plan.

Use the thinking fields to explain your reasoning, uncertainty, or reaction—not only your selected answer. You can type or dictate. Your confidence is self-reported, not an independent assessment.

Choose **Practice** for problems rather than a lesson. Start from selected graph material or describe material directly. Submit your thinking as you work; the model's committed solution is revealed when the problem concludes. Use **Next problem** when ready to continue.

Sessions are saved locally, including earlier messages when context is compacted. The [keyboard guide](keyboard.md) covers submission, focus, question controls, and cancellation.

To save a readable transcript, right-click a teaching or practice session in the sidebar and choose **Export as Markdown**. The export includes recorded learner answers, thinking (including reading notes and practice working), offered and selected question options (and any written Other answer), self-reported confidence when available, and the correct options, explanations, or reference answers revealed after submission. Session and message times use the server's local time zone (your machine in the desktop app), with a numeric UTC offset and seconds precision. It does not include model reasoning, image attachments, or separate side-question conversations. Older sessions may not have all these fields. Review the transcript for private information before sharing it.

## Dictation

1. Open **Settings → Providers → Dictation** and choose **Deepgram**, **ElevenLabs**, **OpenAI**, **Groq**, **Custom server**, or **Parakeet**. New installations require an explicit choice. Add the selected cloud engine’s API key, or explicitly download Parakeet’s host model, in its contextual controls; switching retains saved keys and preferences. Deepgram keys need the **Member role or higher** for [short-lived token minting](https://developers.deepgram.com/reference/auth/tokens/grant).
2. Choose a language for the selected provider. ElevenLabs starts with **Automatic** language detection; **Multilingual** enables language switching. Each engine remembers its own language choice, including your existing Deepgram locale. OpenAI, Groq and custom servers start independently with Automatic and use generic language hints; not every configured model supports every hint. Parakeet is Automatic-only for 25 supported European languages.
3. Use the microphone or **Mod+D** to start and stop. Review the text before sending. **Esc cancellation discards the pending transcript**; stop normally to keep it.

Deepgram and ElevenLabs audio streams from your browser directly to the selected provider using a temporary token. OpenAI records at most ten minutes of PCM in memory and transcribes after stop through the LearnHarness server using `gpt-transcribe`; API credits and model access are required (a ChatGPT subscription alone does not supply API quota). Groq reuses your Groq API key, with `whisper-large-v3-turbo` by default or `whisper-large-v3`. Custom servers use an OpenAI-compatible API base (include `/v1` if required) and a model name. Save the URL/model explicitly before optionally saving a dedicated server key. That key is bound to the exact normalized base; changing the URL clears it, even if you later switch back. Other provider keys are never used for custom transcription. **Localhost refers to the machine hosting LearnHarness**, not necessarily your browser device. Groq/custom also transcribe after stop with the same ten-minute limit. Audio is never written to disk. Your API key stays server-side. A Deepgram `403 Insufficient permissions` error while obtaining that token can mean the key's role is insufficient. Errors never trigger an engine fallback. Every recording freshly confirms routing with the server before opening the microphone. Failed settings saves or confirmation block capture.

Existing explicit Deepgram/ElevenLabs or upstream engine choices survive migration; a legacy Deepgram key also preserves that setup, but unrelated keys do not select dictation. Conflicting or malformed routing blocks recording until an explicit engine choice is saved successfully. That choice repairs invalid known routing/language values using English for Deepgram and Automatic for ElevenLabs/batch engines, while retaining valid independent and future settings. An upstream shared locale seeds Deepgram plus the explicitly selected batch engine’s effective hint (for example, `en-GB` → OpenAI `en`); other new batch engines start Automatic.

If finalization fails, only confirmed text is retained and Send stays blocked for that destination. **Dismiss error** keeps that text and unblocks Send; alternatively, complete a new recording successfully. Starting a retry, cancelling it, or opening credential settings does not acknowledge the failed recording.

### Managed host dictation

Select **Parakeet** in Settings → Providers → Dictation, then explicitly **Download** its approximately 670 MB model. Settings shows progress and offers **Cancel** or **Remove**; no model weights are bundled or fetched automatically. Audio is processed on the machine hosting LearnHarness, not necessarily your browser device. Parakeet detects its [25 supported languages automatically](parakeet-model.md). Its runtime and notices are included in the desktop app. Missing setup or transcription failure never switches to another engine.


## Use local files in a session

In the desktop app, use the paperclip's **Files** or **Folder** choice, or drag files/folders into the content area, to insert their local paths. Files supports any file type and multiple selections; Folder attaches one directory path, including an empty folder, without expanding or reading its contents. Newly picked or dropped known folders get a trailing directory separator so their Folder icon survives saved messages and reloads; files stay unchanged. Older unmarked paths are not retrospectively classified. The agent can then locate/read supported content on the machine running LearnHarness under the existing file-access guards; attaching a path does not grant permissions. This is **not an upload**: originals stay where they are. Ordinary browsers cannot expose these local paths through the picker or drag-and-drop; you can paste a full path instead.

The teacher can show a local raster image or request an annotated visual based on it. It can also annotate a figure on a page of a local PDF, such as a diagram on a lecture slide: the visual maker crops the figure from that page itself, so you don't have to screenshot it. Displayed/annotated pictures are saved as session-owned snapshots, so those saved results no longer depend on the original file. This does not snapshot every file attachment. Offline regression tests cover snapshot/payload behavior, not the quality of model-generated annotations.

File tools are read-only but have broad filesystem access under the server's user; they are not confined to a selected folder. The sensitive-path guard blocks known credential/private locations, not all sensitive content. Review what you make available: file content read by an agent may be sent to its configured model provider. See [file-access boundaries](architecture.md#file-access-and-external-services).

## Extract into the graph

For lessons, attach material to a session instead. Use the graph's **Extract files… → Files** or **Folder** picker for Markdown, plain text, or PDFs. This is a separate import flow, not the session's path attachments. Extract files accepts `.txt`, `.md`, `.markdown`, `.rst`, `.org`, `.adoc`, `.tex` and `.pdf` (any letter case); other extensions are turned away with a short message. Each supported file is uploaded for processing; folders organize imported sources.

In **Chains**, use a folder row's **New subfolder** button to name a child folder. Press Enter to create it or Escape to cancel. Drag sources or folders into the hierarchy to reorganize them. These folders are shared with the session sidebar; they do not move your original files or duplicate graph nodes.

- Files are limited to **25 MiB each**. Imports queue independently, with up to three files in flight.
- Within the accepted extensions, PDFs are recognized by their `%PDF-` header and converted locally, without OCR. Image-only pages are skipped and counted; scanner text can be inaccurate. Check the import's notices.
- Other files are read as UTF-8. A zero byte in the first 8 KiB causes rejection before source registration or model calls. This catches many binary files renamed to `.txt`, but is not complete binary detection; UTF-16 text is not decoded correctly and is often rejected. Save text as UTF-8.
- Imported text then goes through model-based proposition/chain extraction. Local PDF conversion does not make the whole import offline.
- Completed chunks survive later failures. Retry is explicit and reprocesses the file; unchanged content is not automatically skipped. The file queue does not survive a page reload.

The graph stores propositions and reasoning chains with source provenance, **not mastery scores**. A proposition's presence is not proof that you understood or retained it. Automatic session extraction can be disabled independently of graph rendering.

## Data, privacy, and usage

Chats, graph records, settings, and credentials live on your machine. Packaged desktop data normally lives under:

| OS | Learning-data folder |
| --- | --- |
| macOS | `~/Library/Application Support/LearnHarness/data` |
| Windows | `%APPDATA%\LearnHarness\data` |
| Linux | `$XDG_CONFIG_HOME/LearnHarness/data`, or `~/.config/LearnHarness/data` |

API-key files sit beside `data`, not inside it. They are plaintext with restrictive file permissions, not an encrypted vault. Keep complete profiles private; do not share credential files or raw debug captures in bug reports.

**Local storage does not mean local-only processing.** Configured models, subscription/CLI services, web research, and dictation can receive content. A local custom model is a separate setup choice, not an offline guarantee for other enabled services.

Click the context/cost row beneath the composer for Session stats. Dollar figures estimate known API costs; subscription, CLI, and custom-endpoint usage are not treated as free. See [context, caching, and costs](compaction-accounting.md) for the details.

Packaged apps support updates under **Settings → General**. Development builds do not run the updater. Report problems through [GitHub Issues](https://github.com/amosblomqvist/learnharness/issues), with reproduction steps and the app/OS version rather than private learning records or keys.
