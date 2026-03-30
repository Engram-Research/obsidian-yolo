export type InlineEditTemplateCategory = 'writing' | 'research' | 'custom'

export type InlineEditTemplate = {
  id: string
  label: string
  instruction: string
  category: InlineEditTemplateCategory
  enabled: boolean
}

export const BUILTIN_WRITING_TEMPLATES: InlineEditTemplate[] = [
  {
    id: 'fix-grammar',
    label: 'Fix grammar',
    instruction: 'Fix grammar and spelling errors. Preserve the original meaning and markdown formatting.',
    category: 'writing',
    enabled: true,
  },
  {
    id: 'simplify',
    label: 'Simplify',
    instruction: 'Simplify this text, making it clearer and more concise. Preserve markdown formatting.',
    category: 'writing',
    enabled: true,
  },
  {
    id: 'expand',
    label: 'Expand',
    instruction: 'Expand this text with more detail and explanation. Preserve markdown formatting.',
    category: 'writing',
    enabled: true,
  },
  {
    id: 'summarize',
    label: 'Summarize',
    instruction: 'Summarize this text concisely. Preserve markdown formatting.',
    category: 'writing',
    enabled: true,
  },
  {
    id: 'make-list',
    label: 'Make list',
    instruction: 'Convert this text into a bulleted markdown list.',
    category: 'writing',
    enabled: true,
  },
]

export const BUILTIN_RESEARCH_TEMPLATES: InlineEditTemplate[] = [
  {
    id: 'extract-claims',
    label: 'Extract claims',
    instruction: 'Extract the key claims from this text as a bulleted markdown list.',
    category: 'research',
    enabled: true,
  },
  {
    id: 'generate-questions',
    label: 'Generate questions',
    instruction: 'Generate thoughtful questions about this text as a bulleted markdown list.',
    category: 'research',
    enabled: true,
  },
  {
    id: 'link-to-vault',
    label: 'Link to vault',
    instruction: 'Suggest [[wiki links]] to existing vault notes that relate to this content. Output the original text with wiki links woven in where relevant.',
    category: 'research',
    enabled: true,
  },
]

export const ALL_BUILTIN_TEMPLATES: InlineEditTemplate[] = [
  ...BUILTIN_WRITING_TEMPLATES,
  ...BUILTIN_RESEARCH_TEMPLATES,
]

export function getActiveTemplates(
  customTemplates?: InlineEditTemplate[],
): {
  writing: InlineEditTemplate[]
  research: InlineEditTemplate[]
  custom: InlineEditTemplate[]
} {
  const builtinWriting = BUILTIN_WRITING_TEMPLATES.filter((t) => t.enabled)
  const builtinResearch = BUILTIN_RESEARCH_TEMPLATES.filter((t) => t.enabled)
  const custom = (customTemplates ?? []).filter((t) => t.enabled)

  return {
    writing: builtinWriting,
    research: builtinResearch,
    custom,
  }
}
