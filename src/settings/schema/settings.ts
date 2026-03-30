import {
  DEFAULT_CHAT_MODEL_ID,
  DEFAULT_CHAT_MODELS,
  DEFAULT_EMBEDDING_MODELS,
  DEFAULT_PROVIDERS,
} from '../../constants'
import { SETTINGS_SCHEMA_VERSION, SETTING_MIGRATIONS } from './migrations'
import {
  SmartComposerSettings,
  smartComposerSettingsSchema,
} from './setting.types'

function migrateSettings(
  data: Record<string, unknown>,
): Record<string, unknown> {
  let currentData = { ...data }
  let currentVersion = (currentData.version as number) ?? 0

  for (const migration of SETTING_MIGRATIONS) {
    if (
      currentVersion >= migration.fromVersion &&
      currentVersion < migration.toVersion &&
      migration.toVersion <= SETTINGS_SCHEMA_VERSION
    ) {
      console.debug(
        `Migrating settings from ${migration.fromVersion} to ${migration.toVersion}`,
      )
      currentData = migration.migrate(currentData)
      currentVersion = migration.toVersion
    }
  }

  return currentData
}

function seedDefaults(parsed: SmartComposerSettings): SmartComposerSettings {
  const result = { ...parsed }
  if (!result.providers || result.providers.length === 0) {
    result.providers = [...DEFAULT_PROVIDERS]
  }
  if (!result.chatModels || result.chatModels.length === 0) {
    result.chatModels = DEFAULT_CHAT_MODELS.map((m) => ({ ...m }))
  }
  if (!result.embeddingModels || result.embeddingModels.length === 0) {
    result.embeddingModels = DEFAULT_EMBEDDING_MODELS.map((m) => ({ ...m }))
  }
  // Ensure a default chat model is selected
  if (!result.chatModelId && result.chatModels.length > 0) {
    const enabledModel = result.chatModels.find((m) => m.enable)
    result.chatModelId = enabledModel?.id ?? result.chatModels[0].id ?? DEFAULT_CHAT_MODEL_ID
  }
  // Ensure a default embedding model is selected
  if (!result.embeddingModelId && result.embeddingModels.length > 0) {
    result.embeddingModelId = result.embeddingModels[0].id
  }
  return result
}

export function parseSmartComposerSettings(
  data: unknown,
): SmartComposerSettings {
  try {
    if (
      !data ||
      (typeof data === 'object' &&
        data !== null &&
        Object.keys(data as Record<string, unknown>).length === 0)
    ) {
      const parsed = smartComposerSettingsSchema.parse({})
      return seedDefaults({ ...parsed, version: SETTINGS_SCHEMA_VERSION })
    }

    const migratedData = migrateSettings(data as Record<string, unknown>)
    const parsed = smartComposerSettingsSchema.parse(migratedData)
    return seedDefaults({ ...parsed, version: SETTINGS_SCHEMA_VERSION })
  } catch (error) {
    console.warn('Invalid settings provided, using defaults:', error)
    const defaults = smartComposerSettingsSchema.parse({})
    return seedDefaults({ ...defaults, version: SETTINGS_SCHEMA_VERSION })
  }
}
