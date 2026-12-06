import type { ReactNode } from 'react'

const paths = {
  core: <><path d="M12 2.5 20.2 7v10l-8.2 4.5L3.8 17V7z" /><path d="m12 7 4.4 2.5v5L12 17l-4.4-2.5v-5z" /><path d="M12 10v4m-2-2h4" /></>,
  chat: <path d="M20.5 11.5a8 8 0 0 1-8 8H4l1.8-3.5a8 8 0 1 1 14.7-4.5Z M9 11.5h7m-7 3h4" />,
  mic: <><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5.5 11v1a6.5 6.5 0 0 0 13 0v-1M12 18.5V22m-3 0h6" /></>,
  send: <><path d="m5 12 14-7-4.5 14-3.3-6.2L5 12Z" /><path d="m11.2 12.8 4.3-4" /></>,
  stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
  close: <path d="m6 6 12 12M6 18 18 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  sidebar: <><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="M9 5v14m3.5-9h4m-4 4h4" /></>,
  expand: <path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5" />,
  collapse: <path d="M4 9h5V4m11 5h-5V4M9 20v-5H4m11 5v-5h5" />,
  calendar: <><rect x="4" y="6" width="16" height="14" rx="2" /><path d="M8 4v4m8-4v4M4 11h16m-12 4h3" /></>,
  layers: <path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5" />,
  spark: <path d="M12 3l2.1 6.9L21 12l-6.9 2.1L12 21l-2.1-6.9L3 12l6.9-2.1L12 3Zm7 0v4m-2-2h4" />,
  search: <><circle cx="10.5" cy="10.5" r="5.5" /><path d="m15 15 4.5 4.5" /></>,
  network: <path d="M4 19h2m3 0v-4m4 4v-8m4 8V7m4 12V3" />,
  activity: <path d="M2 12h5l3-6 4 12 3-6h5" />,
  arrow: <path d="M7 17 17 7M8 7h9v9" />,
  volume: <path d="M3 9h4l5-4v14l-5-4H3V9Zm13-1a5.5 5.5 0 0 1 0 8m2.8-10.8a9.5 9.5 0 0 1 0 13.6" />,
  muted: <path d="M3 9h4l5-4v14l-5-4H3V9Zm13 1 5 5m0-5-5 5" />,
} satisfies Record<string, ReactNode>

export function Icon({ name, size = 20 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  )
}
