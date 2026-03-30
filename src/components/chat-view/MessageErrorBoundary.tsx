import React from 'react'

type MessageErrorBoundaryProps = {
  children: React.ReactNode
  onRetry?: () => void
}

type MessageErrorBoundaryState = {
  hasError: boolean
  error: Error | null
}

export class MessageErrorBoundary extends React.Component<
  MessageErrorBoundaryProps,
  MessageErrorBoundaryState
> {
  constructor(props: MessageErrorBoundaryProps) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(
    error: Error,
  ): MessageErrorBoundaryState {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('MessageErrorBoundary caught an error:', error, info)
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="smtcmp-message-error-boundary">
          <span>Failed to render message</span>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false, error: null })
              this.props.onRetry?.()
            }}
          >
            Retry
          </button>
        </div>
      )
    }

    return this.props.children
  }
}
