// Stockfish running in a Web Worker (offline; the engine files are bundled
// with the app, see scripts/copy-engine.mjs). One engine for the whole app.

import { parseInfo, type EngineLine } from './uci'

export interface Analysis {
  fen: string
  /** Best lines, best first, at the deepest depth reached so far. */
  lines: EngineLine[]
  depth: number
  /** The search has finished (reached the depth limit). */
  done: boolean
}

export interface AnalysisRequest {
  fen: string
  /** Number of lines to show (MultiPV). */
  multiPv: number
  /** Depth limit; 0 = keep searching until stopped. */
  depth: number
  onUpdate: (a: Analysis) => void
}

const UPDATE_EVERY_MS = 200

class StockfishEngine {
  private worker: Worker | null = null
  private ready: Promise<void> | null = null
  private readyResolve: (() => void) | null = null
  /** A "go" was sent and its "bestmove" has not arrived yet. */
  private searching = false
  /** "stop" was sent: ignore output until "bestmove". */
  private stopping = false
  private current: AnalysisRequest | null = null
  private pending: AnalysisRequest | null = null
  private lines = new Map<number, EngineLine>()
  private lastEmit = 0
  private emitTimer: ReturnType<typeof setTimeout> | null = null
  failed: string | null = null

  private boot(): Promise<void> {
    if (this.ready) return this.ready
    this.ready = new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve
      try {
        this.worker = new Worker(`${import.meta.env.BASE_URL}stockfish/stockfish.js`)
      } catch (e) {
        this.failed = 'The engine could not be started on this device.'
        reject(e)
        return
      }
      this.worker.onmessage = (e: MessageEvent) => this.onLine(String(e.data))
      this.worker.onerror = () => {
        this.failed = 'The engine stopped working. Reopen the app to try again.'
        reject(new Error(this.failed))
      }
      this.post('uci')
    })
    return this.ready
  }

  private post(cmd: string) {
    this.worker?.postMessage(cmd)
  }

  private onLine(line: string) {
    if (line === 'uciok') {
      this.post('setoption name Hash value 32')
      this.post('isready')
      return
    }
    if (line === 'readyok') {
      this.readyResolve?.()
      this.readyResolve = null
      return
    }
    if (line.startsWith('bestmove')) {
      this.searching = false
      const finished = !this.stopping && this.current
      this.stopping = false
      if (finished) this.emit(true)
      this.current = null
      if (this.pending) this.startPending()
      return
    }
    if (this.stopping || !this.current || !line.startsWith('info ')) return
    const parsed = parseInfo(line, this.current.fen.split(' ')[1] === 'w')
    if (!parsed || parsed.pv.length === 0) return
    // A new depth for line 1 starts a new set of lines.
    if (parsed.rank === 1 && parsed.depth > (this.lines.get(1)?.depth ?? 0)) {
      for (const [rank, l] of this.lines) if (l.depth < parsed.depth - 1) this.lines.delete(rank)
    }
    this.lines.set(parsed.rank, parsed)
    this.scheduleEmit()
  }

  private scheduleEmit() {
    const wait = UPDATE_EVERY_MS - (Date.now() - this.lastEmit)
    if (wait <= 0) this.emit(false)
    else this.emitTimer ??= setTimeout(() => this.emit(false), wait)
  }

  private emit(done: boolean) {
    if (this.emitTimer) clearTimeout(this.emitTimer)
    this.emitTimer = null
    const req = this.current
    if (!req) return
    this.lastEmit = Date.now()
    const lines = [...this.lines.values()].sort((a, b) => a.rank - b.rank).slice(0, req.multiPv)
    req.onUpdate({ fen: req.fen, lines, depth: lines[0]?.depth ?? 0, done })
  }

  private startPending() {
    const req = this.pending!
    this.pending = null
    this.current = req
    this.lines.clear()
    this.post(`setoption name MultiPV value ${req.multiPv}`)
    this.post(`position fen ${req.fen}`)
    this.post(req.depth > 0 ? `go depth ${req.depth}` : 'go infinite')
    this.searching = true
  }

  /** Analyse a position (replacing any analysis in progress). */
  async analyze(req: AnalysisRequest): Promise<void> {
    await this.boot()
    this.pending = req
    if (this.searching) {
      if (!this.stopping) {
        this.stopping = true
        this.post('stop')
      }
    } else {
      this.startPending()
    }
  }

  /** Stop analysing (the engine stays loaded for next time). */
  stop() {
    this.pending = null
    if (this.searching && !this.stopping) {
      this.stopping = true
      this.post('stop')
    }
    this.current = null
  }
}

let engine: StockfishEngine | null = null

export function getEngine(): StockfishEngine {
  engine ??= new StockfishEngine()
  return engine
}
