import React from 'react';
const paths = {
  apps: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  plus: 'M5 12h14M12 5v14',
  close: 'M6 6l12 12M18 6 6 18',
  up: 'M12 20V4m-7 7 7-7 7 7',
  down: 'M12 4v16m-7-7 7 7 7-7',
  wide: 'M3 8V4h6m6 0h6v4M3 16v4h6m6 0h6v-4',
  narrow: 'M9 4v5H4m16 0h-5V4M4 15h5v5m6 0v-5h5',
  folder: 'M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 3h18',
  pin: 'M8 4h8m-7 0v6l-3 4v1h12v-1l-3-4V4m-3 11v6',
  archive: 'M3 4h18v4H3zM5 8v12h14V8m-9 4h4',
  edit: 'm4 16 13-13 4 4-13 13-5 1 1-5Zm10-10 4 4',
  trash: 'M4 6h16m-11 0V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  image: 'M3 3h18v18H3zM3 17l5-5 4 4 4-5 5 6M9 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5Q17 3 12 6v14',
  upload: 'M4 15v5h16v-5m-8 0V3m-5 5 5-5 5 5',
  download: 'M4 16v4h16v-4M12 3v12m-5-5 5 5 5-5',
  left: 'm15 5-7 7 7 7',
  right: 'm9 5 7 7-7 7',
  zoom: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6M7 10h6m-3-3v6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  more: 'M5 12h.1m6.9 0h.1m6.9 0h.1',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-5v6l4 2',
  settings:
    'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm6 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  logout: 'M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5',
  plug: 'M9 3v5m6-5v5M5 8h14M7 8v4a5 5 0 0 0 10 0V8m-5 9v4',
  saved: 'M6 4h12v17l-6-4-6 4z',
  copy: 'M8 8h12v13H8zM4 16V3h12',
  envelope: 'M3 5h18v14H3zM3 6l9 7 9-7',
};
export function Icon({ name, size = 17 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      className="frame-icon"
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === 'more' ? 3 : 1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
