// Module references in TypeScript and JavaScript sources, found with the parser of the `typescript`
// devDependency (TypeScript 7's API) rather than with a pattern, so no comment, string, regular
// expression, JSX text or template literal can hide or fake one. The boundary check and the Preact
// vendoring both read imports through this.
import {
  isCallExpression,
  isExportDeclaration,
  isExternalModuleReference,
  isIdentifier,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isImportTypeNode,
  isLiteralTypeNode,
  isNoSubstitutionTemplateLiteral,
  isStringLiteral,
  type Node,
  NodeFlags,
  type SourceFile,
  SyntaxKind,
} from 'typescript/unstable/ast'
import { createVirtualFileSystem } from 'typescript/unstable/fs'
import { API } from 'typescript/unstable/sync'

export interface ModuleReference {
  /** The module specifier; null when it is computed, as in `import(name)`. */
  specifier: string | null
  /** Erased when types are stripped: `import type`, `export type … from`, a type's `import('…')`. */
  typeOnly: boolean
  /** Offsets of the specifier's text inside its quotes, or of the whole argument when computed. */
  start: number
  end: number
}

/**
 * The references in each source, in source order. Keys are relative POSIX paths, such as
 * `src/core/types.ts`; the extension decides how a source is parsed (JSX in `.tsx` and `.jsx`).
 */
export function moduleReferences(sources: ReadonlyMap<string, string>): Map<string, ModuleReference[]> {
  const files = Object.fromEntries([...sources].map(([path, text]) => [`/${path}`, text]))
  const api = new API({ cwd: '/', fs: createVirtualFileSystem(files) })
  try {
    const snapshot = api.updateSnapshot({ openFiles: Object.keys(files) })
    const references = new Map<string, ModuleReference[]>()
    for (const path of sources.keys()) {
      const source = snapshot.getDefaultProjectForFile(`/${path}`)?.program.getSourceFile(`/${path}`)
      if (!source) throw new Error(`TypeScript could not parse ${path}`)
      references.set(path, referencesIn(source))
    }
    return references
  } finally {
    api.close()
  }
}

function referencesIn(source: SourceFile): ModuleReference[] {
  const found: ModuleReference[] = []
  const add = (specifier: Node, typeOnly: boolean): void => {
    const start = specifier.getStart(source)
    if (isStringLiteral(specifier) || isNoSubstitutionTemplateLiteral(specifier)) {
      found.push({ specifier: specifier.text, typeOnly, start: start + 1, end: specifier.end - 1 })
    } else {
      found.push({ specifier: null, typeOnly, start, end: specifier.end })
    }
  }
  const visit = (node: Node): void => {
    // JSDoc tags such as `@import` are parsed into nodes too, but they are comments at runtime.
    if (node.flags & NodeFlags.Reparsed) return
    if (isImportDeclaration(node)) {
      add(node.moduleSpecifier, node.importClause?.phaseModifier === SyntaxKind.TypeKeyword)
    } else if (isExportDeclaration(node) && node.moduleSpecifier) {
      add(node.moduleSpecifier, node.isTypeOnly)
    } else if (isImportEqualsDeclaration(node) && isExternalModuleReference(node.moduleReference)) {
      add(node.moduleReference.expression, node.isTypeOnly)
    } else if (isImportTypeNode(node) && isLiteralTypeNode(node.argument)) {
      add(node.argument.literal, true)
    } else if (isCallExpression(node) && node.arguments[0]) {
      // `import('…')`, and `require('…')` in CommonJS.
      const callee = node.expression
      const loads =
        callee.kind === SyntaxKind.ImportKeyword || (isIdentifier(callee) && callee.text === 'require')
      if (loads) add(node.arguments[0], false)
    }
    node.forEachChild(visit)
  }
  visit(source)
  return found
}
