import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { useLanguage } from '../../contexts/language-context'
import { useSettings } from '../../contexts/settings-context'
import {
  BUILTIN_RESEARCH_TEMPLATES,
  BUILTIN_WRITING_TEMPLATES,
} from '../../features/editor/inline-edit/templates'

import type { SelectionInfo } from './SelectionManager'

export type SelectionActionMode = 'ask' | 'rewrite' | 'chat-input'
export type SelectionActionRewriteBehavior = 'custom' | 'preset'

export type SelectionAction = {
  id: string
  label: string
  instruction: string
  mode: SelectionActionMode
  rewriteBehavior?: SelectionActionRewriteBehavior
  handler: () => void | Promise<void>
}

type SelectionActionPreset = Omit<SelectionAction, 'handler'>

type SelectionActionsMenuProps = {
  selection: SelectionInfo
  containerEl: HTMLElement
  indicatorPosition: { left: number; top: number }
  visible: boolean
  onAction: (
    actionId: string,
    instruction: string,
    mode: SelectionActionMode,
    rewriteBehavior?: SelectionActionRewriteBehavior,
  ) => void | Promise<void>
  onHoverChange: (isHovering: boolean) => void
}

export function SelectionActionsMenu({
  selection,
  containerEl,
  indicatorPosition,
  visible,
  onAction,
  onHoverChange,
}: SelectionActionsMenuProps) {
  const { t } = useLanguage()
  const { settings } = useSettings()
  const menuRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([])
  const [position, setPosition] = useState({ left: 0, top: 0 })
  const [isVisible, setIsVisible] = useState(false)
  const [focusedIndex, setFocusedIndex] = useState(-1)
  const showTimerRef = useRef<number | null>(null)

  const defaultActions = useMemo<SelectionActionPreset[]>(
    () => [
      {
        id: 'custom-rewrite',
        label: t('selection.actions.customRewrite', 'Custom rewrite'),
        instruction: '',
        mode: 'rewrite' as const,
        rewriteBehavior: 'custom' as const,
      },
      {
        id: 'custom-ask',
        label: t('selection.actions.customAsk', 'Custom ask'),
        instruction: '',
        mode: 'ask' as const,
      },
      {
        id: 'add-to-sidebar',
        label: t('selection.actions.addToSidebar', 'Add to sidebar'),
        instruction: '',
        mode: 'chat-input' as const,
      },
      {
        id: 'explain',
        label: t('selection.actions.explain', 'Explain in depth'),
        instruction: t('selection.actions.explain', 'Explain in depth'),
        mode: 'ask' as const,
      },
      {
        id: 'suggest',
        label: t('selection.actions.suggest', 'Provide suggestions'),
        instruction: t('selection.actions.suggest', 'Provide suggestions'),
        mode: 'ask' as const,
      },
      {
        id: 'translate-to-chinese',
        label: t('selection.actions.translateToChinese', 'Translate to Chinese'),
        instruction: t('selection.actions.translateToChinese', 'Translate to Chinese'),
        mode: 'ask' as const,
      },
      // Built-in writing templates
      ...BUILTIN_WRITING_TEMPLATES.filter((t) => t.enabled).map((tmpl) => ({
        id: `template-${tmpl.id}`,
        label: tmpl.label,
        instruction: tmpl.instruction,
        mode: 'rewrite' as const,
        rewriteBehavior: 'preset' as const,
      })),
      // Built-in research templates
      ...BUILTIN_RESEARCH_TEMPLATES.filter((t) => t.enabled).map((tmpl) => ({
        id: `template-${tmpl.id}`,
        label: tmpl.label,
        instruction: tmpl.instruction,
        mode: 'rewrite' as const,
        rewriteBehavior: 'preset' as const,
      })),
    ],
    [t],
  )

  const actions: SelectionAction[] = useMemo(() => {
    const customActions = settings?.continuationOptions?.selectionChatActions
    const resolvedActions: SelectionActionPreset[] = customActions
      ? customActions
          .filter((action) => action.enabled)
          .map((action) => ({
            id: action.id,
            label: action.label,
            instruction: action.instruction,
            mode:
              action.mode ??
              (action.id === 'rewrite' || action.id === 'custom-rewrite'
                ? 'rewrite'
                : 'ask'),
            rewriteBehavior: action.rewriteBehavior,
          }))
      : defaultActions

    const fixedActionIds = new Set([
      'custom-rewrite',
      'custom-ask',
      'add-to-sidebar',
    ])
    const displayActions = defaultActions
      .filter((action) => fixedActionIds.has(action.id))
      .concat(
        resolvedActions.filter((action) => !fixedActionIds.has(action.id)),
      )

    return displayActions.map((action) => {
      const label = action.label?.trim() || ''
      const mode: SelectionActionMode =
        action.mode ??
        (action.id === 'rewrite' || action.id === 'custom-rewrite'
          ? 'rewrite'
          : 'ask')
      const rewriteBehavior: SelectionActionRewriteBehavior | undefined =
        mode === 'rewrite'
          ? (action.rewriteBehavior ??
            (action.id === 'custom-rewrite' ? 'custom' : 'preset'))
          : undefined
      const rawInstruction = action.instruction?.trim() || ''
      const resolvedInstruction =
        mode === 'rewrite' || action.id === 'custom-ask'
          ? rawInstruction
          : rawInstruction || label || action.id
      return {
        id: action.id,
        label: label || action.id,
        instruction: resolvedInstruction,
        mode,
        rewriteBehavior,
        handler: () =>
          onAction(action.id, resolvedInstruction, mode, rewriteBehavior),
      }
    })
  }, [
    defaultActions,
    onAction,
    settings?.continuationOptions?.selectionChatActions,
  ])

  const updatePosition = useCallback(() => {
    const containerRect = containerEl.getBoundingClientRect()
    // Position menu relative to indicator
    const menuWidth = 200 // Approximate menu width
    const menuHeight = 44 * actions.length + 16 // Approximate height
    const offset = 8

    let left = indicatorPosition.left + 28 + offset // 28px is indicator width
    let top = indicatorPosition.top

    // Ensure menu stays within container bounds
    const viewportWidth = containerRect.width
    const viewportHeight = containerRect.height

    if (left + menuWidth > viewportWidth - 8) {
      // Position to the left of indicator
      left = indicatorPosition.left - menuWidth - offset
    }
    if (left < 8) {
      left = 8
    }

    if (top + menuHeight > viewportHeight - 8) {
      top = viewportHeight - menuHeight - 8
    }
    if (top < 8) {
      top = 8
    }

    setPosition({ left, top })
  }, [
    actions.length,
    containerEl,
    indicatorPosition.left,
    indicatorPosition.top,
  ])

  useEffect(() => {
    updatePosition()
  }, [selection, updatePosition])

  useEffect(() => {
    if (showTimerRef.current !== null) {
      window.clearTimeout(showTimerRef.current)
      showTimerRef.current = null
    }

    if (visible) {
      updatePosition()
      // small delay to allow position styles to apply before transition
      showTimerRef.current = window.setTimeout(() => {
        setIsVisible(true)
        showTimerRef.current = null
      }, 10)
    } else {
      setIsVisible(false)
    }

    return () => {
      if (showTimerRef.current !== null) {
        window.clearTimeout(showTimerRef.current)
        showTimerRef.current = null
      }
    }
  }, [updatePosition, visible])

  const handleMouseEnter = () => {
    onHoverChange(true)
  }

  const handleMouseLeave = () => {
    onHoverChange(false)
  }

  const handleActionClick = async (action: SelectionAction) => {
    await action.handler()
  }

  // Keyboard navigation for menu items
  useEffect(() => {
    if (!isVisible) {
      setFocusedIndex(-1)
      return
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      switch (e.key) {
        case 'ArrowDown': {
          e.preventDefault()
          setFocusedIndex((prev) => {
            const next = prev < actions.length - 1 ? prev + 1 : 0
            itemRefs.current[next]?.focus()
            return next
          })
          break
        }
        case 'ArrowUp': {
          e.preventDefault()
          setFocusedIndex((prev) => {
            const next = prev > 0 ? prev - 1 : actions.length - 1
            itemRefs.current[next]?.focus()
            return next
          })
          break
        }
        case 'Enter':
        case ' ': {
          if (focusedIndex >= 0 && focusedIndex < actions.length) {
            e.preventDefault()
            void actions[focusedIndex].handler()
          }
          break
        }
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [actions, focusedIndex, isVisible])

  const positionStyles = useMemo(
    () => ({
      left: `${Math.round(position.left)}px`,
      top: `${Math.round(position.top)}px`,
    }),
    [position.left, position.top],
  )

  const menuClasses =
    `smtcmp-selection-menu ${isVisible ? 'visible' : ''}`.trim()

  return (
    <div
      ref={menuRef}
      className={menuClasses}
      style={positionStyles}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      role="menu"
    >
      <div className="smtcmp-selection-menu-content">
        {actions.map((action, actionIndex) => (
          <button
            key={action.id}
            ref={(el) => {
              itemRefs.current[actionIndex] = el
            }}
            type="button"
            role="menuitem"
            aria-label={action.label}
            className="smtcmp-selection-menu-item"
            onClick={() => void handleActionClick(action)}
          >
            <span className="smtcmp-selection-menu-item-label">
              {action.label}
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
