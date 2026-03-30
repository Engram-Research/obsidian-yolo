import { executeSingleTurn } from '../../../core/ai/single-turn'
import { getChatModelClient } from '../../../core/llm/manager'
import type { SmartComposerSettings } from '../../../settings/schema/setting.types'
import type { LLMRequestBase, RequestMessage } from '../../../types/llm/request'

const INLINE_EDIT_SYSTEM_PROMPT =
  'You are an intelligent assistant that transforms text according to the given instruction. ' +
  'Preserve any markdown formatting (links, emphasis, code, lists) unless explicitly told otherwise. ' +
  'Output ONLY the transformed text without code fences, explanations, or preamble.'

function stripFences(s: string): string {
  const lines = (s ?? '').split('\n')
  if (lines.length > 0 && lines[0].startsWith('```')) lines.shift()
  if (lines.length > 0 && lines[lines.length - 1].startsWith('```'))
    lines.pop()
  return lines.join('\n')
}

export type InlineEditInput = {
  selectedText: string
  instruction: string
  settings: SmartComposerSettings
  signal: AbortSignal
  onStreamDelta?: (delta: string) => void
}

export type InlineEditResult = {
  replacementText: string
}

export async function executeInlineEdit({
  selectedText,
  instruction,
  settings,
  signal,
  onStreamDelta,
}: InlineEditInput): Promise<InlineEditResult> {
  // Use inlineEditModelId > applyModelId > chatModelId
  const modelId =
    settings.continuationOptions?.inlineEditModelId ??
    settings.applyModelId ??
    settings.chatModelId

  const { providerClient, model } = getChatModelClient({
    settings,
    modelId,
  })

  const isBaseModel = Boolean(model.isBaseModel)
  const baseModelSpecialPrompt = (
    settings.chatOptions.baseModelSpecialPrompt ?? ''
  ).trim()
  const basePromptSection =
    isBaseModel && baseModelSpecialPrompt.length > 0
      ? `${baseModelSpecialPrompt}\n\n`
      : ''

  const requestMessages: RequestMessage[] = [
    ...(isBaseModel
      ? []
      : [
          {
            role: 'system' as const,
            content: INLINE_EDIT_SYSTEM_PROMPT,
          },
        ]),
    {
      role: 'user' as const,
      content: `${basePromptSection}Instruction:\n${instruction}\n\nText:\n${selectedText}\n\nOutput only the transformed text.`,
    },
  ]

  const request: LLMRequestBase = {
    model: model.model,
    messages: requestMessages,
  }

  const stream = settings.continuationOptions?.stream ?? true

  let accumulated = ''
  const result = await executeSingleTurn({
    providerClient,
    model,
    request,
    signal,
    stream,
    onStreamDelta: onStreamDelta
      ? ({ contentDelta }) => {
          if (contentDelta) {
            accumulated += contentDelta
            onStreamDelta(accumulated)
          }
        }
      : undefined,
  })

  const content = stripFences(result.content).trim()
  return { replacementText: content }
}
