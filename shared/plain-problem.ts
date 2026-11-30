// A problem the server lists for a field ("quantity: Too big: expected string to have <=60 characters") as people read
// it ("Quantity: at most 60 characters"). The checks' own words (zod) never reach a screen; a problem in plain words
// already ("Containers received: give their number.") is left as it is.
const ZOD: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^Too small: expected string to have >=1 characters?$/, () => 'fill it in'],
  [/^Too big: expected string to have <=?(\d+) characters?$/, (m) => `at most ${m[1]} characters`],
  [/^Too small: expected string to have >=?(\d+) characters?$/, (m) => `at least ${m[1]} characters`],
  [/^Too big: expected (?:number|int|bigint) to be <(=?)(\S+)$/, (m) => (m[1] ? `at most ${m[2]}` : `less than ${m[2]}`)],
  [/^Too small: expected (?:number|int|bigint) to be >(=?)(\S+)$/, (m) => (m[1] ? `at least ${m[2]}` : `more than ${m[2]}`)],
  [/^Too big: expected (?:array|set) to have <=?(\d+) items?$/, (m) => `at most ${m[1]}`],
  [/^Too small: expected (?:array|set) to have >=?(\d+) items?$/, (m) => `at least ${m[1]}`],
  [/^Invalid input: expected \w+, received undefined$/, () => 'fill it in'],
  [/^Invalid input: expected int, received \w+$/, () => 'a whole number'],
  [/^Invalid input: expected number, received \w+$/, () => 'a number'],
  [/^Invalid option: expected one of .*$/, () => 'pick one of the choices'],
  [/^Unrecognized keys?: .*$/, () => 'the screen sent something the server does not know: reload the page and try again'],
  [/^Invalid (?:input|string|date|ISO date|ISO datetime|email|URL|UUID)\b.*$/, () => 'not in the expected form'],
];

// "specVersionId" → "Spec version", "sampled.2" → "Sampled", "body" or none → no field name.
const fieldWords = (path: string) => {
  const key = path.split('.').filter((x) => !/^\d+$/.test(x)).at(-1) ?? '';
  if (!key || key === 'body') return '';
  const w = key.replace(/Id$/, '').replace(/([a-z\d])([A-Z])/g, '$1 $2').replaceAll('_', ' ').toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
};

/** One problem as people read it: the field in words and the check in plain words. */
export function plainProblem(problem: string): string {
  // A field's problem as the server lists it: "path: message" (a key path in code form, or empty).
  const m = /^([a-z_]\w*(?:\.\w+)*)?: (.+)$/s.exec(problem);
  const message = m ? m[2]! : problem;
  const zod = ZOD.map(([re, say]) => { const x = re.exec(message); return x ? say(x) : null; }).find((x) => x !== null);
  if (!m) return zod ?? problem;
  const field = fieldWords(m[1] ?? '');
  const said = zod ?? message;
  return field ? `${field}: ${said}` : said.charAt(0).toUpperCase() + said.slice(1);
}
