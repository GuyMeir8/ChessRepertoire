// PGN import and export (SPEC §7.1).
// Drawings use the standard [%cal ...] (arrows) and [%csl ...] (squares)
// comment commands that Lichess and ChessBase read. "Also acceptable" moves
// are marked with our own [%alt] command, retired lines with [%retired],
// and custom questions with
// [%q <question as URL-encoded JSON>] (no "}" or "]" inside); other apps
// ignore these.

import { Chess } from 'chess.js'
import {
  addMove,
  createTree,
  positionKey,
  savedPart,
  setAlsoAcceptable,
  setRetired,
  setComment,
  setQuestions,
  setShapes,
  START_FEN,
  type MoveNode,
  type MoveTree,
  type Question,
} from './tree'
import { parseShape } from './shapes'
import type { RepColor } from './db'

// ---------------------------------------------------------------- export

export interface PgnSource {
  name: string
  color: RepColor
  tree: MoveTree
}

function pgnDate(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`
}

function headerValue(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

/** The {comment} for a node, or '' when it has nothing to say. */
function commentFor(node: MoveNode): string {
  const parts: string[] = []
  // A "}" would end the comment early, so it cannot appear inside one.
  if (node.comment?.trim()) parts.push(node.comment.trim().replace(/}/g, ')'))
  const arrows = (node.shapes ?? []).filter((s) => parseShape(s)?.dest)
  const squares = (node.shapes ?? []).filter((s) => parseShape(s) && !parseShape(s)!.dest)
  if (arrows.length) parts.push(`[%cal ${arrows.join(',')}]`)
  if (squares.length) parts.push(`[%csl ${squares.join(',')}]`)
  if (node.alsoAcceptable) parts.push('[%alt]')
  if (node.retired) parts.push('[%retired]')
  for (const q of node.questions ?? []) parts.push(`[%q ${encodeURIComponent(JSON.stringify(q))}]`)
  return parts.length ? `{${parts.join(' ')}}` : ''
}

function moveText(node: MoveNode, forceNumber: boolean): string {
  const moveNo = Math.ceil(node.ply / 2)
  if (node.ply % 2 === 1) return `${moveNo}. ${node.san}`
  return forceNumber ? `${moveNo}... ${node.san}` : node.san
}

/** Wrap tokens into lines of at most `width` characters (long tokens stay whole). */
function wrap(tokens: string[], width = 80): string {
  const lines: string[] = []
  let line = ''
  for (const t of tokens) {
    if (line && line.length + 1 + t.length > width) {
      lines.push(line)
      line = t
    } else {
      line = line ? `${line} ${t}` : t
    }
  }
  if (line) lines.push(line)
  return lines.join('\n')
}

/** The repertoire as one PGN game, with sidelines as variations. Unsaved moves are left out. */
export function exportPgn(source: PgnSource, now = Date.now()): string {
  const tree = savedPart(source.tree)
  const nodes = tree.nodes
  const headers: [string, string][] = [
    ['Event', source.name],
    ['Site', 'Chess Repertoire'],
    ['Date', pgnDate(now)],
    ['White', '?'],
    ['Black', '?'],
    ['Result', '*'],
    ['Orientation', source.color === 'black' ? 'black' : 'white'],
    ['RepertoireColor', source.color],
  ]

  const tokens: string[] = []
  const push = (t: string) => t && tokens.push(t)

  function writeFrom(parentId: string, forceNumber: boolean) {
    let parent = nodes[parentId]
    let force = forceNumber
    while (parent.children.length) {
      const [main, ...sides] = parent.children.map((id) => nodes[id])
      push(moveText(main, force))
      const c = commentFor(main)
      push(c)
      force = c !== ''
      for (const side of sides) {
        push('(' + moveText(side, true))
        const sc = commentFor(side)
        push(sc)
        writeFrom(side.id, sc !== '')
        tokens[tokens.length - 1] += ')'
      }
      if (sides.length) force = true
      parent = main
    }
  }

  push(commentFor(nodes[tree.rootId]))
  writeFrom(tree.rootId, false)
  tokens.push('*')

  const head = headers.map(([k, v]) => `[${k} "${headerValue(v)}"]`).join('\n')
  return `${head}\n\n${wrap(tokens)}\n`
}

// ---------------------------------------------------------------- import

type Token =
  | { t: 'header'; key: string; value: string }
  | { t: 'comment'; text: string }
  | { t: 'open' }
  | { t: 'close' }
  | { t: 'move'; san: string }
  | { t: 'result' }

const RESULTS = new Set(['1-0', '0-1', '1/2-1/2', '*'])

function tokenize(text: string): Token[] {
  const out: Token[] = []
  let i = 0
  const n = text.length
  while (i < n) {
    const ch = text[i]
    if (/\s/.test(ch)) {
      i++
    } else if (ch === '[') {
      const m = /^\[\s*(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]/.exec(text.slice(i, i + 2000))
      if (m) {
        out.push({ t: 'header', key: m[1], value: m[2].replace(/\\(.)/g, '$1') })
        i += m[0].length
      } else {
        i++
      }
    } else if (ch === '{') {
      const end = text.indexOf('}', i + 1)
      const stop = end === -1 ? n : end
      out.push({ t: 'comment', text: text.slice(i + 1, stop) })
      i = stop + 1
    } else if (ch === ';') {
      const end = text.indexOf('\n', i)
      const stop = end === -1 ? n : end
      out.push({ t: 'comment', text: text.slice(i + 1, stop) })
      i = stop
    } else if (ch === '%' && (i === 0 || text[i - 1] === '\n')) {
      const end = text.indexOf('\n', i)
      i = end === -1 ? n : end
    } else if (ch === '(') {
      out.push({ t: 'open' })
      i++
    } else if (ch === ')') {
      out.push({ t: 'close' })
      i++
    } else {
      let j = i
      while (j < n && !/[\s(){};[]/.test(text[j])) j++
      if (j === i) j++
      const word = text.slice(i, j)
      i = j
      if (RESULTS.has(word)) {
        out.push({ t: 'result' })
        continue
      }
      if (word.startsWith('$')) continue // NAG (!, ?, ...): not kept
      // "12." / "12..." move numbers, possibly glued to the move ("12...Nf6").
      let san = word.replace(/^\d+\.+/, '')
      san = san.replace(/[!?]+$/, '').replace(/^0-0-0/, 'O-O-O').replace(/^0-0/, 'O-O')
      if (!san || /^[!?]+$/.test(san) || san === 'e.p.') continue
      out.push({ t: 'move', san })
    }
  }
  return out
}

interface ParsedComment {
  text: string
  shapes: string[]
  alt: boolean
  retired: boolean
  questions: Question[]
}

/** A question read from a PGN, or null if it is not a valid one. */
export function parseQuestion(data: unknown): Question | null {
  const q = data as Partial<Question> & Record<string, unknown>
  if (!q || typeof q.id !== 'string' || typeof q.prompt !== 'string') return null
  if (q.kind === 'choice') {
    const options = q.options as unknown
    const correct = q.correct as unknown
    if (!Array.isArray(options) || !options.every((o) => typeof o === 'string')) return null
    if (!Array.isArray(correct) || !correct.every((i) => Number.isInteger(i) && i >= 0 && i < options.length)) return null
    if (correct.length === 0) return null
    return { id: q.id, kind: 'choice', prompt: q.prompt, options, correct }
  }
  if (q.kind === 'squares') {
    const squares = q.squares as unknown
    if (!Array.isArray(squares) || squares.length === 0 || !squares.every((x) => typeof x === 'string' && /^[a-h][1-8]$/.test(x))) return null
    return { id: q.id, kind: 'squares', prompt: q.prompt, squares }
  }
  return null
}

function parseComment(raw: string): ParsedComment {
  const shapes: string[] = []
  const questions: Question[] = []
  let alt = false
  let retired = false
  const text = raw
    .replace(/\[%(\w+)([^\]]*)\]/g, (_, cmd: string, args: string) => {
      if (cmd === 'cal' || cmd === 'csl') {
        for (const s of args.split(',').map((x) => x.trim())) if (parseShape(s)) shapes.push(s)
      } else if (cmd === 'alt') {
        alt = true
      } else if (cmd === 'retired') {
        retired = true
      } else if (cmd === 'q') {
        try {
          const q = parseQuestion(JSON.parse(decodeURIComponent(args.trim())))
          if (q) questions.push(q)
        } catch {
          // A damaged question is skipped.
        }
      }
      return '' // other commands (clock, eval, ...) are dropped
    })
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim()
  return { text, shapes, alt, retired, questions }
}

export interface PgnImport {
  tree: MoveTree
  /** Suggested name and color from the PGN headers. */
  name: string
  color: RepColor
  /** Games (Lichess study chapters) read into the tree. */
  games: number
  /** Problems found, in plain words (illegal moves, unsupported start positions). */
  warnings: string[]
}

function guessName(events: string[]): string {
  const names = events.filter((e) => e && e !== '?')
  if (names.length === 0) return ''
  // Lichess study chapters are exported as "Study name: Chapter name".
  const prefix = names[0].split(': ')[0]
  if (names.length > 1 && names.every((e) => e.startsWith(prefix + ': '))) return prefix
  return names.length > 1 ? prefix : names[0]
}

function guessColor(headers: Record<string, string>): RepColor {
  const v = (headers.RepertoireColor ?? headers.Orientation ?? '').toLowerCase()
  return v === 'black' || v === 'both' ? v : 'white'
}

/**
 * Read PGN text (one game or many, e.g. all chapters of a Lichess study) into
 * one move tree. Games that share moves are combined; the first game's moves
 * become the main line.
 */
export function importPgn(text: string): PgnImport {
  const tokens = tokenize(text.replace(/^﻿/, ''))

  // Split into games: headers after moves (or a result) start a new game.
  const games: { headers: Record<string, string>; tokens: Token[] }[] = []
  let current: { headers: Record<string, string>; tokens: Token[] } | null = null
  let ended = false
  for (const tok of tokens) {
    if (tok.t === 'header') {
      if (!current || current.tokens.length > 0 || ended) {
        current = { headers: {}, tokens: [] }
        games.push(current)
        ended = false
      }
      current.headers[tok.key] = tok.value
      continue
    }
    if (!current || ended) {
      current = { headers: {}, tokens: [] }
      games.push(current)
      ended = false
    }
    if (tok.t === 'result') ended = true
    else current.tokens.push(tok)
  }

  let tree = createTree()
  const warnings: string[] = []
  let read = 0

  const addComment = (nodeId: string, c: ParsedComment) => {
    const node = tree.nodes[nodeId]
    if (c.text) {
      const old = node.comment?.trim()
      if (!old) tree = setComment(tree, nodeId, c.text)
      else if (!old.includes(c.text)) tree = setComment(tree, nodeId, `${old}\n\n${c.text}`)
    }
    if (c.shapes.length) {
      const merged = [...(node.shapes ?? [])]
      for (const s of c.shapes) if (!merged.includes(s)) merged.push(s)
      tree = setShapes(tree, nodeId, merged)
    }
    if (c.alt && node.parentId) tree = setAlsoAcceptable(tree, nodeId, true)
    if (c.retired && node.parentId) tree = setRetired(tree, nodeId, true)
    if (c.questions.length) {
      const existing = tree.nodes[nodeId].questions ?? []
      const added = c.questions.filter((q) => !existing.some((e) => e.id === q.id))
      if (added.length) tree = setQuestions(tree, nodeId, [...existing, ...added])
    }
  }

  games.forEach((game, index) => {
    const label = game.headers.Event && game.headers.Event !== '?' ? `“${game.headers.Event}”` : `game ${index + 1}`
    const variant = game.headers.Variant
    if (variant && !/^(standard|from position)$/i.test(variant)) {
      warnings.push(`Skipped ${label}: it is ${variant}, not standard chess.`)
      return
    }
    const fen = game.headers.FEN
    if (fen && positionKey(fen) !== positionKey(START_FEN)) {
      warnings.push(`Skipped ${label}: it starts from a set-up position, which is not supported yet.`)
      return
    }
    if (!game.tokens.some((t) => t.t === 'move') && !game.tokens.some((t) => t.t === 'comment')) return
    read++

    let cur = tree.rootId
    let prev: string | null = null
    let broken = false
    let started = false // a move has been played in this line
    let pending: ParsedComment[] = []
    const stack: { cur: string; prev: string | null; broken: boolean; started: boolean }[] = []

    for (const tok of game.tokens) {
      if (tok.t === 'move') {
        if (broken) continue
        const chess = new Chess(tree.nodes[cur].fen)
        let m
        try {
          m = chess.move(tok.san, { strict: false })
        } catch {
          m = null
        }
        if (!m) {
          warnings.push(`In ${label}: “${tok.san}” is not a legal move there; the rest of that line was skipped.`)
          broken = true
          continue
        }
        const res = addMove(tree, cur, { san: m.san, uci: m.from + m.to + (m.promotion ?? ''), fen: chess.fen() })
        tree = res.tree
        prev = cur
        cur = res.nodeId
        started = true
        for (const c of pending) addComment(cur, c)
        pending = []
      } else if (tok.t === 'comment') {
        if (broken) continue
        const c = parseComment(tok.text)
        if (!c.text && !c.shapes.length && !c.alt && !c.retired && !c.questions.length) continue
        // Before the first move of a game: about the start position.
        // Before the first move of a variation: about that variation's first move.
        if (!started && stack.length === 0) addComment(tree.rootId, c)
        else if (!started) pending.push(c)
        else addComment(cur, c)
      } else if (tok.t === 'open') {
        stack.push({ cur, prev, broken, started })
        if (prev === null) broken = true
        else {
          cur = prev
          prev = tree.nodes[cur].parentId
        }
        started = false
        pending = []
      } else if (tok.t === 'close') {
        const s = stack.pop()
        if (s) ({ cur, prev, broken, started } = s)
        pending = []
      }
    }
  })

  const first = games.find((g) => Object.keys(g.headers).length) ?? { headers: {} }
  return {
    tree,
    name: guessName(games.map((g) => g.headers.Event ?? '')),
    color: guessColor(first.headers),
    games: read,
    warnings,
  }
}
