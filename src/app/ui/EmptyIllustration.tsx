/** Small line illustration for empty states: a map pin over an empty grid. */
export function EmptyIllustration() {
  return (
    <svg className="empty-illustration" viewBox="0 0 96 64" width="96" height="64" aria-hidden="true" focusable="false">
      <path d="M8 52h80M8 40h80M8 28h80M24 12v48M48 12v48M72 12v48" className="empty-grid" />
      <path d="M48 14c-7 0-12 5-12 11 0 9 12 21 12 21s12-12 12-21c0-6-5-11-12-11Z" className="empty-pin" />
      <circle cx="48" cy="25" r="4" className="empty-pin-dot" />
    </svg>
  );
}
