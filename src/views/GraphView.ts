import { ItemView, WorkspaceLeaf } from 'obsidian'
import Graph from 'graphology'
import { parse as parseGraphML } from 'graphology-graphml'
import forceAtlas2 from 'graphology-layout-forceatlas2'
import Sigma from 'sigma'

import type SmartComposerPlugin from '../main'

export const GRAPH_VIEW_TYPE = 'yolo-graph-view'

export class GraphView extends ItemView {
  private plugin: SmartComposerPlugin
  private sigma: Sigma | null = null
  private graph: Graph | null = null
  private containerEl_graph: HTMLDivElement | null = null
  private sidebarEl: HTMLDivElement | null = null
  private filterInput: HTMLInputElement | null = null
  private nodeListEl: HTMLDivElement | null = null

  constructor(leaf: WorkspaceLeaf, plugin: SmartComposerPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  getViewType(): string {
    return GRAPH_VIEW_TYPE
  }

  getDisplayText(): string {
    return 'LightRAG Graph'
  }

  getIcon(): string {
    return 'git-fork'
  }

  async onOpen(): Promise<void> {
    const container = this.containerEl.children[1] as HTMLElement
    container.empty()
    container.style.display = 'flex'
    container.style.flexDirection = 'row'
    container.style.height = '100%'

    // Create sidebar
    this.sidebarEl = container.createDiv({
      cls: 'yolo-graph-sidebar',
    })
    this.sidebarEl.style.width = '250px'
    this.sidebarEl.style.minWidth = '200px'
    this.sidebarEl.style.borderRight = '1px solid var(--background-modifier-border)'
    this.sidebarEl.style.display = 'flex'
    this.sidebarEl.style.flexDirection = 'column'
    this.sidebarEl.style.overflow = 'hidden'

    // Filter input
    this.filterInput = this.sidebarEl.createEl('input', {
      type: 'text',
      placeholder: 'Filter nodes...',
      cls: 'yolo-graph-filter-input',
    })
    this.filterInput.style.margin = '8px'
    this.filterInput.style.padding = '6px 8px'
    this.filterInput.style.borderRadius = '4px'
    this.filterInput.style.border = '1px solid var(--background-modifier-border)'
    this.filterInput.style.background = 'var(--background-primary)'
    this.filterInput.style.color = 'var(--text-normal)'
    this.filterInput.addEventListener('input', () => this.filterNodeList())

    // Node list container
    this.nodeListEl = this.sidebarEl.createDiv({
      cls: 'yolo-graph-node-list',
    })
    this.nodeListEl.style.flex = '1'
    this.nodeListEl.style.overflowY = 'auto'
    this.nodeListEl.style.padding = '4px 8px'

    // Create graph container
    this.containerEl_graph = container.createDiv({
      cls: 'yolo-graph-canvas-container',
    })
    this.containerEl_graph.style.flex = '1'
    this.containerEl_graph.style.position = 'relative'
    this.containerEl_graph.style.minHeight = '400px'

    await this.loadAndRenderGraph()
  }

  async onClose(): Promise<void> {
    if (this.sigma) {
      this.sigma.kill()
      this.sigma = null
    }
    this.graph = null
  }

  private async loadAndRenderGraph(): Promise<void> {
    const workDir = this.plugin.settings.lightRag?.workDir
    if (!workDir) {
      this.showMessage('LightRAG working directory not configured.')
      return
    }

    const graphmlPath = `${workDir}/graph_chunk_entity_relation.graphml`

    try {
      // Read graphml file from the filesystem
      const fs = require('fs')
      const path = require('path')

      // Resolve full path - workDir may be relative to vault
      let fullPath: string
      const adapter = this.app.vault.adapter as { basePath?: string }
      if (path.isAbsolute(workDir)) {
        fullPath = path.join(workDir, 'graph_chunk_entity_relation.graphml')
      } else if (adapter.basePath) {
        fullPath = path.join(
          adapter.basePath,
          workDir,
          'graph_chunk_entity_relation.graphml',
        )
      } else {
        fullPath = graphmlPath
      }

      if (!fs.existsSync(fullPath)) {
        this.showMessage(
          `GraphML file not found at: ${fullPath}\nRun LightRAG ingestion first.`,
        )
        return
      }

      const graphmlContent = fs.readFileSync(fullPath, 'utf-8')

      // Parse GraphML into a graphology graph
      this.graph = new Graph()
      try {
        const parsed = parseGraphML(Graph, graphmlContent)
        // Copy nodes and edges, filtering out internal chunk/doc nodes
        parsed.forEachNode((node, attrs) => {
          if (
            node.startsWith('chunk-') ||
            node.startsWith('doc-')
          ) {
            return
          }
          this.graph!.addNode(node, {
            label: attrs.label || node,
            size: 5,
            color: '#6366f1',
            ...attrs,
          })
        })

        parsed.forEachEdge(
          (edge, attrs, source, target) => {
            if (
              !this.graph!.hasNode(source) ||
              !this.graph!.hasNode(target)
            ) {
              return
            }
            this.graph!.addEdge(source, target, {
              ...attrs,
              size: 1,
              color: '#94a3b8',
            })
          },
        )
      } catch (parseError) {
        console.warn('[YOLO] GraphML parse error, attempting manual parse:', parseError)
        this.parseGraphMLManually(graphmlContent)
      }

      if (this.graph.order === 0) {
        this.showMessage('No entity nodes found in graph.')
        return
      }

      // Run ForceAtlas2 layout for initial positioning
      forceAtlas2.assign(this.graph, {
        iterations: 100,
        settings: {
          gravity: 1,
          scalingRatio: 2,
        },
      })

      // Render with Sigma
      if (this.containerEl_graph) {
        this.sigma = new Sigma(this.graph, this.containerEl_graph, {
          renderEdgeLabels: false,
          defaultNodeColor: '#6366f1',
          defaultEdgeColor: '#94a3b8',
        })

        // Node click handler: highlight node + neighbors
        this.sigma.on('clickNode', ({ node }) => {
          this.highlightNode(node)
        })

        // Click on stage to reset highlights
        this.sigma.on('clickStage', () => {
          this.resetHighlights()
        })
      }

      // Populate node list
      this.populateNodeList()
    } catch (error) {
      console.error('[YOLO] Failed to load graph:', error)
      this.showMessage(`Failed to load graph: ${String(error)}`)
    }
  }

  private parseGraphMLManually(xmlContent: string): void {
    // Fallback manual parser using fast-xml-parser
    const { XMLParser } = require('fast-xml-parser')
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
    })
    const parsed = parser.parse(xmlContent)

    const graphml = parsed.graphml
    if (!graphml?.graph) return

    const graph = graphml.graph
    const nodes = Array.isArray(graph.node)
      ? graph.node
      : graph.node
        ? [graph.node]
        : []
    const edges = Array.isArray(graph.edge)
      ? graph.edge
      : graph.edge
        ? [graph.edge]
        : []

    for (const node of nodes) {
      const id = node['@_id'] ?? ''
      if (id.startsWith('chunk-') || id.startsWith('doc-')) continue

      // Extract label from data elements
      let label = id
      const dataElements = Array.isArray(node.data)
        ? node.data
        : node.data
          ? [node.data]
          : []
      for (const d of dataElements) {
        if (
          d['@_key'] === 'label' ||
          d['@_key'] === 'd0' ||
          d['@_key'] === 'entity_type'
        ) {
          label = d['#text'] ?? d ?? label
        }
      }

      if (!this.graph!.hasNode(id)) {
        this.graph!.addNode(id, {
          label: String(label),
          size: 5,
          color: '#6366f1',
        })
      }
    }

    for (const edge of edges) {
      const source = edge['@_source'] ?? ''
      const target = edge['@_target'] ?? ''
      if (
        !this.graph!.hasNode(source) ||
        !this.graph!.hasNode(target)
      ) {
        continue
      }
      try {
        this.graph!.addEdge(source, target, {
          size: 1,
          color: '#94a3b8',
        })
      } catch {
        // Skip duplicate edges
      }
    }
  }

  private highlightNode(node: string): void {
    if (!this.graph || !this.sigma) return

    const neighbors = new Set(this.graph.neighbors(node))
    neighbors.add(node)

    this.graph.forEachNode((n, attrs) => {
      if (neighbors.has(n)) {
        this.graph!.setNodeAttribute(n, 'color', '#6366f1')
        this.graph!.setNodeAttribute(n, 'size', n === node ? 10 : 7)
      } else {
        this.graph!.setNodeAttribute(n, 'color', '#cbd5e1')
        this.graph!.setNodeAttribute(n, 'size', 3)
      }
    })

    this.graph.forEachEdge((e, attrs, source, target) => {
      if (neighbors.has(source) && neighbors.has(target)) {
        this.graph!.setEdgeAttribute(e, 'color', '#6366f1')
        this.graph!.setEdgeAttribute(e, 'size', 2)
      } else {
        this.graph!.setEdgeAttribute(e, 'color', '#e2e8f0')
        this.graph!.setEdgeAttribute(e, 'size', 0.5)
      }
    })

    this.sigma.refresh()

    // Show detail in sidebar
    this.showNodeDetail(node)
  }

  private resetHighlights(): void {
    if (!this.graph || !this.sigma) return

    this.graph.forEachNode((n) => {
      this.graph!.setNodeAttribute(n, 'color', '#6366f1')
      this.graph!.setNodeAttribute(n, 'size', 5)
    })

    this.graph.forEachEdge((e) => {
      this.graph!.setEdgeAttribute(e, 'color', '#94a3b8')
      this.graph!.setEdgeAttribute(e, 'size', 1)
    })

    this.sigma.refresh()
  }

  private showNodeDetail(node: string): void {
    if (!this.graph || !this.nodeListEl) return

    const attrs = this.graph.getNodeAttributes(node)
    const neighbors = this.graph.neighbors(node)
    const degree = this.graph.degree(node)

    // Clear and show detail
    this.nodeListEl.empty()

    const detailEl = this.nodeListEl.createDiv({
      cls: 'yolo-graph-node-detail',
    })
    detailEl.style.padding = '8px 0'

    const backBtn = detailEl.createEl('button', { text: 'Back to list' })
    backBtn.style.marginBottom = '8px'
    backBtn.style.cursor = 'pointer'
    backBtn.addEventListener('click', () => {
      this.resetHighlights()
      this.populateNodeList()
    })

    detailEl.createEl('h4', { text: String(attrs.label || node) })
    detailEl.createEl('p', {
      text: `Connections: ${degree}`,
    })

    if (neighbors.length > 0) {
      detailEl.createEl('h5', { text: 'Neighbors:' })
      const list = detailEl.createEl('ul')
      list.style.paddingLeft = '16px'
      for (const neighbor of neighbors.slice(0, 50)) {
        const neighborAttrs = this.graph!.getNodeAttributes(neighbor)
        const li = list.createEl('li', {
          text: String(neighborAttrs.label || neighbor),
        })
        li.style.cursor = 'pointer'
        li.style.color = 'var(--text-accent)'
        li.addEventListener('click', () => this.highlightNode(neighbor))
      }
    }
  }

  private populateNodeList(): void {
    if (!this.graph || !this.nodeListEl) return
    this.nodeListEl.empty()

    const nodes: { id: string; label: string; degree: number }[] = []
    this.graph.forEachNode((node, attrs) => {
      nodes.push({
        id: node,
        label: String(attrs.label || node),
        degree: this.graph!.degree(node),
      })
    })

    // Sort by degree descending
    nodes.sort((a, b) => b.degree - a.degree)

    const filterValue = this.filterInput?.value?.toLowerCase() ?? ''

    for (const node of nodes) {
      if (filterValue && !node.label.toLowerCase().includes(filterValue)) {
        continue
      }
      const el = this.nodeListEl.createDiv({
        cls: 'yolo-graph-node-item',
      })
      el.style.padding = '4px 0'
      el.style.cursor = 'pointer'
      el.style.borderBottom = '1px solid var(--background-modifier-border)'

      const labelSpan = el.createEl('span', { text: node.label })
      labelSpan.style.fontWeight = '500'

      const degreeSpan = el.createEl('span', {
        text: ` (${node.degree})`,
      })
      degreeSpan.style.color = 'var(--text-muted)'
      degreeSpan.style.fontSize = '0.85em'

      el.addEventListener('click', () => {
        this.highlightNode(node.id)
        if (this.sigma) {
          const nodePos = this.sigma.getNodeDisplayData(node.id)
          if (nodePos) {
            this.sigma.getCamera().animate(
              { x: nodePos.x, y: nodePos.y, ratio: 0.3 },
              { duration: 500 },
            )
          }
        }
      })
    }
  }

  private filterNodeList(): void {
    this.populateNodeList()
  }

  private showMessage(message: string): void {
    if (this.containerEl_graph) {
      this.containerEl_graph.empty()
      const msgEl = this.containerEl_graph.createDiv()
      msgEl.style.padding = '20px'
      msgEl.style.color = 'var(--text-muted)'
      msgEl.style.whiteSpace = 'pre-wrap'
      msgEl.textContent = message
    }
  }
}
