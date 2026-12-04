import type { OutgoingEmail } from '../services/Email'

/** A stored contact message, as the email needs it. */
export interface ContactMail {
  readonly id: string
  readonly name: string
  readonly email: string
  readonly company: string | null
  readonly message: string
  readonly locale: string
  readonly createdAt: Date
}

/**
 * Plain text only (no HTML part): visitor input never reaches an HTML renderer. Control characters other than line
 * breaks and tabs are dropped, and every message line is quoted with `> ` so a crafted message cannot pose as our own
 * header lines. CR/LF never reach the headers: the program's Schema rejects them in name and email, and Email
 * (`checkHeaders`) refuses them again before sending.
 */
const clean = (value: string) => value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/g, '')

const quote = (value: string) =>
  clean(value)
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')

/** The internal notification for one contact message. `Reply-To` is the sender, so a reply goes straight to them. */
export const contactEmail = (to: string, mail: ContactMail): OutgoingEmail => ({
  to,
  replyTo: mail.email,
  subject: `VizCad contact form: ${clean(mail.name)}`,
  text: [
    `Name: ${clean(mail.name)}`,
    `Email: ${clean(mail.email)}`,
    `Company: ${mail.company === null ? '-' : clean(mail.company)}`,
    `Language: ${mail.locale}`,
    `Sent: ${mail.createdAt.toISOString()}`,
    `Message id: ${mail.id}`,
    '',
    quote(mail.message),
    '',
    'Reply to this email to answer the sender.',
  ].join('\n'),
})
