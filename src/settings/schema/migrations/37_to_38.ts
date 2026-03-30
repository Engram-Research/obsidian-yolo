import type { SettingMigration } from '../setting.types'

/**
 * Migration from version 37 to version 38
 * - Add lightRag settings with defaults
 */
export const migrateFrom37To38: SettingMigration['migrate'] = (data) => {
  const newData: Record<string, unknown> = { ...data, version: 38 }

  // Add lightRag defaults if not present
  if (!newData.lightRag) {
    newData.lightRag = {
      enabled: false,
      enableAutoStart: false,
      command: 'lightrag-server',
      workDir: '',
      port: 9621,
      queryMode: 'hybrid',
      summaryLanguage: 'English',
      chunkSize: 1200,
      chunkOverlap: 100,
      maxAsync: 4,
      entityTypes: '',
      useCustomEntityTypes: false,
      graphViewMode: '2d',
      showCitations: true,
      customEnv: '',
    }
  }

  return newData
}
