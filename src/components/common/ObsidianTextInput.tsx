import { TextComponent } from 'obsidian'
import { useEffect, useRef, useState } from 'react'

import { Eye, EyeOff } from 'lucide-react'

import { useObsidianSetting } from './ObsidianSetting'

type ObsidianTextInputProps = {
  value: string
  placeholder?: string
  onChange: (value: string) => void
  onBlur?: (value: string) => void
  type?: 'text' | 'number'
  password?: boolean
}

export function ObsidianTextInput({
  value,
  placeholder,
  onChange,
  onBlur,
  type,
  password,
}: ObsidianTextInputProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const { setting } = useObsidianSetting()
  const [textComponent, setTextComponent] = useState<TextComponent | null>(null)
  const onChangeRef = useRef(onChange)
  const onBlurRef = useRef(onBlur)
  const [showPassword, setShowPassword] = useState(false)

  useEffect(() => {
    if (setting) {
      let newTextComponent: TextComponent | null = null
      setting.addText((component) => {
        newTextComponent = component
      })
      setTextComponent(newTextComponent)

      return () => {
        newTextComponent?.inputEl.remove()
      }
    } else if (containerRef.current) {
      const newTextComponent = new TextComponent(containerRef.current)
      setTextComponent(newTextComponent)

      return () => {
        newTextComponent?.inputEl.remove()
      }
    }
  }, [setting])

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    onBlurRef.current = onBlur
  }, [onBlur])

  useEffect(() => {
    if (!textComponent) return
    textComponent.onChange((v) => onChangeRef.current(v))
  }, [textComponent])

  useEffect(() => {
    if (!textComponent || !onBlurRef.current) return
    const handler = () => {
      onBlurRef.current?.(textComponent.getValue())
    }
    textComponent.inputEl.addEventListener('blur', handler)
    return () => {
      textComponent.inputEl.removeEventListener('blur', handler)
    }
  }, [textComponent])

  useEffect(() => {
    if (!textComponent) return
    textComponent.setValue(value)
    if (placeholder) textComponent.setPlaceholder(placeholder)
    if (password) {
      textComponent.inputEl.type = showPassword ? 'text' : 'password'
    } else if (type) {
      textComponent.inputEl.type = type
    }
  }, [textComponent, value, placeholder, type, password, showPassword])

  if (password) {
    return (
      <div ref={containerRef} className="smtcmp-password-input-wrapper">
        <button
          type="button"
          className="smtcmp-password-toggle"
          onClick={() => setShowPassword((prev) => !prev)}
          aria-label={showPassword ? 'Hide password' : 'Show password'}
        >
          {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
      </div>
    )
  }

  return <div ref={containerRef} />
}
