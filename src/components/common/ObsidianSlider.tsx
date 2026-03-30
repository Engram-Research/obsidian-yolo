import { Setting, SliderComponent } from 'obsidian'
import { useEffect, useRef } from 'react'

type ObsidianSliderProps = {
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
}

export function ObsidianSlider({
  value,
  min,
  max,
  step = 1,
  onChange,
}: ObsidianSliderProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const sliderRef = useRef<SliderComponent | null>(null)
  const onChangeRef = useRef(onChange)

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    if (!containerRef.current) return
    containerRef.current.innerHTML = ''
    const setting = new Setting(containerRef.current)
    setting.addSlider((slider) => {
      sliderRef.current = slider
      slider
        .setLimits(min, max, step)
        .setValue(value)
        .setDynamicTooltip()
        .onChange((v) => onChangeRef.current(v))
    })
    // Hide the setting info div, we only want the slider control
    const infoEl = containerRef.current.querySelector('.setting-item-info')
    if (infoEl) (infoEl as HTMLElement).style.display = 'none'
  }, [min, max, step])

  useEffect(() => {
    if (sliderRef.current && sliderRef.current.getValue() !== value) {
      sliderRef.current.setValue(value)
    }
  }, [value])

  return <div ref={containerRef} />
}
