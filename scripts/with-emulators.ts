/**
 * Runs a command with the Firebase emulators: node scripts/with-emulators.ts "astro dev"
 *
 * On Windows, `java` is often a launcher that starts the real Java. Firebase then stops only the launcher and the
 * database emulator keeps running, which blocks its port for the next run. So the real Java goes first in the path.
 */
import { spawnSync } from 'node:child_process';
import { delimiter, join } from 'node:path';

const command = process.argv[2];
if (!command) throw new Error('Which command?');
const settings = spawnSync('java', ['-XshowSettings:properties', '-version'], { encoding: 'utf8' });
const home = settings.stderr?.match(/java\.home = (.+)/)?.[1]?.trim();
if (!home) throw new Error('The database emulator needs Java 21 or newer.');

const pathName = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH')!;
const { status } = spawnSync(`firebase emulators:exec --project demo-between-nodes --only auth,firestore "${command}"`, {
  shell: true, stdio: 'inherit', env: { ...process.env, [pathName]: join(home, 'bin') + delimiter + process.env[pathName] },
});
process.exit(status ?? 1);
