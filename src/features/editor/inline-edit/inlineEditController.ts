import type { EditorView } from '@codemirror/view'
import { Editor, MarkdownView, Notice } from 'obsidian'

import { InlineEditOverlay } from '../../../components/panels/inline-edit/InlineEditWidget'
import type SmartComposerPlugin from '../../../main'
import type { SmartComposerSettings } from '../../../settings/schema/setting.types'
import type { ApplyViewState } from '../../../types/apply-view.types'
import { readTFileContent } from '../../../utils/obsidian'

import { executeInlineEdit } from './inlineEditProcessor'

type InlineEditControllerDeps = {
  plugin: SmartComposerPlugin
  getSettings: () => SmartComposerSettings
  getActiveMarkdownView: () => MarkdownView | null
  getEditorView: (editor: Editor) => EditorView | null
  openApplyReview: (state: ApplyViewState) => Promise<boolean>
  addAbortController: (controller: AbortController) => void
  removeAbortController: (controller: AbortController) => void
}

export class InlineEditController {
  private readonly deps: InlineEditControllerDeps
  private overlay: InlineEditOverlay | null = null
  private activeAbortController: AbortController | null = null

  constructor(deps: InlineEditControllerDeps) {
    this.deps = deps
  }

  show(editor: Editor, view: EditorView): void {
    // Close existing overlay if any
    this.close()

    const selectedText = editor.getSelection()
    if (!selectedText || selectedText.trim().length === 0) {
      new Notice('Select text first, then press Ctrl+K to edit.')
      return
    }

    const cursorPos = view.state.selection.main.head

    this.overlay = new InlineEditOverlay({
      plugin: this.deps.plugin,
      editor,
      view,
      cursorPos,
      onSubmit: (instruction: string) => {
        void this.handleSubmit(editor, selectedText, instruction)
      },
      onClose: () => this.close(),
    })

    this.overlay.mount()
  }

  close(): void {
    if (this.activeAbortController) {
      this.activeAbortController.abort()
      this.deps.removeAbortController(this.activeAbortController)
      this.activeAbortController = null
    }

    if (this.overlay) {
      this.overlay.destroy()
      this.overlay = null
    }
  }

  isOpen(): boolean {
    return this.overlay !== null
  }

  private async handleSubmit(
    editor: Editor,
    selectedText: string,
    instruction: string,
  ): Promise<void> {
    if (!this.overlay) return

    const controller = new AbortController()
    this.activeAbortController = controller
    this.deps.addAbortController(controller)

    this.overlay.updateLoadingState(true)

    try {
      const settings = this.deps.getSettings()
      const from = editor.getCursor('from')

      const result = await executeInlineEdit({
        selectedText,
        instruction,
        settings,
        signal: controller.signal,
        onStreamDelta: (accumulated) => {
          this.overlay?.updateLoadingState(true, accumulated)
        },
      })

      const replacementText = result.replacementText
      if (!replacementText) {
        new Notice('No result generated.')
        this.close()
        return
      }

      // Close popup before showing diff
      const overlay = this.overlay
      this.overlay = null
      overlay?.destroy()

      // Build new content for diff review
      const activeFile =
        this.deps.plugin.app.workspace.getActiveFile()
      if (!activeFile) {
        new Notice('No active file found.')
        return
      }

      const head = editor.getRange({ line: 0, ch: 0 }, from)
      const originalContent = await readTFileContent(
        activeFile,
        this.deps.plugin.app.vault,
      )
      const tail = originalContent.slice(head.length + selectedText.length)
      const newContent = head + replacementText + tail

      const to = this.getSelectionEnd(from, selectedText)

      await this.deps.openApplyReview({
        file: activeFile,
        originalContent,
        newContent,
        reviewMode: 'selection-focus',
        selectionRange: { from, to },
      } satisfies ApplyViewState)
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') {
        // Cancelled
      } else {
        console.error('Inline edit failed:', error)
        new Notice('Inline edit failed.')
      }
      this.close()
    } finally {
      if (this.activeAbortController === controller) {
        this.deps.removeAbortController(controller)
        this.activeAbortController = null
      }
    }
  }

  private getSelectionEnd(
    from: { line: number; ch: number },
    text: string,
  ): { line: number; ch: number } {
    const lines = text.split('\n')
    if (lines.length <= 1) {
      return { line: from.line, ch: from.ch + text.length }
    }
    return {
      line: from.line + lines.length - 1,
      ch: lines[lines.length - 1]?.length ?? 0,
    }
  }
}
