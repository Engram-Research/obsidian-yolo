import { type ChildProcess, spawn } from 'child_process'
import * as net from 'net'

import { type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import {
  Editor,
  FuzzySuggestModal,
  MarkdownView,
  Notice,
  Plugin,
  TFile,
  TFolder,
  normalizePath,
  requestUrl,
} from 'obsidian'
import { getLanguage } from 'obsidian'

import { ChatView } from './ChatView'
import { ChatProps } from './components/chat-view/Chat'
import { InstallerUpdateRequiredModal } from './components/modals/InstallerUpdateRequiredModal'
import { CHAT_VIEW_TYPE } from './constants'
import { GraphView, GRAPH_VIEW_TYPE } from './views/GraphView'
import { ensureDefaultAssistantInSettings } from './core/agent/default-assistant'
import { AgentService } from './core/agent/service'
import { McpCoordinator } from './core/mcp/mcpCoordinator'
import type { McpManager } from './core/mcp/mcpManager'
import { RagAutoUpdateService } from './core/rag/ragAutoUpdateService'
import { RagCoordinator } from './core/rag/ragCoordinator'
import type { RAGEngine } from './core/rag/ragEngine'
import { DatabaseManager } from './database/DatabaseManager'
import { ChatManager } from './database/json/chat/ChatManager'
import type { ChatConversationMetadata } from './database/json/chat/types'
import { PGLiteAbortedException } from './database/exception'
import type { VectorManager } from './database/modules/vector/VectorManager'
import { ChatViewNavigator } from './features/chat/chatViewNavigator'
import { DiffReviewController } from './features/editor/diff-review/diffReviewController'
import { InlineEditController } from './features/editor/inline-edit/inlineEditController'
import type { InlineSuggestionGhostPayload } from './features/editor/inline-suggestion/inlineSuggestion'
import { InlineSuggestionController } from './features/editor/inline-suggestion/inlineSuggestionController'
import { QuickAskController } from './features/editor/quick-ask/quickAskController'
import { SelectionChatController } from './features/editor/selection-chat/selectionChatController'
import { selectionHighlightController } from './features/editor/selection-highlight/selectionHighlightController'
import type { QuickAskSelectionScope } from './features/editor/quick-ask/quickAsk.types'
import type { QuickAskLaunchMode } from './features/editor/quick-ask/quickAsk.types'
import {
  SmartSpaceController,
  SmartSpaceDraftState,
} from './features/editor/smart-space/smartSpaceController'
import { TabCompletionController } from './features/editor/tab-completion/tabCompletionController'
import { WriteAssistController } from './features/editor/write-assist/writeAssistController'
import { Language, createTranslationFunction } from './i18n'
import {
  SmartComposerSettings,
  smartComposerSettingsSchema,
} from './settings/schema/setting.types'
import { parseSmartComposerSettings } from './settings/schema/settings'
import { SmartComposerSettingTab } from './settings/SettingTab'
import type { ApplyViewState } from './types/apply-view.types'
import { ConversationOverrideSettings } from './types/conversation-settings.types'
import type { Mentionable } from './types/mentionable'
import { MentionableFile, MentionableFolder } from './types/mentionable'
import { editorStateToPlainText } from './components/chat-view/chat-input/utils/editor-state-to-plain-text'
import { getMentionableBlockData } from './utils/obsidian'
import { ensureBufferByteLengthCompat } from './utils/runtime/ensureBufferByteLengthCompat'

class ConversationSuggestModal extends FuzzySuggestModal<ChatConversationMetadata> {
  private conversations: ChatConversationMetadata[]
  private onSelectConversation: (conv: ChatConversationMetadata) => void

  constructor(
    app: import('obsidian').App,
    conversations: ChatConversationMetadata[],
    onSelect: (conv: ChatConversationMetadata) => void,
  ) {
    super(app)
    this.conversations = conversations
    this.onSelectConversation = onSelect
    this.setPlaceholder('Search conversations...')
  }

  getItems(): ChatConversationMetadata[] {
    return this.conversations
  }

  getItemText(item: ChatConversationMetadata): string {
    const date = new Date(item.updatedAt)
    const dateStr = date.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
    return `${item.title || 'Untitled'} — ${dateStr}`
  }

  onChooseItem(item: ChatConversationMetadata): void {
    this.onSelectConversation(item)
  }
}

export default class SmartComposerPlugin extends Plugin {
  settings: SmartComposerSettings
  initialChatProps?: ChatProps // TODO: change this to use view state like ApplyView
  settingsChangeListeners: ((newSettings: SmartComposerSettings) => void)[] = []
  mcpManager: McpManager | null = null
  dbManager: DatabaseManager | null = null
  private dbManagerInitPromise: Promise<DatabaseManager> | null = null
  private timeoutIds: ReturnType<typeof setTimeout>[] = [] // Use ReturnType instead of number
  private pgliteResourcePath?: string
  private isContinuationInProgress = false
  private activeAbortControllers: Set<AbortController> = new Set()
  private tabCompletionController: TabCompletionController | null = null
  private inlineSuggestionController: InlineSuggestionController | null = null
  private diffReviewController: DiffReviewController | null = null
  private smartSpaceDraftState: SmartSpaceDraftState = null
  private smartSpaceController: SmartSpaceController | null = null
  // Selection chat state
  private selectionChatController: SelectionChatController | null = null
  private chatViewNavigator: ChatViewNavigator | null = null
  private ragAutoUpdateService: RagAutoUpdateService | null = null
  private ragCoordinator: RagCoordinator | null = null
  private mcpCoordinator: McpCoordinator | null = null
  private writeAssistController: WriteAssistController | null = null
  private inlineEditController: InlineEditController | null = null
  // Model list cache for provider model fetching
  private modelListCache: Map<string, { models: string[]; timestamp: number }> =
    new Map()
  // Quick Ask state
  private quickAskController: QuickAskController | null = null
  private agentService: AgentService | null = null
  // LightRAG server lifecycle
  lightRagProcess: ChildProcess | null = null
  lightRagStatusBarEl: HTMLElement | null = null
  lightRagHeartbeatInterval: ReturnType<typeof setInterval> | null = null

  getSmartSpaceDraftState(): SmartSpaceDraftState {
    return this.smartSpaceDraftState
  }

  setSmartSpaceDraftState(state: SmartSpaceDraftState) {
    this.smartSpaceDraftState = state
  }

  // Get cached model list for a provider
  getCachedModelList(providerId: string): string[] | null {
    const cached = this.modelListCache.get(providerId)
    if (cached) {
      return cached.models
    }
    return null
  }

  // Set model list cache for a provider
  setCachedModelList(providerId: string, models: string[]): void {
    this.modelListCache.set(providerId, {
      models,
      timestamp: Date.now(),
    })
  }

  // Clear all model list cache (called when settings modal closes)
  clearModelListCache(): void {
    this.modelListCache.clear()
  }

  private resolvePgliteResourcePath(): string {
    if (!this.pgliteResourcePath) {
      // manifest.dir already contains the full plugin directory path (relative to vault)
      // e.g.: .obsidian/plugins/obsidian-smart-composer or .obsidian/plugins/yolo
      const pluginDir = this.manifest.dir
      if (pluginDir) {
        this.pgliteResourcePath = normalizePath(`${pluginDir}/vendor/pglite`)
      } else {
        // If manifest.dir doesn't exist, use manifest.id as fallback
        const configDir = this.app.vault.configDir
        this.pgliteResourcePath = normalizePath(
          `${configDir}/plugins/${this.manifest.id}/vendor/pglite`,
        )
      }
    }
    return this.pgliteResourcePath
  }

  // Compute a robust panel anchor position just below the caret line
  private getCaretPanelPosition(
    editor: Editor,
    dy = 8,
  ): { x: number; y: number } | undefined {
    try {
      const view = this.getEditorView(editor)
      if (!view) return undefined
      const head = view.state.selection.main.head
      const rect = view.coordsAtPos(head)
      if (!rect) return undefined
      const base = typeof rect.bottom === 'number' ? rect.bottom : rect.top
      if (typeof base !== 'number') return undefined
      const y = base + dy
      return { x: rect.left, y }
    } catch {
      // ignore
    }
    return undefined
  }

  private getSmartSpaceController(): SmartSpaceController {
    if (!this.smartSpaceController) {
      this.smartSpaceController = new SmartSpaceController({
        plugin: this,
        getSettings: () => this.settings,
        getActiveMarkdownView: () =>
          this.app.workspace.getActiveViewOfType(MarkdownView),
        getEditorView: (editor) => this.getEditorView(editor),
        clearPendingSelectionRewrite: () => {
          this.selectionChatController?.clearPendingSelectionRewrite()
        },
      })
    }
    return this.smartSpaceController
  }

  private getQuickAskController(): QuickAskController {
    if (!this.quickAskController) {
      this.quickAskController = new QuickAskController({
        plugin: this,
        getSettings: () => this.settings,
        getActiveMarkdownView: () =>
          this.app.workspace.getActiveViewOfType(MarkdownView),
        getEditorView: (editor) => this.getEditorView(editor),
        getActiveFileTitle: () =>
          this.app.workspace.getActiveFile()?.basename?.trim() ?? '',
        closeSmartSpace: () => this.closeSmartSpace(),
        pinSelectionHighlight: (view) =>
          selectionHighlightController.pinCurrentSelection(view),
        clearSelectionHighlight: (view) =>
          selectionHighlightController.clearHighlight(view),
      })
    }
    return this.quickAskController
  }

  private closeSmartSpace() {
    this.getSmartSpaceController().close()
  }

  private showSmartSpace(
    editor: Editor,
    view: EditorView,
    showQuickActions = true,
  ) {
    this.getSmartSpaceController().show(editor, view, showQuickActions)
  }

  // Quick Ask methods
  private closeQuickAsk() {
    this.getQuickAskController().close()
  }

  private showQuickAsk(editor: Editor, view: EditorView) {
    const selectionOptions = this.getQuickAskSelectionOptions(editor)
    if (selectionOptions) {
      this.getQuickAskController().showWithOptions(
        editor,
        view,
        selectionOptions,
      )
      return
    }

    this.getQuickAskController().show(editor, view)
  }

  private getQuickAskSelectionOptions(editor: Editor) {
    const selectedText = editor.getSelection()
    if (!selectedText || selectedText.trim().length === 0) {
      return undefined
    }

    const markdownView = this.app.workspace.getActiveViewOfType(MarkdownView)
    if (!markdownView) {
      return undefined
    }

    const data = getMentionableBlockData(editor, markdownView)
    if (!data) {
      return undefined
    }

    const mentionable = {
      type: 'block',
      ...data,
      source: 'selection',
    } as const

    return {
      initialMentionables: [mentionable],
      editContextText: selectedText,
      editSelectionFrom: editor.getCursor('from'),
      selectionScope: {
        mentionable,
        selectionFrom: editor.getCursor('from'),
      } satisfies QuickAskSelectionScope,
    }
  }

  private showQuickAskWithAutoSend(
    editor: Editor,
    view: EditorView,
    options: {
      prompt: string
      mentionables: Mentionable[]
      selectionScope?: QuickAskSelectionScope
    },
  ) {
    this.getQuickAskController().showWithAutoSend(editor, view, options)
  }

  private showQuickAskWithOptions(
    editor: Editor,
    view: EditorView,
    options: {
      initialPrompt?: string
      initialMentionables?: Mentionable[]
      initialMode?: QuickAskLaunchMode
      initialInput?: string
      editContextText?: string
      editSelectionFrom?: { line: number; ch: number }
      selectionScope?: QuickAskSelectionScope
      autoSend?: boolean
    },
  ) {
    this.getQuickAskController().showWithOptions(editor, view, options)
  }

  private createQuickAskTriggerExtension(): Extension {
    return this.getQuickAskController().createTriggerExtension()
  }

  // Selection Chat methods
  private getSelectionChatController(): SelectionChatController {
    if (!this.selectionChatController) {
      this.selectionChatController = new SelectionChatController({
        plugin: this,
        app: this.app,
        getSettings: () => this.settings,
        t: (key, fallback) => this.t(key, fallback),
        getEditorView: (editor) => this.getEditorView(editor),
        showQuickAskWithOptions: (editor, view, options) =>
          this.showQuickAskWithOptions(editor, view, options),
        showQuickAskWithAutoSend: (editor, view, options) =>
          this.showQuickAskWithAutoSend(editor, view, options),
        openChatWithSelectionAndPrefill: async (selectedBlock, text) => {
          await this.getChatViewNavigator().openChatWithSelectionAndPrefill(
            selectedBlock,
            text,
          )
        },
        addSelectionToSidebarChat: async (selectedBlock) => {
          await this.getChatViewNavigator().addSelectionBlockToChat(
            selectedBlock,
          )
        },
        isSmartSpaceOpen: () => this.smartSpaceController?.isOpen() ?? false,
        pinSelectionHighlight: (view) =>
          selectionHighlightController.pinCurrentSelection(view),
        clearSelectionHighlight: (view) =>
          selectionHighlightController.clearHighlight(view),
      })
    }
    return this.selectionChatController
  }

  private initializeSelectionChat() {
    this.getSelectionChatController().initialize()
  }

  private getChatViewNavigator(): ChatViewNavigator {
    if (!this.chatViewNavigator) {
      this.chatViewNavigator = new ChatViewNavigator({ plugin: this })
    }
    return this.chatViewNavigator
  }

  private getRagAutoUpdateService(): RagAutoUpdateService {
    if (!this.ragAutoUpdateService) {
      this.ragAutoUpdateService = new RagAutoUpdateService({
        getSettings: () => this.settings,
        setSettings: (settings) => this.setSettings(settings),
        getRagEngine: () => this.getRagCoordinator().getRagEngine(),
        t: (key, fallback) => this.t(key, fallback),
      })
    }
    return this.ragAutoUpdateService
  }

  private getRagCoordinator(): RagCoordinator {
    if (!this.ragCoordinator) {
      this.ragCoordinator = new RagCoordinator({
        app: this.app,
        getSettings: () => this.settings,
        getDbManager: () => this.getDbManager(),
      })
    }
    return this.ragCoordinator
  }

  private getMcpCoordinator(): McpCoordinator {
    if (!this.mcpCoordinator) {
      this.mcpCoordinator = new McpCoordinator({
        app: this.app,
        getSettings: () => this.settings,
        openApplyReview: (state) => this.openApplyReview(state),
        registerSettingsListener: (
          listener: (settings: SmartComposerSettings) => void,
        ) => this.addSettingsChangeListener(listener),
      })
    }
    return this.mcpCoordinator
  }

  private createSmartSpaceTriggerExtension(): Extension {
    return this.getSmartSpaceController().createTriggerExtension()
  }

  private getActiveConversationOverrides():
    | ConversationOverrideSettings
    | undefined {
    const leaves = this.app.workspace.getLeavesOfType(CHAT_VIEW_TYPE)
    for (const leaf of leaves) {
      const view = leaf.view
      if (
        view instanceof ChatView &&
        typeof view.getCurrentConversationOverrides === 'function'
      ) {
        return view.getCurrentConversationOverrides()
      }
    }
    return undefined
  }

  private getActiveConversationModelId(): string | undefined {
    const leaves = this.app.workspace.getLeavesOfType(CHAT_VIEW_TYPE)
    for (const leaf of leaves) {
      const view = leaf.view
      if (
        view instanceof ChatView &&
        typeof view.getCurrentConversationModelId === 'function'
      ) {
        const modelId = view.getCurrentConversationModelId()
        if (modelId) return modelId
      }
    }
    return undefined
  }

  private resolveContinuationParams(overrides?: ConversationOverrideSettings): {
    temperature?: number
    topP?: number
    stream: boolean
    useVaultSearch: boolean
  } {
    const continuation = this.settings.continuationOptions ?? {}

    const temperature =
      typeof continuation.temperature === 'number'
        ? continuation.temperature
        : typeof overrides?.temperature === 'number'
          ? overrides.temperature
          : undefined

    const overrideTopP = overrides?.top_p
    const topP =
      typeof continuation.topP === 'number'
        ? continuation.topP
        : typeof overrideTopP === 'number'
          ? overrideTopP
          : undefined

    const stream =
      typeof continuation.stream === 'boolean'
        ? continuation.stream
        : typeof overrides?.stream === 'boolean'
          ? overrides.stream
          : true

    const useVaultSearch =
      typeof continuation.useVaultSearch === 'boolean'
        ? continuation.useVaultSearch
        : typeof overrides?.useVaultSearch === 'boolean'
          ? overrides.useVaultSearch
          : Boolean(this.settings.ragOptions?.enabled)

    return { temperature, topP, stream, useVaultSearch }
  }

  private resolveObsidianLanguage(): Language {
    const rawLanguage = String(getLanguage() ?? '')
      .trim()
      .toLowerCase()
    if (rawLanguage.startsWith('zh')) return 'zh'
    if (rawLanguage.startsWith('it')) return 'it'
    return 'en'
  }

  get t() {
    return createTranslationFunction(this.resolveObsidianLanguage())
  }

  private cancelAllAiTasks() {
    if (this.activeAbortControllers.size === 0) {
      this.isContinuationInProgress = false
      return
    }
    for (const controller of Array.from(this.activeAbortControllers)) {
      try {
        controller.abort()
      } catch {
        // Ignore abort errors; controllers may already be settled.
      }
    }
    this.activeAbortControllers.clear()
    this.isContinuationInProgress = false
    this.tabCompletionController?.cancelRequest()
    this.agentService?.abortAll()
  }

  getAgentService(): AgentService {
    if (!this.agentService) {
      this.agentService = new AgentService()
    }
    return this.agentService
  }

  private getEditorView(editor: Editor | null | undefined): EditorView | null {
    if (!editor) return null
    if (this.isEditorWithCodeMirror(editor)) {
      const { cm } = editor
      if (cm instanceof EditorView) {
        return cm
      }
    }
    return null
  }

  private isEditorWithCodeMirror(
    editor: Editor,
  ): editor is Editor & { cm?: EditorView } {
    if (typeof editor !== 'object' || editor === null || !('cm' in editor)) {
      return false
    }
    const maybeEditor = editor as Editor & { cm?: EditorView }
    return maybeEditor.cm instanceof EditorView
  }

  private ensureInlineSuggestionExtension(view: EditorView) {
    this.getInlineSuggestionController().ensureInlineSuggestionExtension(view)
  }

  private setInlineSuggestionGhost(
    view: EditorView,
    payload: InlineSuggestionGhostPayload,
  ) {
    this.getInlineSuggestionController().setInlineSuggestionGhost(view, payload)
  }

  private showThinkingIndicator(
    view: EditorView,
    from: number,
    label: string,
    snippet?: string,
  ) {
    this.getInlineSuggestionController().showThinkingIndicator(
      view,
      from,
      label,
      snippet,
    )
  }

  private hideThinkingIndicator(view: EditorView) {
    this.getInlineSuggestionController().hideThinkingIndicator(view)
  }

  private getTabCompletionController(): TabCompletionController {
    if (!this.tabCompletionController) {
      const inlineSuggestionController = this.getInlineSuggestionController()
      this.tabCompletionController = new TabCompletionController({
        getSettings: () => this.settings,
        setSettings: (newSettings) => this.setSettings(newSettings),
        getEditorView: (editor) => this.getEditorView(editor),
        getActiveMarkdownView: () =>
          this.app.workspace.getActiveViewOfType(MarkdownView),
        getActiveConversationOverrides: () =>
          this.getActiveConversationOverrides(),
        resolveContinuationParams: (overrides) =>
          this.resolveContinuationParams(overrides),
        getActiveFileTitle: () =>
          this.app.workspace.getActiveFile()?.basename?.trim() ?? '',
        setInlineSuggestionGhost: (view, payload) =>
          inlineSuggestionController.setInlineSuggestionGhost(view, payload),
        clearInlineSuggestion: () =>
          inlineSuggestionController.clearInlineSuggestion(),
        setActiveInlineSuggestion: (suggestion) =>
          inlineSuggestionController.setActiveInlineSuggestion(suggestion),
        addAbortController: (controller) =>
          this.activeAbortControllers.add(controller),
        removeAbortController: (controller) =>
          this.activeAbortControllers.delete(controller),
        isContinuationInProgress: () => this.isContinuationInProgress,
      })
    }
    return this.tabCompletionController
  }

  private getInlineSuggestionController(): InlineSuggestionController {
    if (!this.inlineSuggestionController) {
      this.inlineSuggestionController = new InlineSuggestionController({
        getEditorView: (editor) => this.getEditorView(editor),
        getTabCompletionController: () => this.getTabCompletionController(),
      })
    }
    return this.inlineSuggestionController
  }

  private getDiffReviewController(): DiffReviewController {
    if (!this.diffReviewController) {
      this.diffReviewController = new DiffReviewController({
        plugin: this,
        getActiveMarkdownView: () =>
          this.app.workspace.getActiveViewOfType(MarkdownView),
        getEditorView: (editor) => this.getEditorView(editor),
      })
    }
    return this.diffReviewController
  }

  private getInlineEditController(): InlineEditController {
    if (!this.inlineEditController) {
      this.inlineEditController = new InlineEditController({
        plugin: this,
        getSettings: () => this.settings,
        getActiveMarkdownView: () =>
          this.app.workspace.getActiveViewOfType(MarkdownView),
        getEditorView: (editor) => this.getEditorView(editor),
        openApplyReview: (state) => this.openApplyReview(state),
        addAbortController: (controller) =>
          this.activeAbortControllers.add(controller),
        removeAbortController: (controller) =>
          this.activeAbortControllers.delete(controller),
      })
    }
    return this.inlineEditController
  }

  async openApplyReview(state: ApplyViewState): Promise<boolean> {
    const opened = this.getDiffReviewController().openReview(state)
    if (opened) return true

    const markdownLeaves = this.app.workspace.getLeavesOfType('markdown')
    const targetLeaf = markdownLeaves.find((leaf) => {
      const view = leaf.view
      if (!(view instanceof MarkdownView)) return false
      return view.file?.path === state.file.path
    })

    if (targetLeaf?.view instanceof MarkdownView) {
      this.app.workspace.setActiveLeaf(targetLeaf, { focus: true })
      const openedInTarget = this.getDiffReviewController().openReviewInView(
        targetLeaf.view,
        state,
      )
      if (openedInTarget) return true
    }

    const leaf = this.app.workspace.getLeaf(false)
    await leaf?.openFile(state.file, { active: true })
    const openedAfterFocus = this.getDiffReviewController().openReview(state)
    if (openedAfterFocus) return true

    new Notice('Please open the target file first.')
    return false
  }

  private getWriteAssistController(): WriteAssistController {
    if (!this.writeAssistController) {
      this.writeAssistController = new WriteAssistController({
        app: this.app,
        getSettings: () => this.settings,
        setSettings: (newSettings) => this.setSettings(newSettings),
        t: (key, fallback) => this.t(key, fallback),
        getActiveConversationOverrides: () =>
          this.getActiveConversationOverrides(),
        resolveContinuationParams: (overrides) =>
          this.resolveContinuationParams(overrides),
        getRagEngine: () => this.getRAGEngine(),
        getEditorView: (editor) => this.getEditorView(editor),
        closeSmartSpace: () => this.closeSmartSpace(),
        registerTimeout: (callback, timeout) =>
          this.registerTimeout(callback, timeout),
        addAbortController: (controller) =>
          this.activeAbortControllers.add(controller),
        removeAbortController: (controller) =>
          this.activeAbortControllers.delete(controller),
        setContinuationInProgress: (value) => {
          this.isContinuationInProgress = value
        },
        cancelAllAiTasks: () => this.cancelAllAiTasks(),
        clearInlineSuggestion: () => this.clearInlineSuggestion(),
        ensureInlineSuggestionExtension: (view) =>
          this.ensureInlineSuggestionExtension(view),
        setInlineSuggestionGhost: (view, payload) =>
          this.setInlineSuggestionGhost(view, payload),
        showThinkingIndicator: (view, from, label, snippet) =>
          this.showThinkingIndicator(view, from, label, snippet),
        hideThinkingIndicator: (view) => this.hideThinkingIndicator(view),
        setContinuationSuggestion: (params) =>
          this.getInlineSuggestionController().setContinuationSuggestion(
            params,
          ),
        openApplyReview: (state) => this.openApplyReview(state),
      })
    }
    return this.writeAssistController
  }

  private cancelTabCompletionRequest() {
    this.tabCompletionController?.cancelRequest()
  }

  private clearTabCompletionTimer() {
    this.tabCompletionController?.clearTimer()
  }

  private clearInlineSuggestion() {
    this.inlineSuggestionController?.clearInlineSuggestion()
  }

  private handleTabCompletionEditorChange(editor: Editor) {
    this.getTabCompletionController().handleEditorChange(editor)
  }

  private async handleCustomRewrite(
    editor: Editor,
    customPrompt?: string,
    preSelectedText?: string,
    preSelectionFrom?: { line: number; ch: number },
  ) {
    return this.getWriteAssistController().handleCustomRewrite(
      editor,
      customPrompt,
      preSelectedText,
      preSelectionFrom,
    )
  }

  // --- LightRAG Server Lifecycle ---

  async startLightRagServer(): Promise<void> {
    const lightRagSettings = this.settings.lightRag
    if (!lightRagSettings) return

    const workDir = lightRagSettings.workDir
    const port = lightRagSettings.port ?? 9621
    const command = lightRagSettings.command || 'lightrag-server'

    if (!workDir) {
      new Notice('LightRAG: Working directory not configured.')
      return
    }

    // Check if port is already in use
    const inUse = await this.isPortInUse(port)
    if (inUse) {
      console.log(`[YOLO] Port ${port} already in use, assuming LightRAG is running.`)
      this.updateLightRagStatus('healthy')
      return
    }

    // Write .env config to workDir
    try {
      const envContent = this.generateLightRagEnvConfig()
      const fs = require('fs')
      const path = require('path')
      const adapter = this.app.vault.adapter as { basePath?: string }
      let fullWorkDir: string
      if (path.isAbsolute(workDir)) {
        fullWorkDir = workDir
      } else if (adapter.basePath) {
        fullWorkDir = path.join(adapter.basePath, workDir)
      } else {
        fullWorkDir = workDir
      }

      if (!fs.existsSync(fullWorkDir)) {
        fs.mkdirSync(fullWorkDir, { recursive: true })
      }

      if (envContent.trim()) {
        fs.writeFileSync(path.join(fullWorkDir, '.env'), envContent)
      }

      this.updateLightRagStatus('starting')

      const args = [
        '--port', String(port),
        '--working-dir', fullWorkDir,
        '--workers', '1',
      ]

      this.lightRagProcess = spawn(command, args, {
        cwd: fullWorkDir,
        stdio: 'pipe',
        shell: true,
      })

      this.lightRagProcess.stdout?.on('data', (data: Buffer) => {
        console.log(`[LightRAG] ${data.toString().trim()}`)
      })

      this.lightRagProcess.stderr?.on('data', (data: Buffer) => {
        console.warn(`[LightRAG] ${data.toString().trim()}`)
      })

      this.lightRagProcess.on('exit', (code: number | null) => {
        console.log(`[LightRAG] Process exited with code ${code}`)
        this.lightRagProcess = null
        this.updateLightRagStatus('offline')
      })

      // Poll for port readiness
      let attempts = 0
      const maxAttempts = 30
      while (attempts < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 1000))
        const ready = await this.isPortInUse(port)
        if (ready) {
          this.updateLightRagStatus('healthy')
          new Notice('LightRAG server started successfully.')
          return
        }
        attempts++
      }

      new Notice('LightRAG server failed to start within timeout.')
      this.updateLightRagStatus('offline')
    } catch (error) {
      console.error('[YOLO] Failed to start LightRAG server:', error)
      new Notice(`LightRAG start failed: ${String(error)}`)
      this.updateLightRagStatus('offline')
    }
  }

  async stopLightRagServer(): Promise<void> {
    if (!this.lightRagProcess) return

    try {
      const pid = this.lightRagProcess.pid
      this.lightRagProcess.kill()

      // On Windows, also run taskkill to ensure child processes are killed
      if (process.platform === 'win32' && pid) {
        try {
          const { execSync } = require('child_process')
          execSync(`taskkill /F /T /PID ${pid}`, { stdio: 'pipe' })
        } catch {
          // Process may already be dead
        }
      }
    } catch (error) {
      console.warn('[YOLO] Error stopping LightRAG:', error)
    }

    this.lightRagProcess = null
    this.updateLightRagStatus('offline')
  }

  async restartLightRagServer(): Promise<void> {
    await this.stopLightRagServer()
    await new Promise((resolve) => setTimeout(resolve, 2000))
    await this.startLightRagServer()
  }

  async checkLightRagHealth(): Promise<void> {
    const port = this.settings.lightRag?.port ?? 9621
    try {
      const response = await requestUrl({
        url: `http://localhost:${port}/health`,
        method: 'GET',
      })
      if (response.status === 200) {
        this.updateLightRagStatus('healthy')
      } else {
        this.updateLightRagStatus('offline')
      }
    } catch {
      if (this.lightRagProcess) {
        this.updateLightRagStatus('starting')
      } else {
        this.updateLightRagStatus('offline')
      }
    }
  }

  generateLightRagEnvConfig(): string {
    const s = this.settings.lightRag
    if (!s) return ''

    const lines: string[] = []

    if (s.modelId) {
      lines.push(`LLM_MODEL=${s.modelId}`)
    }
    if (s.embeddingModelId) {
      lines.push(`EMBEDDING_MODEL=${s.embeddingModelId}`)
    }
    if (s.summaryLanguage) {
      lines.push(`SUMMARY_LANGUAGE=${s.summaryLanguage}`)
    }
    if (s.chunkSize) {
      lines.push(`CHUNK_SIZE=${s.chunkSize}`)
    }
    if (s.chunkOverlap) {
      lines.push(`CHUNK_OVERLAP=${s.chunkOverlap}`)
    }
    if (s.maxAsync) {
      lines.push(`MAX_ASYNC=${s.maxAsync}`)
    }
    if (s.useCustomEntityTypes && s.entityTypes) {
      lines.push(`ENTITY_TYPES=${s.entityTypes}`)
    }

    // Try to map YOLO provider settings to LightRAG bindings
    const providers = this.settings.providers ?? []
    for (const provider of providers) {
      if (provider.type === 'openai' && provider.apiKey) {
        lines.push(`LLM_BINDING=openai`)
        lines.push(`LLM_BINDING_HOST=https://api.openai.com/v1`)
        lines.push(`OPENAI_API_KEY=${provider.apiKey}`)
        break
      }
      if (provider.type === 'anthropic' && provider.apiKey) {
        lines.push(`LLM_BINDING=anthropic`)
        lines.push(`ANTHROPIC_API_KEY=${provider.apiKey}`)
        break
      }
      if (provider.type === 'ollama') {
        lines.push(`LLM_BINDING=ollama`)
        lines.push(`LLM_BINDING_HOST=${provider.baseUrl || 'http://localhost:11434'}`)
        break
      }
    }

    // Append custom env lines
    if (s.customEnv) {
      lines.push('')
      lines.push(s.customEnv)
    }

    return lines.join('\n')
  }

  isPortInUse(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = new net.Socket()
      socket.setTimeout(1000)
      socket.on('connect', () => {
        socket.destroy()
        resolve(true)
      })
      socket.on('timeout', () => {
        socket.destroy()
        resolve(false)
      })
      socket.on('error', () => {
        socket.destroy()
        resolve(false)
      })
      socket.connect(port, '127.0.0.1')
    })
  }

  private updateLightRagStatus(
    status: 'healthy' | 'starting' | 'offline',
  ): void {
    if (!this.lightRagStatusBarEl) return

    const dotColors: Record<string, string> = {
      healthy: '#22c55e',
      starting: '#eab308',
      offline: '#ef4444',
    }

    this.lightRagStatusBarEl.empty()
    const dot = this.lightRagStatusBarEl.createSpan()
    dot.style.display = 'inline-block'
    dot.style.width = '8px'
    dot.style.height = '8px'
    dot.style.borderRadius = '50%'
    dot.style.backgroundColor = dotColors[status]
    dot.style.marginRight = '4px'

    this.lightRagStatusBarEl.createSpan({ text: 'LightRAG' })
  }

  async monitorPipeline(): Promise<void> {
    const port = this.settings.lightRag?.port ?? 9621
    const notice = new Notice('LightRAG: Processing documents...', 0)

    const poll = async () => {
      try {
        const response = await requestUrl({
          url: `http://localhost:${port}/documents/pipeline_status`,
          method: 'GET',
        })
        const data = response.json as {
          status?: string
          progress?: number
          total?: number
        }

        if (data.status === 'complete' || data.status === 'idle') {
          notice.setMessage('LightRAG: Document processing complete.')
          setTimeout(() => notice.hide(), 2000)
          return
        }

        const progress = data.progress ?? 0
        const total = data.total ?? 0
        notice.setMessage(
          `LightRAG: Processing documents... ${progress}/${total}`,
        )
        setTimeout(poll, 1500)
      } catch {
        notice.setMessage('LightRAG: Pipeline status unavailable.')
        setTimeout(() => notice.hide(), 2000)
      }
    }

    await poll()
  }

  // --- End LightRAG Server Lifecycle ---

  async onload() {
    ensureBufferByteLengthCompat()

    await this.loadSettings()

    this.registerView(CHAT_VIEW_TYPE, (leaf) => new ChatView(leaf, this))
    this.registerView(GRAPH_VIEW_TYPE, (leaf) => new GraphView(leaf, this))

    this.registerEditorExtension(selectionHighlightController.createExtension())
    this.registerEditorExtension(this.createSmartSpaceTriggerExtension())
    this.registerEditorExtension(this.createQuickAskTriggerExtension())
    this.registerEditorExtension(
      this.getTabCompletionController().createTriggerExtension(),
    )

    // This creates an icon in the left ribbon.
    this.addRibbonIcon('wand-sparkles', this.t('commands.openChat'), () => {
      void this.openChatView()
    })

    // This adds a simple command that can be triggered anywhere
    this.addCommand({
      id: 'open-new-chat',
      name: this.t('commands.openChat'),
      callback: () => {
        void this.openChatView(true)
      },
    })

    this.addCommand({
      id: 'toggle-chat-window',
      name: 'Toggle Chat Window',
      callback: () => {
        const leaves = this.app.workspace.getLeavesOfType(CHAT_VIEW_TYPE)
        if (leaves.length > 0) {
          // Already open — close all chat windows
          leaves.forEach(leaf => leaf.detach())
        } else {
          // Not open — open it
          void this.openChatView()
        }
      },
    })

    // Global ESC to cancel any ongoing AI continuation/rewrite
    this.registerDomEvent(document, 'keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Do not prevent default so other ESC behaviors (close modals, etc.) still work
        this.cancelAllAiTasks()
      }
    })

    this.addCommand({
      id: 'add-selection-to-chat',
      name: this.t('commands.addSelectionToChat'),
      editorCallback: (editor: Editor, view: MarkdownView) => {
        void this.addSelectionToChat(editor, view)
      },
    })

    this.addCommand({
      id: 'trigger-smart-space',
      name: this.t('commands.triggerSmartSpace'),
      editorCallback: (editor: Editor) => {
        const cmView = this.getEditorView(editor)
        if (!cmView) return
        this.showSmartSpace(editor, cmView, true)
      },
    })

    this.addCommand({
      id: 'trigger-quick-ask',
      name: this.t('commands.triggerQuickAsk'),
      editorCallback: (editor: Editor) => {
        const cmView = this.getEditorView(editor)
        if (!cmView) return
        this.showQuickAsk(editor, cmView)
      },
    })

    this.addCommand({
      id: 'trigger-tab-completion',
      name: this.t('commands.triggerTabCompletion'),
      editorCallback: (editor: Editor) => {
        const cmView = this.getEditorView(editor)
        if (!cmView) return
        const cursorOffset = cmView.state.selection.main.head
        void this.getTabCompletionController().run(editor, cursorOffset)
      },
    })

    this.addCommand({
      id: 'inline-edit',
      name: 'Inline Edit (Ctrl+K)',
      hotkeys: [{ modifiers: ['Mod'], key: 'k' }],
      editorCallback: (editor: Editor) => {
        const cmView = this.getEditorView(editor)
        if (!cmView) return
        this.getInlineEditController().show(editor, cmView)
      },
    })

    this.addCommand({
      id: 'accept-inline-suggestion',
      name: this.t('commands.acceptInlineSuggestion'),
      editorCallback: (editor: Editor) => {
        const cmView = this.getEditorView(editor)
        if (!cmView) return
        this.getInlineSuggestionController().tryAcceptInlineSuggestionFromView(
          cmView,
        )
      },
    })

    // Register file context menu for adding file/folder to chat
    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file) => {
        if (file instanceof TFile) {
          menu.addItem((item) => {
            item
              .setTitle(this.t('commands.addFileToChat'))
              .setIcon('message-square-plus')
              .onClick(async () => {
                await this.addFileToChat(file)
              })
          })
        } else if (file instanceof TFolder) {
          menu.addItem((item) => {
            item
              .setTitle(this.t('commands.addFolderToChat'))
              .setIcon('message-square-plus')
              .onClick(async () => {
                await this.addFolderToChat(file)
              })
          })
        }
      }),
    )

    // Auto update: listen to vault file changes and schedule incremental index updates
    this.registerEvent(
      this.app.vault.on('create', (file) =>
        this.getRagAutoUpdateService().onVaultFileChanged(file),
      ),
    )
    this.registerEvent(
      this.app.vault.on('modify', (file) =>
        this.getRagAutoUpdateService().onVaultFileChanged(file),
      ),
    )
    this.registerEvent(
      this.app.vault.on('delete', (file) =>
        this.getRagAutoUpdateService().onVaultFileChanged(file),
      ),
    )
    this.registerEvent(
      this.app.vault.on('rename', (file, oldPath) => {
        const service = this.getRagAutoUpdateService()
        service.onVaultFileChanged(file)
        if (oldPath) service.onVaultPathChanged(oldPath)
      }),
    )

    this.addCommand({
      id: 'rebuild-vault-index',
      name: this.t('commands.rebuildVaultIndex'),
      callback: async () => {
        // Pre-check PGlite resources
        try {
          const dbManager = await this.getDbManager()
          const resourceCheck = dbManager.checkPGliteResources()

          if (!resourceCheck.available) {
            new Notice(
              this.t(
                'notices.pgliteUnavailable',
                'PGlite resources unavailable. Please reinstall the plugin.',
              ),
              5000,
            )
            return
          }
        } catch (error) {
          console.warn('Failed to check PGlite resources:', error)
          // Continue execution, let the actual loading logic handle errors
        }

        const notice = new Notice(this.t('notices.rebuildingIndex'), 0)
        try {
          const ragEngine = await this.getRAGEngine()
          await ragEngine.updateVaultIndex(
            { reindexAll: true },
            (queryProgress) => {
              if (queryProgress.type === 'indexing') {
                const { completedChunks, totalChunks } =
                  queryProgress.indexProgress
                notice.setMessage(
                  `Indexing chunks: ${completedChunks} / ${totalChunks}${
                    queryProgress.indexProgress.waitingForRateLimit
                      ? '\n(waiting for rate limit to reset)'
                      : ''
                  }`,
                )
              }
            },
          )
          notice.setMessage(this.t('notices.rebuildComplete'))
        } catch (error) {
          console.error(error)
          notice.setMessage(this.t('notices.rebuildFailed'))
        } finally {
          this.registerTimeout(() => {
            notice.hide()
          }, 1000)
        }
      },
    })

    this.addCommand({
      id: 'update-vault-index',
      name: this.t('commands.updateVaultIndex'),
      callback: async () => {
        const notice = new Notice(this.t('notices.updatingIndex'), 0)
        try {
          const ragEngine = await this.getRAGEngine()
          await ragEngine.updateVaultIndex(
            { reindexAll: false },
            (queryProgress) => {
              if (queryProgress.type === 'indexing') {
                const { completedChunks, totalChunks } =
                  queryProgress.indexProgress
                notice.setMessage(
                  `Indexing chunks: ${completedChunks} / ${totalChunks}${
                    queryProgress.indexProgress.waitingForRateLimit
                      ? '\n(waiting for rate limit to reset)'
                      : ''
                  }`,
                )
              }
            },
          )
          notice.setMessage(this.t('notices.indexUpdated'))
        } catch (error) {
          console.error(error)
          notice.setMessage(this.t('notices.indexUpdateFailed'))
        } finally {
          this.registerTimeout(() => {
            notice.hide()
          }, 1000)
        }
      },
    })
    // --- LightRAG Commands ---

    this.addCommand({
      id: 'yolo-ingest-current-file',
      name: 'LightRAG: Ingest current file',
      callback: async () => {
        const file = this.app.workspace.getActiveFile()
        if (!file) {
          new Notice('No active file.')
          return
        }
        const notice = new Notice(`Ingesting ${file.name}...`, 0)
        try {
          const ragEngine = await this.getRAGEngine()
          const content = await this.app.vault.read(file)
          await ragEngine.insertDocumentToLightRag(content, file.name)
          notice.setMessage(`Ingested ${file.name} successfully.`)
          void this.monitorPipeline()
        } catch (error) {
          console.error('[YOLO] LightRAG ingest failed:', error)
          notice.setMessage(`Ingest failed: ${String(error)}`)
        } finally {
          this.registerTimeout(() => notice.hide(), 3000)
        }
      },
    })

    this.addCommand({
      id: 'yolo-ingest-folder',
      name: 'LightRAG: Ingest folder',
      callback: async () => {
        // Use a simple modal/prompt approach - iterate all markdown files in vault root or prompt for folder
        const folders = this.app.vault.getAllFolders()
        if (folders.length === 0) {
          new Notice('No folders found in vault.')
          return
        }

        // For now, ingest the currently active file's parent folder
        const activeFile = this.app.workspace.getActiveFile()
        const folderPath = activeFile?.parent?.path ?? ''
        const folder = this.app.vault.getFolderByPath(folderPath)
        if (!folder) {
          new Notice('Could not determine folder. Open a file first.')
          return
        }

        const files = this.app.vault.getMarkdownFiles().filter((f) =>
          f.path.startsWith(folder.path === '/' ? '' : folder.path + '/'),
        )

        const notice = new Notice(
          `Ingesting ${files.length} files from ${folder.path || '/'}...`,
          0,
        )

        try {
          const ragEngine = await this.getRAGEngine()
          let completed = 0
          for (const file of files) {
            try {
              const content = await this.app.vault.read(file)
              await ragEngine.insertDocumentToLightRag(content, file.name)
              completed++
              notice.setMessage(
                `Ingesting: ${completed}/${files.length} - ${file.name}`,
              )
              // Small delay to avoid overwhelming the server
              await new Promise((resolve) => setTimeout(resolve, 200))
            } catch (err) {
              console.warn(`[YOLO] Failed to ingest ${file.path}:`, err)
            }
          }
          notice.setMessage(
            `Ingestion complete: ${completed}/${files.length} files.`,
          )
          void this.monitorPipeline()
        } catch (error) {
          console.error('[YOLO] Folder ingest failed:', error)
          notice.setMessage(`Folder ingest failed: ${String(error)}`)
        } finally {
          this.registerTimeout(() => notice.hide(), 3000)
        }
      },
    })

    this.addCommand({
      id: 'yolo-open-graph-view',
      name: 'LightRAG: Open graph view',
      callback: async () => {
        const existing =
          this.app.workspace.getLeavesOfType(GRAPH_VIEW_TYPE)
        if (existing.length > 0) {
          this.app.workspace.revealLeaf(existing[0])
          return
        }
        const leaf = this.app.workspace.getRightLeaf(false)
        if (leaf) {
          await leaf.setViewState({
            type: GRAPH_VIEW_TYPE,
            active: true,
          })
          this.app.workspace.revealLeaf(leaf)
        }
      },
    })

    // LightRAG status bar
    this.lightRagStatusBarEl = this.addStatusBarItem()
    this.lightRagStatusBarEl.style.cursor = 'pointer'
    this.lightRagStatusBarEl.addEventListener('click', () => {
      void this.restartLightRagServer()
    })
    this.updateLightRagStatus('offline')

    // LightRAG heartbeat
    this.lightRagHeartbeatInterval = setInterval(() => {
      void this.checkLightRagHealth()
    }, 30000)

    // Auto-start LightRAG if enabled
    this.app.workspace.onLayoutReady(() => {
      if (this.settings.lightRag?.enableAutoStart) {
        void this.startLightRagServer()
      } else if (this.settings.lightRag?.enabled) {
        // Just check health if enabled but not auto-starting
        void this.checkLightRagHealth()
      }
    })

    // --- End LightRAG Commands ---

    // Load a past conversation from the command palette
    this.addCommand({
      id: 'load-conversation',
      name: 'Load conversation',
      callback: () => {
        const chatManager = new ChatManager(this.app)
        void chatManager.listChats().then((conversations) => {
          if (conversations.length === 0) {
            new Notice('No saved conversations found')
            return
          }
          const sorted = [...conversations].sort(
            (a, b) => b.updatedAt - a.updatedAt,
          )
          new ConversationSuggestModal(
            this.app,
            sorted,
            (conv) => {
              void this.getChatViewNavigator().openConversation(conv.id)
            },
          ).open()
        })
      },
    })

    // Export current chat conversation as a markdown note
    this.addCommand({
      id: 'save-chat-to-note',
      name: 'Save chat to note',
      callback: () => {
        void this.exportCurrentChatToNote()
      },
    })

    // This adds a settings tab so the user can configure various aspects of the plugin
    this.addSettingTab(new SmartComposerSettingTab(this.app, this))

    // removed templates JSON migration

    // Handle tab completion trigger
    this.registerEvent(
      this.app.workspace.on('active-leaf-change', (leaf) => {
        try {
          const view = this.app.workspace.getActiveViewOfType(MarkdownView)
          const editor = view?.editor
          if (editor) {
            this.handleTabCompletionEditorChange(editor)
          }
          this.selectionChatController?.handleActiveLeafChange(leaf ?? null)
          // Update selection manager with new editor container
          this.initializeSelectionChat()
        } catch (err) {
          console.error('Editor change handler error:', err)
        }
      }),
    )

    // Initialize selection chat
    this.initializeSelectionChat()

    // Listen for settings changes to reinitialize Selection Chat
    this.addSettingsChangeListener((newSettings) => {
      const enableSelectionChat =
        newSettings.continuationOptions?.enableSelectionChat ?? true
      const wasEnabled = this.selectionChatController?.isActive() ?? false

      if (enableSelectionChat !== wasEnabled) {
        // Re-initialize when the setting changes
        this.initializeSelectionChat()
      }
    })
  }

  onunload() {
    // LightRAG cleanup
    void this.stopLightRagServer()
    if (this.lightRagHeartbeatInterval) {
      clearInterval(this.lightRagHeartbeatInterval)
      this.lightRagHeartbeatInterval = null
    }

    this.closeSmartSpace()

    // Selection chat cleanup
    this.selectionChatController?.destroy()
    this.selectionChatController = null
    this.chatViewNavigator = null
    this.inlineSuggestionController?.clearInlineSuggestion()
    this.inlineSuggestionController?.destroy()
    this.inlineSuggestionController = null
    this.diffReviewController?.destroy()
    this.diffReviewController = null
    this.writeAssistController = null
    this.inlineEditController?.close()
    this.inlineEditController = null

    // clear all timers
    this.timeoutIds.forEach((id) => {
      clearTimeout(id)
    })
    this.timeoutIds = []

    // RagEngine cleanup
    this.ragCoordinator?.cleanup()
    this.ragCoordinator = null

    // Promise cleanup
    this.dbManagerInitPromise = null

    // DatabaseManager cleanup
    if (this.dbManager) {
      void this.dbManager.cleanup()
    }
    this.dbManager = null

    // McpManager cleanup
    this.mcpCoordinator?.cleanup()
    this.mcpCoordinator = null
    this.mcpManager = null
    this.ragAutoUpdateService?.cleanup()
    this.ragAutoUpdateService = null
    this.agentService?.abortAll()
    this.agentService = null
    // Ensure all in-flight requests are aborted on unload
    this.cancelAllAiTasks()
    this.clearTabCompletionTimer()
    this.cancelTabCompletionRequest()
    this.clearInlineSuggestion()
  }

  async loadSettings() {
    const parsedSettings = parseSmartComposerSettings(await this.loadData())
    const normalizedSettings = ensureDefaultAssistantInSettings(parsedSettings)

    this.settings = normalizedSettings

    if (JSON.stringify(parsedSettings) !== JSON.stringify(normalizedSettings)) {
      await this.saveData(normalizedSettings)
    }
  }

  async setSettings(newSettings: SmartComposerSettings) {
    const normalizedSettings = ensureDefaultAssistantInSettings(newSettings)
    const validationResult =
      smartComposerSettingsSchema.safeParse(normalizedSettings)

    if (!validationResult.success) {
      new Notice(`Invalid settings:
${validationResult.error.issues.map((v) => v.message).join('\n')}`)
      return
    }

    this.settings = normalizedSettings
    await this.saveData(normalizedSettings)
    this.ragCoordinator?.updateSettings(normalizedSettings)
    this.settingsChangeListeners.forEach((listener) => {
      listener(normalizedSettings)
    })
  }

  addSettingsChangeListener(
    listener: (newSettings: SmartComposerSettings) => void,
  ) {
    this.settingsChangeListeners.push(listener)
    return () => {
      this.settingsChangeListeners = this.settingsChangeListeners.filter(
        (l) => l !== listener,
      )
    }
  }

  async openChatView(openNewChat = false) {
    await this.getChatViewNavigator().openChatView(openNewChat)
  }

  async activateChatView(chatProps?: ChatProps, openNewChat = false) {
    await this.getChatViewNavigator().activateChatView(chatProps, openNewChat)
  }

  async addSelectionToChat(editor: Editor, view: MarkdownView) {
    const editorView = this.getEditorView(editor)
    if (
      editorView &&
      (this.settings.continuationOptions.persistSelectionHighlight ?? true)
    ) {
      selectionHighlightController.pinCurrentSelection(editorView)
    }
    await this.getChatViewNavigator().addSelectionToChat(editor, view)
  }

  async addFileToChat(file: TFile) {
    await this.getChatViewNavigator().addFileToChat(file)
  }

  async addFolderToChat(folder: TFolder) {
    await this.getChatViewNavigator().addFolderToChat(folder)
  }

  async exportCurrentChatToNote(): Promise<void> {
    // Find the active chat view and get the current conversation ID
    const leaves = this.app.workspace.getLeavesOfType(CHAT_VIEW_TYPE)
    let conversationId: string | undefined
    for (const leaf of leaves) {
      if (leaf.view instanceof ChatView) {
        conversationId = leaf.view.getCurrentConversationId()
        if (conversationId) break
      }
    }

    if (!conversationId) {
      new Notice('No active chat conversation to export')
      return
    }

    const chatManager = new ChatManager(this.app)
    const conversation = await chatManager.findById(conversationId)
    if (!conversation) {
      new Notice('Could not find conversation data')
      return
    }

    // Build markdown content
    const title = conversation.title || 'Untitled Chat'
    const exportDate = new Date().toLocaleString()
    const lines: string[] = [
      `# Chat: ${title}`,
      `*Exported on ${exportDate}*`,
      '',
    ]

    for (const message of conversation.messages) {
      if (message.role === 'user') {
        lines.push('## User')
        const textContent = message.promptContent
          ? typeof message.promptContent === 'string'
            ? message.promptContent
            : message.promptContent
                .filter((part) => part.type === 'text')
                .map((part) => (part as { type: 'text'; text: string }).text)
                .join('\n')
          : message.content
            ? editorStateToPlainText(message.content)
            : ''
        lines.push(textContent || '*[empty message]*')
        lines.push('')
      } else if (message.role === 'assistant') {
        lines.push('## Assistant')
        lines.push(message.content || '*[empty response]*')
        lines.push('')
      }
      // Skip tool messages in export
    }

    // Sanitize title for filename
    const safeTitle = title
      .replace(/[\\/:*?"<>|]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100)
    const folderPath = 'Chat Exports'
    const filePath = normalizePath(`${folderPath}/${safeTitle}.md`)

    // Ensure the folder exists
    if (!(await this.app.vault.adapter.exists(normalizePath(folderPath)))) {
      await this.app.vault.createFolder(folderPath)
    }

    // Handle duplicate file names
    let finalPath = filePath
    let counter = 1
    while (await this.app.vault.adapter.exists(finalPath)) {
      finalPath = normalizePath(
        `${folderPath}/${safeTitle} (${counter}).md`,
      )
      counter++
    }

    const file = await this.app.vault.create(finalPath, lines.join('\n'))
    await this.app.workspace.getLeaf(false).openFile(file)
    new Notice(`Chat exported to ${finalPath}`)
  }

  async getDbManager(): Promise<DatabaseManager> {
    if (this.dbManager) {
      return this.dbManager
    }

    if (!this.dbManagerInitPromise) {
      this.dbManagerInitPromise = (async () => {
        try {
          this.dbManager = await DatabaseManager.create(
            this.app,
            this.resolvePgliteResourcePath(),
          )
          return this.dbManager
        } catch (error) {
          this.dbManagerInitPromise = null
          if (error instanceof PGLiteAbortedException) {
            new InstallerUpdateRequiredModal(this.app).open()
          }
          throw error
        }
      })()
    }

    // if initialization is running, wait for it to complete instead of creating a new initialization promise
    return this.dbManagerInitPromise
  }

  async tryGetVectorManager(): Promise<VectorManager | null> {
    try {
      const dbManager = await this.getDbManager()
      return dbManager.getVectorManager()
    } catch (error) {
      console.warn(
        '[Smart Composer] Failed to initialize vector manager, skip vector-dependent operations.',
        error,
      )
      return null
    }
  }

  async getRAGEngine(): Promise<RAGEngine> {
    return this.getRagCoordinator().getRagEngine()
  }

  async getMcpManager(): Promise<McpManager> {
    const manager = await this.getMcpCoordinator().getMcpManager()
    this.mcpManager = manager
    return manager
  }

  private registerTimeout(callback: () => void, timeout: number): void {
    const timeoutId = setTimeout(callback, timeout)
    this.timeoutIds.push(timeoutId)
  }

  // Public wrapper for use in React modal
  async continueWriting(
    editor: Editor,
    customPrompt?: string,
    geminiTools?: { useWebSearch?: boolean; useUrlContext?: boolean },
    mentionables?: (MentionableFile | MentionableFolder)[],
  ) {
    // Check if this is actually a rewrite request from Selection Chat
    const pendingRewrite =
      this.selectionChatController?.consumePendingSelectionRewrite() ?? null
    if (pendingRewrite) {
      const { editor: rewriteEditor, selectedText, from } = pendingRewrite

      // Pass the pre-saved selectedText and position directly to handleCustomRewrite
      // No need to re-select or check current selection
      await this.handleCustomRewrite(
        rewriteEditor,
        customPrompt,
        selectedText,
        from,
      )
      return
    }
    return this.handleContinueWriting(
      editor,
      customPrompt,
      geminiTools,
      mentionables,
    )
  }

  // Public wrapper for use in React panel
  async customRewrite(
    editor: Editor,
    customPrompt?: string,
    preSelectedText?: string,
    preSelectionFrom?: { line: number; ch: number },
  ) {
    return this.handleCustomRewrite(
      editor,
      customPrompt,
      preSelectedText,
      preSelectionFrom,
    )
  }

  private async handleContinueWriting(
    editor: Editor,
    customPrompt?: string,
    geminiTools?: { useWebSearch?: boolean; useUrlContext?: boolean },
    mentionables?: (MentionableFile | MentionableFolder)[],
  ) {
    return this.getWriteAssistController().handleContinueWriting(
      editor,
      customPrompt,
      geminiTools,
      mentionables,
    )
  }

  // removed migrateToJsonStorage (templates)

  private async reloadChatView() {
    const leaves = this.app.workspace.getLeavesOfType(CHAT_VIEW_TYPE)
    if (leaves.length === 0 || !(leaves[0].view instanceof ChatView)) {
      return
    }
    new Notice('Reloading "next-composer" due to migration', 1000)
    leaves[0].detach()
    await this.activateChatView()
  }
}
