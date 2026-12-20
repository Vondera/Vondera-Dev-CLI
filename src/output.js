/** `--json` mode: one JSON document on stdout, everything else on stderr or silent. */
let json = false;
export const setJson = (on) => { json = Boolean(on); };
export const isJson = () => json;

export function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
