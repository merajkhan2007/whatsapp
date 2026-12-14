import { describe, expect, it } from 'vitest'
import {
  HANDOFF_SENTINEL,
  aiContextMessageLimit,
  buildSystemPrompt,
} from './defaults'

describe('buildSystemPrompt', () => {
  it('instructs the model to ask follow-up questions on uncertain or incomplete answers', () => {
    const prompt = buildSystemPrompt({
      userPrompt: 'School info',
      mode: 'auto_reply',
    })
    expect(prompt).toContain("Don't know")
    expect(prompt).toContain('Not sure')
    expect(prompt).toContain('follow-up questions')
  })

  it('includes the 4 conditional handover triggers when autoHandoffEnabled is true', () => {
    const prompt = buildSystemPrompt({
      userPrompt: null,
      mode: 'auto_reply',
      autoHandoffEnabled: true,
    })
    expect(prompt).toContain(HANDOFF_SENTINEL)
    expect(prompt).toContain('explicitly requests a human')
    expect(prompt).toContain('cannot answer their core question using verified knowledge')
    expect(prompt).toContain('special arrangement or complaint resolution')
    expect(prompt).toContain('escalation condition')
  })

  it('restricts handover to explicit human requests when autoHandoffEnabled is false', () => {
    const prompt = buildSystemPrompt({
      userPrompt: null,
      mode: 'auto_reply',
      autoHandoffEnabled: false,
    })
    expect(prompt).toContain('Automatic human handover is disabled')
    expect(prompt).toContain('ONLY append')
    expect(prompt).toContain(HANDOFF_SENTINEL)
    expect(prompt).toContain('explicitly requests to speak with a human')
  })

  it('uses an expanded default context message limit for preserving history', () => {
    expect(aiContextMessageLimit()).toBeGreaterThanOrEqual(40)
  })
})
