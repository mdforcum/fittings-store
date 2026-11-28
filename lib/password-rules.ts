// The shortest password a login may have. Kept apart from lib/passwords.ts
// (which needs Node's crypto) so a form in the browser can say the same number.
export const MIN_PASSWORD = 10;
