import { init, parse } from 'es-module-lexer';

export async function scriptImports(source: string) {
  await init();
  const [imports] = parse(source);
  return imports.flatMap((item) =>
    (item.type === 'static' || item.type === 'reexport-star') && item.specifier
      ? [item.specifier]
      : [],
  );
}
