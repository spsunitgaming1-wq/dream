// Receives admission form submissions and forwards the details to the
// institute's WhatsApp numbers through CallMeBot (https://www.callmebot.com).
//
// Each recipient phone needs its own CallMeBot API key, stored in an
// environment variable. A recipient without a key is skipped.

const RECIPIENTS = [
  { phone: '+9779808768576', keyEnv: 'CALLMEBOT_APIKEY_9808768576' },
  { phone: '+9779844272638', keyEnv: 'CALLMEBOT_APIKEY_9844272638' },
]

const MAX_FIELD = 500

function field(body: Record<string, unknown>, name: string, max = 120): string {
  return String(body[name] ?? '').trim().slice(0, max)
}

async function sendWhatsApp(phone: string, apikey: string, text: string): Promise<boolean> {
  const url = new URL('https://api.callmebot.com/whatsapp.php')
  url.searchParams.set('phone', phone)
  url.searchParams.set('text', text)
  url.searchParams.set('apikey', apikey)

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) })
    const reply = await res.text()
    // CallMeBot answers with an HTML page; failures mention an error or an invalid key.
    const failed = !res.ok || /error|invalid|not\s+allowed/i.test(reply)
    if (failed) {
      console.error(`CallMeBot rejected message to ${phone.slice(0, -4)}****: HTTP ${res.status}`)
    }
    return !failed
  } catch (err) {
    console.error(`CallMeBot request to ${phone.slice(0, -4)}**** failed:`, (err as Error).message)
    return false
  }
}

export default async (req: Request) => {
  let body: Record<string, unknown>
  try {
    const type = req.headers.get('content-type') || ''
    body = type.includes('application/json')
      ? await req.json()
      : Object.fromEntries((await req.formData()).entries())
  } catch {
    return Response.json({ error: 'Invalid form data.' }, { status: 400 })
  }

  // Honeypot: real visitors never fill this hidden field.
  if (field(body, 'company')) {
    return Response.json({ ok: true, message: 'Thank you! Our team will contact you shortly.' })
  }

  const student = field(body, 'student')
  const guardian = field(body, 'guardian')
  const phone = field(body, 'phone', 40)
  const email = field(body, 'email')
  const grade = field(body, 'grade')
  const subject = field(body, 'subject')
  const message = field(body, 'message', MAX_FIELD)

  if (!student || !phone || !grade || !subject) {
    return Response.json(
      { error: 'Student name, phone, grade, and interested class are required.' },
      { status: 400 },
    )
  }
  if (phone.replace(/\D/g, '').length < 7) {
    return Response.json({ error: 'Please enter a valid phone number.' }, { status: 400 })
  }

  const submittedAt = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu' })
  const text = [
    '*New admission registration - Dream Rise Institute*',
    '',
    `*Student:* ${student}`,
    guardian ? `*Parent/Guardian:* ${guardian}` : null,
    `*Phone:* ${phone}`,
    email ? `*Email:* ${email}` : null,
    `*Grade/Level:* ${grade}`,
    `*Interested class:* ${subject}`,
    message ? `*Message:* ${message}` : null,
    '',
    `Submitted: ${submittedAt} (Nepal time)`,
  ]
    .filter((line) => line !== null)
    .join('\n')

  const configured = RECIPIENTS.filter((r) => Netlify.env.get(r.keyEnv))
  if (configured.length === 0) {
    // MOCK MODE: no CallMeBot keys are set yet, so the WhatsApp message is
    // written to the function logs instead of being sent. Set
    // CALLMEBOT_APIKEY_9808768576 and/or CALLMEBOT_APIKEY_9844272638 to send for real.
    console.log(`[WhatsApp mock - not sent, no CallMeBot keys configured]\n${text}`)
    return Response.json(
      {
        ok: true,
        mock: true,
        message: 'Thank you! Your registration has been received. Our team will contact you shortly.',
      },
      { status: 201 },
    )
  }

  const results = await Promise.all(
    configured.map((r) => sendWhatsApp(r.phone, Netlify.env.get(r.keyEnv) as string, text)),
  )

  if (!results.some(Boolean)) {
    return Response.json(
      { error: 'We could not send your registration right now. Please try again or call us at 9808768576.' },
      { status: 502 },
    )
  }

  return Response.json(
    {
      ok: true,
      message: 'Thank you! Your registration has been sent to our team. We will contact you shortly.',
    },
    { status: 201 },
  )
}

export const config = {
  path: '/api/registrations',
  method: 'POST',
}
