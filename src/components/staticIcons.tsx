import type { ReactNode, SVGProps } from 'react'

/**
 * The few icons that render on marketing pages and the root not-found page, as plain SVG (Lucide shapes, ISC).
 * `lucide-react` brings a ~2 KB gzip runtime into the client entry chunk; marketing pages stay ≤ 120 KB (docs/12 §7.5).
 * App code keeps using lucide-react.
 */
const icon = (children: ReactNode) =>
  function StaticIcon(props: SVGProps<SVGSVGElement>) {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" width={24} height={24} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" {...props}>
        {children}
      </svg>
    )
  }

export const GlobeIcon = icon(
  <>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
    <path d="M2 12h20" />
  </>,
)

export const ChevronDownIcon = icon(<path d="m6 9 6 6 6-6" />)

export const CheckIcon = icon(<path d="M20 6 9 17l-5-5" />)

export const FileQuestionIcon = icon(
  <>
    <path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" />
    <path d="M9 9.5a3 2.5 0 016 0c0 2-2 2-3 3.5" />
    <path d="M12 17h.01" />
  </>,
)

export const CircleCheckIcon = icon(
  <>
    <circle cx="12" cy="12" r="10" />
    <path d="m9 12 2 2 4-4" />
  </>,
)

export const CircleAlertIcon = icon(
  <>
    <circle cx="12" cy="12" r="10" />
    <line x1="12" x2="12" y1="8" y2="12" />
    <line x1="12" x2="12.01" y1="16" y2="16" />
  </>,
)
