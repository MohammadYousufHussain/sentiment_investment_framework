import { TONE_BORDER, TONE_DOT, TONE_TEXT } from './Verdict'

const CASES = [
  { key: 'bull', label: 'Bull case', tone: 'good', hint: 'What would have to go right' },
  { key: 'base', label: 'Base case', tone: 'accent', hint: 'The most likely path' },
  { key: 'bear', label: 'Bear case', tone: 'critical', hint: 'What would have to go wrong' },
]

export default function CaseColumns({ cases }) {
  if (!cases) return null
  return (
    <section aria-labelledby="cases-heading" data-testid="cases-section">
      <h2 id="cases-heading" className="text-[11px] uppercase tracking-wide text-ink-muted mb-3">
        Scenarios · next 6–12 months
      </h2>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {CASES.map(({ key, label, tone, hint }) => {
          const c = cases[key]
          return (
            <article
              key={key}
              data-testid={`case-${key}`}
              className={`border rounded-lg bg-surface px-4 py-4 ${TONE_BORDER[tone]}`}
            >
              <h3 className={`text-[11px] font-semibold uppercase tracking-wide ${TONE_TEXT[tone]}`}>{label}</h3>
              <p className="text-[11px] text-ink-muted mb-3">{hint}</p>
              {c ? (
                <>
                  <p className="text-[13px] font-medium text-ink leading-snug mb-3">{c.stance}</p>
                  <ul className="space-y-2">
                    {c.points.map((pt, i) => (
                      <li key={i} className="flex items-start gap-2 text-[12px] text-ink-secondary leading-relaxed">
                        <span className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${TONE_DOT[tone]}`} aria-hidden="true" />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="text-[12px] text-ink-muted italic">—</p>
              )}
            </article>
          )
        })}
      </div>
    </section>
  )
}
