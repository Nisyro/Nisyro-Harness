export function scriptValue(value: unknown) {
  const json = JSON.stringify(value);
  if (json === undefined) throw new TypeError('Expected a JSON value');
  return `JSON.parse(decodeURIComponent("${encodeURIComponent(json)}"))`;
}
