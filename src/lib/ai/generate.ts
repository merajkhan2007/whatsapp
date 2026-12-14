import {
  AiError,
  type AiConfig,
  type AiUsage,
  type ChatMessage,
  type GenerateResult,
  type ParsedVisitBooking,
} from './types'
import { HANDOFF_SENTINEL, aiRequestTimeoutMs } from './defaults'
import { generateOpenAi } from './providers/openai'
import { generateOpenAiCompatible } from './providers/openai-compatible'
import { generateAnthropic } from './providers/anthropic'

export interface GenerateArgs {
  config: AiConfig
  /** Fully-built system prompt (see `buildSystemPrompt`). */
  systemPrompt: string
  /** Recent conversation turns, oldest first. */
  messages: ChatMessage[]
}

/**
 * Generate the next reply from the account's configured provider.
 * Dispatches to the right adapter, then parses the handoff sentinel out
 * of the raw text. Throws `AiError` on any provider/network failure.
 */
export async function generateReply(args: GenerateArgs): Promise<GenerateResult> {
  const { config, systemPrompt, messages } = args
  const timeoutMs = aiRequestTimeoutMs()
  const providerArgs = {
    apiKey: config.apiKey,
    model: config.model,
    systemPrompt,
    messages,
    timeoutMs,
    baseUrl: config.baseUrl,
  }

  let result: { text: string; usage: AiUsage | null }
  switch (config.provider) {
    case 'openai':
      result = await generateOpenAi(providerArgs)
      break
    case 'openai_compatible':
      result = await generateOpenAiCompatible(providerArgs)
      break
    case 'anthropic':
      result = await generateAnthropic(providerArgs)
      break
    default:
      throw new AiError(`Unsupported AI provider: ${config.provider}`, {
        code: 'unsupported_provider',
        status: 400,
      })
  }

  return parseGeneration(result.text, result.usage)
}

const BOOK_VISIT_REGEX = /\[\[BOOK_VISIT:(\{[\s\S]*?\})\]\]/g

function parseBookVisitPayload(raw: string): ParsedVisitBooking | undefined {
  const matches = [...raw.matchAll(BOOK_VISIT_REGEX)]
  if (matches.length === 0) return undefined

  for (let idx = matches.length - 1; idx >= 0; idx--) {
    const jsonText = matches[idx]?.[1]
    if (!jsonText) continue
    try {
      const parsed = JSON.parse(jsonText) as Record<string, unknown>
      const parent_name =
        typeof parsed.parent_name === 'string' ? parsed.parent_name.trim() : ''
      const child_name =
        typeof parsed.child_name === 'string' ? parsed.child_name.trim() : ''
      const admission_class =
        typeof parsed.admission_class === 'string'
          ? parsed.admission_class.trim()
          : ''
      const preferred_date =
        typeof parsed.preferred_date === 'string'
          ? parsed.preferred_date.trim()
          : ''
      const preferred_time =
        typeof parsed.preferred_time === 'string'
          ? parsed.preferred_time.trim()
          : ''
      const notes =
        typeof parsed.notes === 'string' && parsed.notes.trim()
          ? parsed.notes.trim()
          : undefined

      if (
        parent_name &&
        child_name &&
        admission_class &&
        preferred_date &&
        preferred_time
      ) {
        return {
          parent_name,
          child_name,
          admission_class,
          preferred_date,
          preferred_time,
          ...(notes ? { notes } : {}),
        }
      }
    } catch {
      // Ignore malformed marker JSON; marker text is still stripped below.
    }
  }
  return undefined
}

/**
 * Split the raw model output into `{ text, handoff, visitBooking, usage }`.
 * Both `[[HANDOFF]]` and `[[BOOK_VISIT:{...}]]` are stripped from the
 * customer-facing reply text.
 */
export function parseGeneration(
  raw: string,
  usage: AiUsage | null = null,
): GenerateResult {
  const handoff = raw.includes(HANDOFF_SENTINEL)
  const visitBooking = parseBookVisitPayload(raw)
  const text = raw
    .replace(BOOK_VISIT_REGEX, '')
    .split(HANDOFF_SENTINEL)
    .join('')
    .trim()
  return visitBooking
    ? { text, handoff, visitBooking, usage }
    : { text, handoff, usage }
}
