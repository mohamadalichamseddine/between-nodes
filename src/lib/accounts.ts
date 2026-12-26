/**
 * Accounts are optional: they only save progress. Everything is open without one.
 *
 * READY is true since Google sign-in was turned on in the Firebase console, on 2026-12-26. With false, the site shows
 * nothing about accounts, and progress stays in the browser. With `npm run dev:accounts` accounts work locally, with
 * made-up people.
 */
const READY = true;

/** Who runs the site and how to reach them, for the contact page. */
export const OWNER = { name: 'Mohamad Ali Chamseddine', contact: 'mohamadali.chamseddine@gmail.com', linkedin: 'https://www.linkedin.com/in/mohamadalichamseddine/' };

/** True inside the Firebase emulators, set in astro.config.mjs. */
export const EMULATORS = __EMULATORS__;
export const ACCOUNTS: boolean = READY || EMULATORS;
