import { App, Notice } from 'obsidian'
import React, { useCallback, useEffect, useState } from 'react'

import { useSettings } from '../../../contexts/settings-context'
import SmartComposerPlugin from '../../../main'
import { ObsidianButton } from '../../common/ObsidianButton'
import { ObsidianDropdown } from '../../common/ObsidianDropdown'
import { ObsidianSetting } from '../../common/ObsidianSetting'
import { ObsidianTextInput } from '../../common/ObsidianTextInput'
import { ObsidianToggle } from '../../common/ObsidianToggle'

type LightRagSectionProps = {
  app: App
  plugin: SmartComposerPlugin
}

export function LightRagSection({ app, plugin }: LightRagSectionProps) {
  const { settings, setSettings } = useSettings()

  const lightRag = settings.lightRag
  const updateError = 'Failed to update LightRAG settings.'

  const [portInput, setPortInput] = useState(String(lightRag.port))
  const [chunkSizeInput, setChunkSizeInput] = useState(
    String(lightRag.chunkSize),
  )
  const [chunkOverlapInput, setChunkOverlapInput] = useState(
    String(lightRag.chunkOverlap),
  )
  const [maxAsyncInput, setMaxAsyncInput] = useState(
    String(lightRag.maxAsync),
  )

  useEffect(() => {
    setPortInput(String(lightRag.port))
  }, [lightRag.port])

  useEffect(() => {
    setChunkSizeInput(String(lightRag.chunkSize))
  }, [lightRag.chunkSize])

  useEffect(() => {
    setChunkOverlapInput(String(lightRag.chunkOverlap))
  }, [lightRag.chunkOverlap])

  useEffect(() => {
    setMaxAsyncInput(String(lightRag.maxAsync))
  }, [lightRag.maxAsync])

  const applySettingsUpdate = useCallback(
    (nextSettings: typeof settings, errorMessage: string = updateError) => {
      void (async () => {
        try {
          await setSettings(nextSettings)
        } catch (error: unknown) {
          console.error('[YOLO] ' + errorMessage, error)
          new Notice(errorMessage)
        }
      })()
    },
    [updateError, setSettings],
  )

  const updateLightRag = useCallback(
    (patch: Partial<typeof lightRag>) => {
      applySettingsUpdate({
        ...settings,
        lightRag: {
          ...lightRag,
          ...patch,
        },
      })
    },
    [settings, lightRag, applySettingsUpdate],
  )

  const parseIntegerInput = (value: string) => {
    const trimmed = value.trim()
    if (trimmed.length === 0) return null
    if (!/^\d+$/.test(trimmed)) return null
    return parseInt(trimmed, 10)
  }

  return (
    <div className="smtcmp-settings-section">
      <div className="smtcmp-settings-header">LightRAG (Graph RAG)</div>

      <ObsidianSetting
        name="Enable LightRAG"
        desc="Route RAG queries through LightRAG graph server instead of vector search."
      >
        <ObsidianToggle
          value={lightRag.enabled}
          onChange={(value) => updateLightRag({ enabled: value })}
        />
      </ObsidianSetting>

      {lightRag.enabled && (
        <>
          <ObsidianSetting
            name="Auto-start server"
            desc="Automatically start the LightRAG server when Obsidian opens."
          >
            <ObsidianToggle
              value={lightRag.enableAutoStart}
              onChange={(value) => updateLightRag({ enableAutoStart: value })}
            />
          </ObsidianSetting>

          <ObsidianSetting
            name="Server command"
            desc="Command to run the LightRAG server (e.g., lightrag-server or python -m lightrag.server)."
          >
            <ObsidianTextInput
              value={lightRag.command}
              placeholder="lightrag-server"
              onChange={(value) => updateLightRag({ command: value })}
            />
          </ObsidianSetting>

          <ObsidianSetting
            name="Working directory"
            desc="Path where LightRAG stores its data. Can be absolute or relative to vault root."
          >
            <ObsidianTextInput
              value={lightRag.workDir}
              placeholder="/path/to/lightrag-data"
              onChange={(value) => updateLightRag({ workDir: value })}
            />
          </ObsidianSetting>

          <ObsidianSetting
            name="Port"
            desc="Port for the LightRAG server."
          >
            <ObsidianTextInput
              value={portInput}
              placeholder="9621"
              onChange={(value) => {
                setPortInput(value)
                const port = parseIntegerInput(value)
                if (port !== null && port > 0 && port < 65536) {
                  updateLightRag({ port })
                }
              }}
              onBlur={() => {
                const port = parseIntegerInput(portInput)
                if (port === null || port <= 0 || port >= 65536) {
                  setPortInput(String(lightRag.port))
                }
              }}
            />
          </ObsidianSetting>

          <ObsidianSetting
            name="LLM Model ID"
            desc="Model ID for LightRAG's LLM (e.g., gpt-4o, claude-3-sonnet). Leave empty to use .env default."
          >
            <ObsidianTextInput
              value={lightRag.modelId ?? ''}
              placeholder=""
              onChange={(value) =>
                updateLightRag({ modelId: value || undefined })
              }
            />
          </ObsidianSetting>

          <ObsidianSetting
            name="Embedding Model ID"
            desc="Model ID for LightRAG's embeddings. Leave empty to use .env default."
          >
            <ObsidianTextInput
              value={lightRag.embeddingModelId ?? ''}
              placeholder=""
              onChange={(value) =>
                updateLightRag({ embeddingModelId: value || undefined })
              }
            />
          </ObsidianSetting>

          <ObsidianSetting
            name="Query mode"
            desc="How LightRAG searches the knowledge graph."
          >
            <ObsidianDropdown
              value={lightRag.queryMode}
              options={{
                local: 'Local',
                global: 'Global',
                hybrid: 'Hybrid',
                naive: 'Naive',
                mix: 'Mix',
              }}
              onChange={(value) =>
                updateLightRag({
                  queryMode: value as
                    | 'local'
                    | 'global'
                    | 'hybrid'
                    | 'naive'
                    | 'mix',
                })
              }
            />
          </ObsidianSetting>

          <ObsidianSetting
            name="Summary language"
            desc="Language for LightRAG's entity/relationship summaries."
          >
            <ObsidianTextInput
              value={lightRag.summaryLanguage}
              placeholder="English"
              onChange={(value) => updateLightRag({ summaryLanguage: value })}
            />
          </ObsidianSetting>

          <ObsidianSetting
            name="Chunk size"
            desc="Size of text chunks for ingestion."
          >
            <ObsidianTextInput
              value={chunkSizeInput}
              placeholder="1200"
              onChange={(value) => {
                setChunkSizeInput(value)
                const cs = parseIntegerInput(value)
                if (cs !== null && cs > 0) {
                  updateLightRag({ chunkSize: cs })
                }
              }}
              onBlur={() => {
                const cs = parseIntegerInput(chunkSizeInput)
                if (cs === null || cs <= 0) {
                  setChunkSizeInput(String(lightRag.chunkSize))
                }
              }}
            />
          </ObsidianSetting>

          <ObsidianSetting
            name="Chunk overlap"
            desc="Overlap between adjacent chunks."
          >
            <ObsidianTextInput
              value={chunkOverlapInput}
              placeholder="100"
              onChange={(value) => {
                setChunkOverlapInput(value)
                const co = parseIntegerInput(value)
                if (co !== null && co >= 0) {
                  updateLightRag({ chunkOverlap: co })
                }
              }}
              onBlur={() => {
                const co = parseIntegerInput(chunkOverlapInput)
                if (co === null || co < 0) {
                  setChunkOverlapInput(String(lightRag.chunkOverlap))
                }
              }}
            />
          </ObsidianSetting>

          <ObsidianSetting
            name="Max async"
            desc="Maximum concurrent async operations during ingestion."
          >
            <ObsidianTextInput
              value={maxAsyncInput}
              placeholder="4"
              onChange={(value) => {
                setMaxAsyncInput(value)
                const ma = parseIntegerInput(value)
                if (ma !== null && ma > 0) {
                  updateLightRag({ maxAsync: ma })
                }
              }}
              onBlur={() => {
                const ma = parseIntegerInput(maxAsyncInput)
                if (ma === null || ma <= 0) {
                  setMaxAsyncInput(String(lightRag.maxAsync))
                }
              }}
            />
          </ObsidianSetting>

          <ObsidianSetting
            name="Custom entity types"
            desc="Enable to specify custom entity types for extraction."
          >
            <ObsidianToggle
              value={lightRag.useCustomEntityTypes}
              onChange={(value) =>
                updateLightRag({ useCustomEntityTypes: value })
              }
            />
          </ObsidianSetting>

          {lightRag.useCustomEntityTypes && (
            <ObsidianSetting
              name="Entity types"
              desc="Comma-separated list of entity types (e.g., person,organization,technology)."
            >
              <ObsidianTextInput
                value={lightRag.entityTypes}
                placeholder="person,organization,technology"
                onChange={(value) => updateLightRag({ entityTypes: value })}
              />
            </ObsidianSetting>
          )}

          <ObsidianSetting
            name="Show citations"
            desc="Show source file references in LightRAG responses."
          >
            <ObsidianToggle
              value={lightRag.showCitations}
              onChange={(value) => updateLightRag({ showCitations: value })}
            />
          </ObsidianSetting>

          <ObsidianSetting
            name="Graph view mode"
            desc="Rendering mode for the graph visualization."
          >
            <ObsidianDropdown
              value={lightRag.graphViewMode}
              options={{
                '2d': '2D',
                '3d': '3D',
              }}
              onChange={(value) =>
                updateLightRag({
                  graphViewMode: value as '2d' | '3d',
                })
              }
            />
          </ObsidianSetting>

          <ObsidianSetting
            name="Custom environment variables"
            desc="Additional .env lines to write to the working directory (one per line)."
          >
            <ObsidianTextInput
              value={lightRag.customEnv}
              placeholder="KEY=value"
              onChange={(value) => updateLightRag({ customEnv: value })}
            />
          </ObsidianSetting>

          <ObsidianSetting name="Server controls">
            <div className="smtcmp-flex-row-gap-8">
              <ObsidianButton
                text="Start"
                onClick={() => {
                  void plugin.startLightRagServer()
                }}
              />
              <ObsidianButton
                text="Stop"
                onClick={() => {
                  void plugin.stopLightRagServer()
                  new Notice('LightRAG server stopped.')
                }}
              />
              <ObsidianButton
                text="Restart"
                onClick={() => {
                  void plugin.restartLightRagServer()
                }}
              />
            </div>
          </ObsidianSetting>
        </>
      )}
    </div>
  )
}
