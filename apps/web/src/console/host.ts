/** admin.<base domain> is Cynatech's console (apps/api platform routes), not a hotel. Kept apart so sign-in stays small. */
export const isConsoleHost = () => typeof location !== 'undefined' && location.hostname.startsWith('admin.');
