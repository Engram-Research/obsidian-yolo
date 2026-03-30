import type { SettingMigration } from '../setting.types'

/**
 * Migration from version 36 to version 37
 * - Add inlineEditModelId and inlineEditTemplates to continuationOptions
 */
export const migrateFrom36To37: SettingMigration['migrate'] = (data) => {
  const newData: Record<string, unknown> = { ...data, version: 37 }
  // No data transformation needed - the new fields are optional with defaults
  return newData
}
