import { parser as java } from '@lezer/java';
import { parser as javascript } from '@lezer/javascript';
import { parser as python } from '@lezer/python';

/** Every language an exercise can be written in, in the order the picker shows them. */
export const LANGUAGES = {
  python: { label: 'Python', extension: '.py', parser: python },
  java: { label: 'Java', extension: '.java', parser: java },
  typescript: { label: 'TypeScript', extension: '.ts', parser: javascript.configure({ dialect: 'ts' }) },
} as const;

export type Language = keyof typeof LANGUAGES;
export const LANGUAGE_IDS = Object.keys(LANGUAGES) as Language[];
export const isLanguage = (id: string): id is Language => id in LANGUAGES;
