import { EditorView } from '@codemirror/view'
import { Editor } from 'obsidian'
import React from 'react'
import { Root, createRoot } from 'react-dom/client'

import { LanguageProvider } from '../../../contexts/language-context'
import { PluginProvider } from '../../../contexts/plugin-context'
import { SettingsProvider } from '../../../contexts/settings-context'
import SmartComposerPlugin from '../../../main'

import { InlineEditPopup } from './InlineEditPopup'

export class InlineEditOverlay {
  private root: Root | null = null
  private overlayContainer: HTMLDivElement | null = null
  private overlayRoot: HTMLElement | null = null

  constructor(
    private readonly options: {
      plugin: SmartComposerPlugin
      editor: Editor
      view: EditorView
      cursorPos: number
      onSubmit: (instruction: string) => void
      onClose: () => void
    },
  ) {}

  mount(): void {
    const cmEditor = this.options.view.dom.closest('.cm-editor')
    if (!cmEditor) return

    // Create overlay root
    let overlayRoot = cmEditor.querySelector(
      '.smtcmp-inline-edit-overlay-root',
    ) as HTMLElement | null
    if (!overlayRoot) {
      overlayRoot = document.createElement('div')
      overlayRoot.className = 'smtcmp-inline-edit-overlay-root'
      cmEditor.appendChild(overlayRoot)
      ;(cmEditor as HTMLElement).classList.add(
        'smtcmp-inline-edit-overlay-host',
      )
    }
    this.overlayRoot = overlayRoot

    // Create overlay container
    this.overlayContainer = document.createElement('div')
    this.overlayContainer.className = 'smtcmp-inline-edit-overlay'
    overlayRoot.appendChild(this.overlayContainer)

    // Position near cursor
    this.updatePosition()

    // Mount React
    this.root = createRoot(this.overlayContainer)
    this.renderPopup(false, undefined)

    // Setup outside click listener
    setTimeout(() => {
      document.addEventListener('mousedown', this.handleOutsideClick)
    }, 100)
  }

  private renderPopup(isLoading: boolean, streamPreview: string | undefined) {
    if (!this.root) return
    this.root.render(
      <PluginProvider plugin={this.options.plugin}>
        <SettingsProvider
          settings={this.options.plugin.settings}
          setSettings={(newSettings) =>
            this.options.plugin.setSettings(newSettings)
          }
          addSettingsChangeListener={(listener) =>
            this.options.plugin.addSettingsChangeListener(listener)
          }
        >
          <LanguageProvider>
            <InlineEditPopup
              onSubmit={this.options.onSubmit}
              onClose={this.options.onClose}
              isLoading={isLoading}
              streamPreview={streamPreview}
            />
          </LanguageProvider>
        </SettingsProvider>
      </PluginProvider>,
    )
  }

  updateLoadingState(isLoading: boolean, streamPreview?: string) {
    this.renderPopup(isLoading, streamPreview)
  }

  private updatePosition() {
    if (!this.overlayContainer) return

    try {
      const coords = this.options.view.coordsAtPos(this.options.cursorPos)
      if (!coords) return

      const cmEditor = this.options.view.dom.closest(
        '.cm-editor',
      ) as HTMLElement
      if (!cmEditor) return
      const editorRect = cmEditor.getBoundingClientRect()

      const popupWidth = 340
      const popupMaxHeight = 300

      let left = coords.left - editorRect.left
      let top = coords.bottom - editorRect.top + 8

      // Clamp within editor bounds
      if (left + popupWidth > editorRect.width - 8) {
        left = editorRect.width - popupWidth - 8
      }
      if (left < 8) left = 8

      // If popup would go below editor, place above cursor
      if (top + popupMaxHeight > editorRect.height - 8) {
        top = coords.top - editorRect.top - popupMaxHeight - 8
        if (top < 8) top = 8
      }

      this.overlayContainer.style.left = `${Math.round(left)}px`
      this.overlayContainer.style.top = `${Math.round(top)}px`
    } catch {
      // Fallback: center-ish
      if (this.overlayContainer) {
        this.overlayContainer.style.left = '50px'
        this.overlayContainer.style.top = '50px'
      }
    }
  }

  private handleOutsideClick = (e: MouseEvent) => {
    if (
      this.overlayContainer &&
      !this.overlayContainer.contains(e.target as Node)
    ) {
      this.options.onClose()
    }
  }

  destroy(): void {
    document.removeEventListener('mousedown', this.handleOutsideClick)

    this.root?.unmount()
    this.root = null

    if (this.overlayContainer?.parentNode) {
      this.overlayContainer.parentNode.removeChild(this.overlayContainer)
    }
    this.overlayContainer = null

    if (this.overlayRoot && this.overlayRoot.childElementCount === 0) {
      const host = this.overlayRoot.parentElement
      this.overlayRoot.remove()
      host?.classList.remove('smtcmp-inline-edit-overlay-host')
    }
    this.overlayRoot = null
  }
}
