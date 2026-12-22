/** A cut through a continuous play symbol. Scales down to fit the window title. */
export function Mark({ size = 30 }: { size?: number }) {
  return <svg className="brand-mark" width={size} height={size} viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">
    <path d="M3.5 8a5.3 5.3 0 0 1 8-4.6l7.1 4.1L3.5 22.6Z"/>
    <path d="M5 26.4 21.7 9.6l5.4 3.1a3.8 3.8 0 0 1 0 6.6l-15.6 9A5.25 5.25 0 0 1 5 26.4Z"/>
  </svg>
}

export function Brand() {
  return <div className="brand"><Mark/><span>Clipline</span></div>
}
