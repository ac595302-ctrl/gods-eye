import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const files = [
  'src/features/automation/ui/Editor.tsx',
  'src/features/automation/ui/OwnFlows.tsx',
  'src/features/automation/ui/Results.tsx',
  'src/features/automation/ui/Stage.tsx',
  'src/features/automation/ui/Start.tsx',
  'src/features/automation/ui/StepCard.tsx',
  'src/features/automation/ui/When.tsx',
  'src/features/automation/ui/Words.tsx',
  'src/components/layout/Sidebar.tsx',
  'src/components/layout/SidebarAutomationMenu.tsx',
  'src/components/layout/SidebarNotificationsPanel.tsx',
  'src/components/modals/ReaderIntelPanel.tsx',
  'src/features/echo-memos/ui/SavedMemos.tsx',
  'src/features/stock-desk/ui/components/AssetIntelSidebar.tsx',
  'src/features/analytics/ui/components/ReportViewer.tsx',
  'src/features/global-feed/ui/CanonicalNewsReviewPanel.tsx',
  'src/features/global-feed/ui/GlobalFeedLiveWire.tsx',
  'src/features/global-feed/ui/GlobalFeedTimeline.tsx',
  'src/features/global-feed/ui/ProgressiveNewsBrief.tsx',
  'src/features/global-feed/ui/index.tsx',
];

const nativeInteractiveTags = new Set(['button', 'a', 'input', 'select', 'textarea', 'summary']);

const tagName = (opening: ts.JsxOpeningLikeElement) => opening.tagName.getText();
const role = (opening: ts.JsxOpeningLikeElement) => {
  const attribute = opening.attributes.properties.find((property): property is ts.JsxAttribute => (
    ts.isJsxAttribute(property) && property.name.getText() === 'role'
  ));
  return attribute?.initializer && ts.isStringLiteral(attribute.initializer) ? attribute.initializer.text : null;
};
const isInteractive = (opening: ts.JsxOpeningLikeElement) => (
  nativeInteractiveTags.has(tagName(opening)) || ['button', 'link'].includes(role(opening) || '')
);

const violations: string[] = [];
for (const file of files) {
  const sourceText = fs.readFileSync(file, 'utf8');
  const sourceFile = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const visit = (node: ts.Node, interactiveAncestors: ts.JsxOpeningLikeElement[]) => {
    if (ts.isJsxElement(node)) {
      const opening = node.openingElement;
      const nested = isInteractive(opening) && interactiveAncestors.length > 0;
      if (nested) {
        const position = sourceFile.getLineAndCharacterOfPosition(opening.getStart(sourceFile));
        const parent = interactiveAncestors[interactiveAncestors.length - 1]!;
        violations.push(`${file}:${position.line + 1} <${tagName(opening)}> is nested in <${tagName(parent)}>`);
      }
      const nextAncestors = isInteractive(opening) ? [...interactiveAncestors, opening] : interactiveAncestors;
      node.children.forEach((child) => visit(child, nextAncestors));
      return;
    }
    if (ts.isJsxSelfClosingElement(node)) {
      if (isInteractive(node) && interactiveAncestors.length > 0) {
        const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        const parent = interactiveAncestors[interactiveAncestors.length - 1]!;
        violations.push(`${file}:${position.line + 1} <${tagName(node)}> is nested in <${tagName(parent)}>`);
      }
      return;
    }
    ts.forEachChild(node, (child) => visit(child, interactiveAncestors));
  };
  visit(sourceFile, []);
}

assert.deepEqual(violations, [], `Nested interactive controls found:\n${violations.join('\n')}`);
console.log(`Interactive control ownership contracts passed across ${files.length} Feed, Reader Intel, Workflows, Assistant, reports, and Sidebar files.`);
