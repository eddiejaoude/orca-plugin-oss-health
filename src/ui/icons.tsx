const icons = {
  activity: 'M3 12h4l3-7 4 14 3-7h4',
  arrow: 'M6 18 18 6M8 6h10v10',
  branch:
    'M6 5v9a4 4 0 0 0 4 4h4a4 4 0 0 0 4-4V9M6 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM18 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
  check: 'm5 12 4 4L19 6',
  chevron: 'm9 5 7 7-7 7',
  close: 'm6 6 12 12M18 6 6 18',
  copy: 'M9 9h11v11H9zM15 9V4H4v11h5',
  download: 'M12 3v12m-5-4 5 5 5-5M4 17v4h16v-4',
  folder: 'M3 7h7l2 2h9v11H3zM3 7V4h7l2 3h6',
  github:
    'M9 18c-4 1-4-2-6-2m12 5v-3.2a3 3 0 0 0-.8-2.3c2.6-.3 5.4-1.3 5.4-5.8a4.5 4.5 0 0 0-1.2-3.1 4.2 4.2 0 0 0-.2-3.1S17.2 3.2 15 4.7a12 12 0 0 0-6 0C6.8 3.2 5.8 3.5 5.8 3.5a4.2 4.2 0 0 0-.2 3.1 4.5 4.5 0 0 0-1.2 3.1c0 4.5 2.8 5.5 5.4 5.8A3 3 0 0 0 9 17.8V21',
  info: 'M12 11v5m0-8h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  minus: 'M6 12h12',
  refresh: 'M20 11a8 8 0 0 0-14-5L3 9m0-6v6h6m-5 4a8 8 0 0 0 14 5l3-3m0 6v-6h-6',
  settings: 'M4 7h16M4 17h16M8 4v6m8 4v6',
  spark: 'M12 2 3 13h7l-1 9 12-13h-8z',
  warning: 'M12 8v5m0 4h.01M12 3l9 17H3z',
} as const

export type IconName = keyof typeof icons

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.65"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  )
}
