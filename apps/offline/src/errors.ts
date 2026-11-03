/** Errors the offline edition shows to people on the setup screen or in the console. */
export class OfflineError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}
