// @ts-check
/** Join class names, skipping falsy values. @param {...(string | false | null | undefined)} c */
export const cx = (...c) => c.filter(Boolean).join(' ');
