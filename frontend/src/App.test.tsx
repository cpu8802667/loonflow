import fs from 'fs';
import path from 'path';
import ts from 'typescript';
import { matchRoutes, RouteObject } from 'react-router-dom';

// Read the real JSX route tree without loading every page and its network dependencies.
function appRoutes(): RouteObject[] {
  const source = ts.createSourceFile('App.tsx', fs.readFileSync(path.join(__dirname, 'App.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const route = (node: ts.Node): RouteObject | null => {
    if (!ts.isJsxElement(node) && !ts.isJsxSelfClosingElement(node)) return null;
    const opening = ts.isJsxElement(node) ? node.openingElement : node;
    if (opening.tagName.getText(source) !== 'Route') return null;
    const attribute = opening.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(source) === 'path') as ts.JsxAttribute | undefined;
    const value = attribute?.initializer;
    const expression = value && ts.isJsxExpression(value) ? value.expression : value;
    const routePath = expression && ts.isStringLiteral(expression) ? expression.text : undefined;
    const children = ts.isJsxElement(node) ? node.children.map(route).filter((item): item is RouteObject => item !== null) : [];
    return { path: routePath, children: children.length ? children : undefined };
  };
  let result: RouteObject[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'routes' && node.initializer && ts.isArrayLiteralExpression(node.initializer)) {
      result = node.initializer.elements.map(route).filter((item): item is RouteObject => item !== null);
    } else ts.forEachChild(node, visit);
  };
  visit(source);
  if (!result.length) throw Error('App route definitions were not found');
  return result;
}

test.each([
  ['/ticket/statistics', '/ticket'],
  ['/setting/timing', '/setting'],
  ['/setting/sla', '/setting'],
  ['/service/catalog', '/service'],
  ['/service/guide', '/service'],
  ['/service/analysis', '/service'],
  ['/service/improvements', '/service'],
  ['/service/timing', '/service'],
  ['/service/statistics', '/service'],
  ['/ticket/reports', '/ticket'],
  ['/ticket/duty', '/ticket'],
])('matches %s under the correct parent', (url, parent) => {
  const matches = matchRoutes(appRoutes(), url)!;
  expect(matches[0].route.path).toBe(parent);
  expect(matches[matches.length - 1].route.path).toBe(url);
});

test('the route tree remains valid when opening the sign-in page', () => {
  expect(matchRoutes(appRoutes(), '/signIn')).not.toBeNull();
});
