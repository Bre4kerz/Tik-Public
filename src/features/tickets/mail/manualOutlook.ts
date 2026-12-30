export type MailDraft = {
  to: string
  cc?: string
  subject: string
  body: string
}

export type MailtoResult = {
  url: string
  bodyMustBeCopied: boolean
  bodyCopied: boolean
}

const PRACTICAL_MAILTO_LIMIT = 1800

export function buildMailto(draft: MailDraft): MailtoResult {
  const recipient = encodeURIComponent(draft.to.trim())
  const cc = draft.cc?.trim()
  const ccParam = cc ? `&cc=${encodeURIComponent(cc)}` : ''
  const subject = encodeURIComponent(draft.subject.trim())
  const body = encodeURIComponent(draft.body)
  const fullUrl = `mailto:${recipient}?subject=${subject}${ccParam}&body=${body}`

  if (fullUrl.length <= PRACTICAL_MAILTO_LIMIT) {
    return { url: fullUrl, bodyMustBeCopied: false, bodyCopied: false }
  }

  return {
    url: `mailto:${recipient}?subject=${subject}${ccParam}`,
    bodyMustBeCopied: true,
    bodyCopied: false,
  }
}

export async function openMailDraft(draft: MailDraft): Promise<MailtoResult> {
  const result = buildMailto(draft)
  let bodyCopied = false
  if (result.bodyMustBeCopied) {
    try {
      await navigator.clipboard.writeText(draft.body)
      bodyCopied = true
    } catch {
      bodyCopied = false
    }
  }
  window.location.href = result.url
  return { ...result, bodyCopied }
}
