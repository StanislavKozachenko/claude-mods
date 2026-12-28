import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { TurnStats } from '../types'
import { addCall, emptyStats, fileLines, keepNewest, summarize } from './stats'

const lines = atom({ plugin: 'turn-stats', key: 'lines' } as const, {})

/** Summaries kept across sessions, so a resumed transcript keeps them. */
const STORE_KEY = 'lines'
const MAX_LINES = 200

/** The main turn running now. */
let current: TurnStats | undefined
let costAtStart: number | undefined
/** The turn that just completed, waiting for its turn_duration row. */
let pending: TurnStats | undefined

async function sessionCost($: EngineInterface) {
  return (await $.session.usage()).cost?.usd
}

/** The running turn as it stands, with what it cost so far. */
async function settle($: EngineInterface, stats: TurnStats): Promise<TurnStats> {
  const costAtEnd = await sessionCost($)
  const costUsd = costAtEnd !== undefined && costAtStart !== undefined ? costAtEnd - costAtStart : undefined

  return { ...stats, ...(costUsd === undefined ? {} : { costUsd }) }
}

/** The stored summaries, put into the session's state. */
async function restoreLines($: EngineInterface) {
  const stored = await $.store.get(STORE_KEY)
  if (stored !== null && typeof stored === 'object') {
    await update($, lines, record => ({ ...(stored as Record<string, TurnStats>), ...record }))
  }
}

/** Subagents run turns of their own inside the main one; only the main turn is summarized. */
const isSubagent = (e: object) => 'agentId' in e && e.agentId !== undefined

export const register: Register = (on, options) => {
  const topTools = Math.max(0, Number(options.topTools ?? 3))
  const isCostShown = options.cost !== false

  on('session.start', async ($, e, next) => {
    await restoreLines($)

    return next(e)
  })

  // `/resume`, `/branch` and `/clear` drop the session's state, and no `session.start` follows
  on('session.load', async ($, e, next) => {
    const loaded = await next(e)
    await restoreLines($)

    return loaded
  })

  on('turn.start', async ($, e, next) => {
    if (!isSubagent(e)) {
      // A summary still waiting for its line belongs to a turn that drew none.
      pending = undefined
      current = emptyStats()
      costAtStart = await sessionCost($)
    }

    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (current) {
      const isFailed = ran.deny !== undefined || ran.isError === true
      current = addCall(current, String(e.tool), e as Readonly<Record<string, unknown>>, isFailed, ran.result)
    }

    return ran
  })

  // The summary is settled before the rest of the chain runs, in case the
  // turn_duration row is appended while the turn completes.
  on('turn.complete', async ($, e, next) => {
    if (current && !isSubagent(e)) {
      pending = await settle($, current)
      current = undefined
    }

    return next(e)
  })

  // The TurnDuration line's requestId is the uuid of this row. It may come
  // before turn.complete, so a turn still running is settled here too.
  on('session.append', async ($, e, next) => {
    const isDurationRow = e.message.type === 'system' && e.message.name === 'turn_duration' && e.agentId === undefined
    if (isDurationRow && (pending || current)) {
      const stats = pending ?? (await settle($, current!))
      pending = undefined
      current = undefined
      await update($, lines, record => keepNewest({ ...record, [e.uuid]: stats }, MAX_LINES))
      // Read again first: another session may have stored its own since this one started
      const stored = await $.store.get(STORE_KEY)
      const others = stored !== null && typeof stored === 'object' ? (stored as Record<string, TurnStats>) : {}
      await $.store.set(STORE_KEY, keepNewest({ ...others, [e.uuid]: stats }, MAX_LINES))
    }

    return next(e)
  })

  on('ui.render', { component: 'TurnDuration' }, async ($, e, next) => {
    const stats = (await read($, lines))[e.requestId]
    const line = await next(e)
    // The ctrl+o transcript has room for every tool and the files by name.
    const isExpanded = e.props.isExpanded === true
    const text = stats ? summarize(stats, { topTools: isExpanded ? Infinity : topTools, isCostShown }) : undefined
    if (stats === undefined || text === undefined) return line

    const files = isExpanded && stats.files.length > 0 ? fileLines(stats, await $.session.cwd().catch(() => '')) : []
    const { Box, Text } = $.ui.resolve(e)

    // The engine line takes the full width, so the summary goes on its own row
    // beneath it, under the text after the glyph.
    return (
      <Box flexDirection="column">
        {line}
        <Box paddingLeft={2} flexDirection="column">
          <Text dimColor>{text}</Text>
          {files.map(file => (
            <Box key={file} paddingLeft={2}>
              <Text dimColor>{file}</Text>
            </Box>
          ))}
        </Box>
      </Box>
    )
  })
}
