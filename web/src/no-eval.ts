// R13-4: zod 4 checks once whether it may compile parsers with `new Function('')`. The platform's Content Security Policy
// allows scripts from the app itself only (no 'unsafe-eval'), so that check was refused and logged a console error
// ("'script-src' was not explicitly set, so 'default-src' is used as a fallback"). The screens never need the compiled
// parsers: zod is told not to try. Imported first by every web entry, before any schema parses.
import { config } from 'zod';

config({ jitless: true });
