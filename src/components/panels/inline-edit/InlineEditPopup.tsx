import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useSettings } from '../../../contexts/settings-context'
import {
  type InlineEditTemplate,
  type InlineEditTemplateCategory,
  getActiveTemplates,
} from '../../../features/editor/inline-edit/templates'

export type InlineEditPopupProps = {
  onSubmit: (instruction: string) => void
  onClose: () => void
  isLoading: boolean
  streamPreview?: string
}

export function InlineEditPopup({
  onSubmit,
  onClose,
  isLoading,
  streamPreview,
}: InlineEditPopupProps) {
  const { settings } = useSettings()
  const [instruction, setInstruction] = useState('')
  const [activeCategory, setActiveCategory] = useState<
    InlineEditTemplateCategory | 'all'
  >('all')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    // Auto-focus input on mount
    const timer = setTimeout(() => {
      inputRef.current?.focus()
    }, 50)
    return () => clearTimeout(timer)
  }, [])

  const templates = useMemo(() => {
    const customTemplates =
      settings?.continuationOptions?.inlineEditTemplates ?? []
    return getActiveTemplates(customTemplates)
  }, [settings?.continuationOptions?.inlineEditTemplates])

  const visibleTemplates = useMemo(() => {
    if (activeCategory === 'all') {
      return [
        ...templates.writing,
        ...templates.research,
        ...templates.custom,
      ]
    }
    return templates[activeCategory] ?? []
  }, [activeCategory, templates])

  const handleSubmit = useCallback(() => {
    const trimmed = instruction.trim()
    if (!trimmed || isLoading) return
    onSubmit(trimmed)
  }, [instruction, isLoading, onSubmit])

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        handleSubmit()
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    },
    [handleSubmit, onClose],
  )

  const handleTemplateClick = useCallback(
    (template: InlineEditTemplate) => {
      if (isLoading) return
      onSubmit(template.instruction)
    },
    [isLoading, onSubmit],
  )

  const categories: { key: InlineEditTemplateCategory | 'all'; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'writing', label: 'Writing' },
    { key: 'research', label: 'Research' },
  ]

  // Only show custom tab if there are custom templates
  if (templates.custom.length > 0) {
    categories.push({ key: 'custom', label: 'Custom' })
  }

  return (
    <div className="smtcmp-inline-edit-popup" onKeyDown={handleKeyDown}>
      <div className="smtcmp-inline-edit-input-row">
        <input
          ref={inputRef}
          type="text"
          className="smtcmp-inline-edit-input"
          placeholder={isLoading ? 'Processing...' : 'Edit instruction...'}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          disabled={isLoading}
        />
        <button
          type="button"
          className="smtcmp-inline-edit-submit"
          onClick={handleSubmit}
          disabled={!instruction.trim() || isLoading}
        >
          {isLoading ? (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" strokeDasharray="31.4" strokeDashoffset="10">
                <animateTransform attributeName="transform" type="rotate" dur="1s" from="0 12 12" to="360 12 12" repeatCount="indefinite" />
              </circle>
            </svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="9 10 4 15 9 20" />
              <path d="M20 4v7a4 4 0 0 1-4 4H4" />
            </svg>
          )}
        </button>
      </div>

      {streamPreview && (
        <div className="smtcmp-inline-edit-preview">
          <div className="smtcmp-inline-edit-preview-text">{streamPreview}</div>
        </div>
      )}

      {!isLoading && (
        <div className="smtcmp-inline-edit-templates">
          <div className="smtcmp-inline-edit-category-tabs">
            {categories.map((cat) => (
              <button
                key={cat.key}
                type="button"
                className={`smtcmp-inline-edit-category-tab ${activeCategory === cat.key ? 'active' : ''}`}
                onClick={() => setActiveCategory(cat.key)}
              >
                {cat.label}
              </button>
            ))}
          </div>
          <div className="smtcmp-inline-edit-template-list">
            {visibleTemplates.map((template) => (
              <button
                key={template.id}
                type="button"
                className="smtcmp-inline-edit-template-btn"
                onClick={() => handleTemplateClick(template)}
                title={template.instruction}
              >
                {template.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
