# YOLO (Engram Fork)

**You Orchestrate, LLM Operates.** Agent-native AI assistant for Obsidian.

> Fork of [Lapis0x0/obsidian-yolo](https://github.com/Lapis0x0/obsidian-yolo) (v1.5.2.1), maintained by [Engram Research](https://github.com/Engram-Research) for internal use.

## Highlights

### Agent Mode

LLMs go beyond Q&A — they can operate on your vault directly.

| Tool Calling + MCP | Custom Skills |
|:--:|:--:|
| ![Agent Tools](./assets/agenttools.gif) | ![Agent Skills](./assets/agentskills.gif) |
| Configure toolchains so Agents can read, write, edit, and organize files | Encapsulate SOPs into reusable skills, invoke with a single sentence |

### Knowledge Base Q&A + Smart Space + Quick Ask

| Knowledge Base Q&A | Smart Space | Quick Ask |
|:--:|:--:|:--:|
| ![RAG Vault](./assets/ragvault.gif) | ![Smart Space](./assets/Smartspace.gif) | ![Quick Ask](./assets/Quickask.gif) |
| Turn your vault into the AI's knowledge base via RAG | Summon anywhere for content generation | Trigger with `@` for inline Q&A, editing, and continuation |

## Features

| Feature | Description |
|---------|-------------|
| Sidebar Chat | LLM conversation with context injection, preset prompts, Markdown parsing |
| Memory System | Remembers preferences and long-term context across conversations |
| Cursor Chat | One-click context addition |
| Tab Completion | Real-time AI-powered completion |
| Multi-Model Support | OpenAI, Claude, Gemini, DeepSeek, OpenRouter, and others |
| i18n | Multi-language support |
| Experimental | Learning Mode, sub-Agents, custom workflows |

## Installation

### Manual Install (from this fork)

1. Download `main.js`, `manifest.json`, `styles.css` from the [latest release](https://github.com/Engram-Research/obsidian-yolo/releases) (or build from source)
2. Create folder: `<vault>/.obsidian/plugins/yolo/`
3. Copy the three files into that folder
4. Enable the plugin in Obsidian Settings > Community Plugins

### Build from Source

```bash
git clone https://github.com/Engram-Research/obsidian-yolo.git
cd obsidian-yolo
npm install
npm run build
# Output: main.js in repo root
```

> **Warning:** This plugin cannot coexist with [Smart Composer](https://github.com/glowingjade/obsidian-smart-composer). Disable or uninstall Smart Composer before using.

## Configuration

Configure your API key in plugin settings:
- [OpenAI](https://platform.openai.com/api-keys) / [Anthropic](https://console.anthropic.com/settings/keys) / [Gemini](https://aistudio.google.com/apikey) / [OpenRouter](https://openrouter.ai/keys)

## Acknowledgments

- [YOLO](https://github.com/Lapis0x0/obsidian-yolo) by Lapis0x0 — the upstream project this fork is based on
- [Smart Composer](https://github.com/glowingjade/obsidian-smart-composer) by glowingjade — the original foundation

## License

[MIT License](LICENSE) — Copyright (c) 2026 Lapis0x0, Engram Research
