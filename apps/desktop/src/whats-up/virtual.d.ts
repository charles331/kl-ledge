/** The releases embedded by scripts/whats-up-assets.ts, newest first. */
declare module 'virtual:whats-up' {
  const releases: import('./manifest').WhatsUpRelease[];
  export default releases;
}
