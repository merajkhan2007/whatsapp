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

  it('includes school visit booking protocol and active-visit dedup warning in auto_reply mode', () => {
    const prompt = buildSystemPrompt({
      userPrompt: null,
      mode: 'auto_reply',
      currentDate: '2026-12-14',
      visitContext: {
        parentName: 'Anita',
        activeVisit: {
          status: 'pending_confirmation',
          preferred_date: '2026-12-20',
          preferred_time: '10:30 AM',
          child_name: 'Aarav',
          admission_class: 'Nursery',
        },
      },
    })
    expect(prompt).toContain('[[BOOK_VISIT:')
    expect(prompt).toContain("Today's date: 2026-12-14.")
    expect(prompt).toContain('Do NOT emit [[BOOK_VISIT:...]] again')
  })
})
