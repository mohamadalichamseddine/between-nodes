import { defineConfig } from 'astro/config';

export default defineConfig({
  // Change to https://betweennodes.dev once the domain is bought.
  site: 'https://betweennodes.web.app',
  trailingSlash: 'always',
  devToolbar: { enabled: false },
  // The TypeScript compiler only runs while building: load it as it is instead of bundling it.
  vite: {
    ssr: { external: ['typescript'] },
    // `npm run dev:accounts` starts the Firebase emulators, which set this variable.
    define: { __EMULATORS__: JSON.stringify(Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST)) },
  },
});
