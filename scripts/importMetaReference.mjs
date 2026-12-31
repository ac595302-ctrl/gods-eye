import ts from "typescript";

/** Vite module workers/assets are runtime imports, not orphaned source files. */
export function importMetaReference(node) {
  if (
    !ts.isNewExpression(node) ||
    !ts.isIdentifier(node.expression) ||
    node.expression.text !== "URL"
  )
    return null;
  const [specifier, base] = node.arguments || [];
  if (
    !specifier ||
    !ts.isStringLiteralLike(specifier) ||
    !specifier.text.startsWith(".") ||
    !base ||
    !ts.isPropertyAccessExpression(base) ||
    base.name.text !== "url"
  )
    return null;
  const meta = base.expression;
  if (
    !ts.isMetaProperty(meta) ||
    meta.keywordToken !== ts.SyntaxKind.ImportKeyword ||
    meta.name.text !== "meta"
  )
    return null;
  return specifier.text;
}
