import { App, requestUrl } from 'obsidian'

import { QueryProgressState } from '../../components/chat-view/QueryProgress'
import { VectorManager } from '../../database/modules/vector/VectorManager'
import { SelectEmbedding } from '../../database/schema'
import { SmartComposerSettings } from '../../settings/schema/setting.types'
import { EmbeddingModelClient } from '../../types/embedding'

import { getEmbeddingModelClient } from './embedding'

export type LightRagResult = {
  path: string
  content: string
  metadata: {
    startLine: number
    endLine: number
  }
  similarity: number
  source: 'lightrag'
}

// TODO: do we really need this class? It seems like unnecessary abstraction.
export class RAGEngine {
  private app: App
  private settings: SmartComposerSettings
  private vectorManager: VectorManager | null = null
  private embeddingModel: EmbeddingModelClient | null = null

  constructor(
    app: App,
    settings: SmartComposerSettings,
    vectorManager: VectorManager,
  ) {
    this.app = app
    this.settings = settings
    this.vectorManager = vectorManager
    this.embeddingModel = getEmbeddingModelClient({
      settings,
      embeddingModelId: settings.embeddingModelId,
    })
  }

  cleanup() {
    this.embeddingModel = null
    this.vectorManager = null
  }

  // TODO: use addSettingsChangeListener
  setSettings(settings: SmartComposerSettings) {
    this.settings = settings
    this.embeddingModel = getEmbeddingModelClient({
      settings,
      embeddingModelId: settings.embeddingModelId,
    })
  }

  // TODO: Implement automatic vault re-indexing when settings are changed.
  // Currently, users must manually re-index the vault.
  async updateVaultIndex(
    options: { reindexAll: boolean; signal?: AbortSignal } = {
      reindexAll: false,
    },
    onQueryProgressChange?: (queryProgress: QueryProgressState) => void,
  ): Promise<void> {
    if (!this.embeddingModel) {
      throw new Error('Embedding model is not set')
    }
    await this.vectorManager?.updateVaultIndex(
      this.embeddingModel,
      {
        chunkSize: this.settings.ragOptions.chunkSize,
        excludePatterns: this.settings.ragOptions.excludePatterns,
        includePatterns: this.settings.ragOptions.includePatterns,
        reindexAll: options.reindexAll,
        signal: options.signal,
      },
      (indexProgress) => {
        onQueryProgressChange?.({
          type: 'indexing',
          indexProgress,
        })
      },
    )
  }

  private get lightRagBaseUrl(): string {
    const port = this.settings.lightRag?.port ?? 9621
    return `http://localhost:${port}`
  }

  /**
   * Query LightRAG server
   */
  async queryLightRag(
    query: string,
    mode?: string,
  ): Promise<LightRagResult[]> {
    const queryMode = mode ?? this.settings.lightRag?.queryMode ?? 'hybrid'
    const response = await requestUrl({
      url: `${this.lightRagBaseUrl}/query`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query,
        mode: queryMode,
        stream: false,
        only_need_context: false,
      }),
    })

    const data = response.json as {
      response?: string
      references?: Array<{
        source?: string
        content?: string
      }>
    }

    const results: LightRagResult[] = []

    if (data.references && Array.isArray(data.references)) {
      for (const ref of data.references) {
        results.push({
          path: ref.source ?? 'Graph memory',
          content: ref.content ?? '',
          metadata: { startLine: 0, endLine: 0 },
          similarity: 1.0,
          source: 'lightrag',
        })
      }
    }

    // If no structured references, use the response text as a single result
    if (results.length === 0 && data.response) {
      results.push({
        path: 'Graph memory',
        content: data.response,
        metadata: { startLine: 0, endLine: 0 },
        similarity: 1.0,
        source: 'lightrag',
      })
    }

    return results
  }

  /**
   * Insert a document text into LightRAG
   */
  async insertDocumentToLightRag(
    content: string,
    filename: string,
  ): Promise<void> {
    await requestUrl({
      url: `${this.lightRagBaseUrl}/documents/texts`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        texts: [content],
        metadatas: [{ filename }],
      }),
    })
  }

  /**
   * Upload a file to LightRAG via multipart form
   */
  async uploadDocumentToLightRag(filePath: string): Promise<void> {
    const file = this.app.vault.getFileByPath(filePath)
    if (!file) {
      throw new Error(`File not found: ${filePath}`)
    }
    const content = await this.app.vault.read(file)
    // Use text insertion since Obsidian's requestUrl does not natively support multipart
    await this.insertDocumentToLightRag(content, file.name)
  }

  async processQuery({
    query,
    scope,
    onQueryProgressChange,
  }: {
    query: string
    scope?: {
      files: string[]
      folders: string[]
    }
    onQueryProgressChange?: (queryProgress: QueryProgressState) => void
  }): Promise<
    (Omit<SelectEmbedding, 'embedding'> & {
      similarity: number
    })[]
  > {
    // When LightRAG is enabled, route to LightRAG first with vector search fallback
    if (this.settings.lightRag?.enabled) {
      try {
        const lightRagResults = await this.queryLightRag(query)
        if (lightRagResults.length > 0) {
          // Convert LightRagResult to the expected return type
          const mapped = lightRagResults.map((r) => ({
            id: 0,
            path: r.path,
            mtime: 0,
            content: r.content,
            model: 'lightrag',
            dimension: 0,
            metadata: r.metadata,
            similarity: r.similarity,
          }))
          onQueryProgressChange?.({
            type: 'querying-done',
            queryResult: mapped,
          })
          return mapped
        }
      } catch (error) {
        console.warn(
          '[YOLO] LightRAG query failed, falling back to vector search:',
          error,
        )
      }
    }

    if (!this.embeddingModel) {
      throw new Error('Embedding model is not set')
    }
    // TODO: Decide the vault index update strategy.
    // Current approach: Update on every query.
    await this.updateVaultIndex({ reindexAll: false }, onQueryProgressChange)
    const queryEmbedding = await this.getQueryEmbedding(query)
    onQueryProgressChange?.({
      type: 'querying',
    })
    const queryResult =
      (await this.vectorManager?.performSimilaritySearch(
        queryEmbedding,
        this.embeddingModel,
        {
          minSimilarity: this.settings.ragOptions.minSimilarity,
          limit: this.settings.ragOptions.limit,
          scope,
        },
      )) ?? []
    onQueryProgressChange?.({
      type: 'querying-done',
      queryResult,
    })
    return queryResult
  }

  private async getQueryEmbedding(query: string): Promise<number[]> {
    if (!this.embeddingModel) {
      throw new Error('Embedding model is not set')
    }
    return this.embeddingModel.getEmbedding(query)
  }
}
