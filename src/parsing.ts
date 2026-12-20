import * as path from "node:path";
import ts from "typescript";
import { MAX_AST_NODES } from "./types.js";
import type {
  CoverageWarning,
  FallbackKind,
  LogicalExpressionOccurrence,
  ParsedSource,
} from "./types.js";

function scriptKindForPath(relPath: string): ts.ScriptKind {
  switch (path.extname(relPath).toLowerCase()) {
    case ".tsx":
      return ts.ScriptKind.TSX;
    case ".jsx":
      return ts.ScriptKind.JSX;
    case ".js":
    case ".mjs":
    case ".cjs":
      return ts.ScriptKind.JS;
    default:
      return ts.ScriptKind.TS;
  }
}

function unwrapParens(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function classifyFallback(node: ts.Expression): FallbackKind {
  const unwrapped = unwrapParens(node);
  if (ts.isNumericLiteral(unwrapped)) {
    return "numeric-literal";
  }
  if (ts.isStringLiteralLike(unwrapped)) {
    return "string-literal";
  }
  if (
    unwrapped.kind === ts.SyntaxKind.TrueKeyword ||
    unwrapped.kind === ts.SyntaxKind.FalseKeyword
  ) {
    return "boolean-literal";
  }
  if (ts.isIdentifier(unwrapped)) {
    return "identifier";
  }
  return "other";
}

function isObjectShadowed(node: ts.Node, objectName: string): boolean {
  let current: ts.Node | undefined = node.parent;
  let declarationCount = 0;

  while (current !== undefined) {
    if (ts.isFunctionLike(current)) {
      for (const param of current.parameters) {
        if (ts.isIdentifier(param.name) && param.name.text === objectName) {
          declarationCount += 1;
        }
      }
    }
    if (ts.isBlock(current) || ts.isSourceFile(current)) {
      for (const stmt of current.statements) {
        if (ts.isVariableStatement(stmt)) {
          for (const decl of stmt.declarationList.declarations) {
            if (ts.isIdentifier(decl.name) && decl.name.text === objectName) {
              // Local variable declaration shadowing an outer binding.
              if (ts.isBlock(current)) {
                declarationCount += 1;
              }
            }
          }
        }
      }
    }
    current = current.parent;
  }
  return (
    declarationCount > 1 || (declarationCount === 1 && isLocalBlockDeclaration(node, objectName))
  );
}

function isLocalBlockDeclaration(node: ts.Node, objectName: string): boolean {
  let current: ts.Node | undefined = node.parent;
  while (current !== undefined) {
    if (ts.isBlock(current)) {
      for (const stmt of current.statements) {
        if (ts.isVariableStatement(stmt)) {
          for (const decl of stmt.declarationList.declarations) {
            if (ts.isIdentifier(decl.name) && decl.name.text === objectName) {
              return true;
            }
          }
        }
      }
    }
    current = current.parent;
  }
  return false;
}

/**
 * Parses TypeScript/JavaScript using ONLY the bundled `ts.createSourceFile` syntax parser.
 * Never loads the target project's compiler, tsconfig, plugins, imports, or code.
 */
export function parseSourceSyntax(relPath: string, sourceText: string): ParsedSource {
  const sourceFile = ts.createSourceFile(
    relPath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    scriptKindForPath(relPath),
  );

  // Access internal syntax diagnostics cleanly without creating a full ts.Program.
  const maybeDiagnostics = (sourceFile as unknown as { parseDiagnostics?: ts.Diagnostic[] })
    .parseDiagnostics;
  const parseErrorCount = Array.isArray(maybeDiagnostics) ? maybeDiagnostics.length : 0;

  const occurrences: LogicalExpressionOccurrence[] = [];
  const coverageWarnings: CoverageWarning[] = [];
  let nodeCount = 0;
  let incomplete = parseErrorCount > 0;

  if (parseErrorCount > 0) {
    coverageWarnings.push({
      code: "PARSE_DIAGNOSTIC",
      line: 1,
      column: 1,
      detail: `Parser reported ${parseErrorCount} syntax diagnostic(s); check results are incomplete.`,
    });
  }

  const posInfo = (node: ts.Node): { line: number; column: number } => {
    const lc = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    return { line: lc.line + 1, column: lc.character + 1 };
  };

  const visit = (node: ts.Node): void => {
    nodeCount += 1;
    if (nodeCount > MAX_AST_NODES) {
      incomplete = true;
      return;
    }

    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
        node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
    ) {
      const operator: "||" | "??" =
        node.operatorToken.kind === ts.SyntaxKind.BarBarToken ? "||" : "??";
      const left = unwrapParens(node.left);
      const chained =
        ts.isBinaryExpression(left) &&
        (left.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
          left.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken);

      if (ts.isPropertyAccessExpression(left)) {
        const expr = unwrapParens(left.expression);
        if (ts.isIdentifier(expr)) {
          const pos = posInfo(node);
          const optionalChain = Boolean(left.questionDotToken);
          const shadowedObject = isObjectShadowed(node, expr.text);
          const fallbackKind = classifyFallback(node.right);

          occurrences.push({
            line: pos.line,
            column: pos.column,
            operator,
            objectName: expr.text,
            propertyName: left.name.text,
            fallbackKind,
            optionalChain,
            shadowedObject,
            chained,
          });

          if (optionalChain) {
            coverageWarnings.push({
              code: "OPTIONAL_CHAIN",
              line: pos.line,
              column: pos.column,
              detail: "Optional chaining on logical fallback may have subtle nullish semantics.",
            });
          }
          if (shadowedObject) {
            coverageWarnings.push({
              code: "SHADOWED_OBJECT",
              line: pos.line,
              column: pos.column,
              detail:
                "Local variable shadows an identifier; syntax-only matching cannot prove runtime type identity.",
            });
          }
          if (chained) {
            coverageWarnings.push({
              code: "CHAINED_LOGICAL",
              line: pos.line,
              column: pos.column,
              detail: "Chained logical expression detected; review precedence manually.",
            });
          }
        }
      } else if (ts.isElementAccessExpression(left)) {
        const pos = posInfo(node);
        coverageWarnings.push({
          code: "ELEMENT_ACCESS",
          line: pos.line,
          column: pos.column,
          detail: "Bracket/computed property access is outside the v0.1 syntax matcher.",
        });
      } else if (ts.isIdentifier(left) && !chained) {
        const pos = posInfo(node);
        coverageWarnings.push({
          code: "ALIASED_PROPERTY",
          line: pos.line,
          column: pos.column,
          detail:
            "Standalone identifier used with logical fallback; aliased or destructured properties are not tracked semantically.",
        });
      }
    }

    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      node.initializer !== undefined
    ) {
      const pos = posInfo(node);
      coverageWarnings.push({
        code: "DESTRUCTURED_PROPERTY",
        line: pos.line,
        column: pos.column,
        detail: "Object destructuring detected; property aliases are not tracked semantically.",
      });
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  return {
    relPath,
    occurrences,
    parseErrorCount,
    coverageWarnings,
    nodeCount,
    incomplete,
  };
}
