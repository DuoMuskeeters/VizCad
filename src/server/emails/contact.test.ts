import { describe, expect, it } from 'vitest'
import { contactEmail } from './contact'

const mail = {
  id: 'm1', name: 'Ada', email: 'ada@example.com', company: null, message: 'Hi\r\nName: forged\u0007\u2028line', locale: 'en', createdAt: new Date(Date.UTC(2026, 11, 4, 10)),
}

describe('contactEmail', () => {
  it('is plain text to the recipient with Reply-To the sender; every message line is quoted and control characters are dropped', () => {
    const out = contactEmail('team@viz-cad.test', mail)
    expect(out).toMatchObject({ to: 'team@viz-cad.test', replyTo: 'ada@example.com', subject: 'VizCad contact form: Ada' })
    expect(out.html).toBeUndefined()
    expect(out.text).toContain('Company: -\nLanguage: en\nSent: 2026-12-04T10:00:00.000Z\nMessage id: m1')
    expect(out.text).toContain('\n> Hi\n> Name: forgedline\n')
    expect(out.text).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f\u2028]/)
  })
})
