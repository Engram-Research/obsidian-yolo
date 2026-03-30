import React from 'react'

import { useLanguage } from '../../contexts/language-context'

type ChatErrorBlockProps = {
  message: string
  onRetry?: () => void
}

export function ChatErrorBlock({ message, onRetry }: ChatErrorBlockProps) {
  const { t } = useLanguage()

  return (
    <div
      className="smtcmp-chat-error-block"
      role="alert"
      aria-live="assertive"
    >
      <div className="smtcmp-chat-error-block-message">{message}</div>
      {onRetry && (
        <button
          type="button"
          className="smtcmp-chat-error-block-retry"
          onClick={onRetry}
        >
          {t('chat.error.retry', 'Retry')}
        </button>
      )}
    </div>
  )
}
