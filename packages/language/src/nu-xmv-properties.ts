import type { LangiumDocument } from 'langium';
import type { CodeLensProvider } from 'langium/lsp';
import type { CodeLens, CodeLensParams } from 'vscode-languageserver';
import {
    isArrayType,
    isAsyncProcessType,
    isComputeSpecification,
    isCtlSpecification,
    isFrozenVariableDeclaration,
    isInvarSpecification,
    isIsaDeclaration,
    isIVariableDeclaration,
    isLtlSpecification,
    isNuXmvModel,
    isPslSpecification,
    isSyncProcessType,
    isVariableDeclaration,
    type CtlSpecification,
    type ComputeSpecification,
    type InvarSpecification,
    type LtlSpecification,
    type Module,
    type NuXmvModel,
    type PslSpecification,
    type Type
} from './generated/ast.js';

export type NuXmvProperty = CtlSpecification | ComputeSpecification | LtlSpecification | PslSpecification | InvarSpecification;

export interface NuXmvPropertyOccurrence {
    property: NuXmvProperty
    /** Index in nuXmv's property database, as accepted by `nuXmv -n <index>`. */
    index: number
    /** Instance path such as `a.l`; empty for properties of `main`. */
    instance: string
}

/** Command the client runs when a "Check" lens is clicked: arguments are [documentUri, propertyIndex]. */
export const CHECK_PROPERTY_COMMAND = 'nuxmv.checkProperty';

// nuXmv numbers properties grouped by kind in this order (verified with `show_property` on nuXmv 2.x).
function propertyRank(element: unknown): number {
    if (isCtlSpecification(element)) return 0;
    if (isComputeSpecification(element)) return 1;
    if (isLtlSpecification(element)) return 2;
    if (isPslSpecification(element)) return 3;
    if (isInvarSpecification(element)) return 4;
    return -1;
}

/**
 * Computes the `-n` index of every property instance, mirroring how nuXmv flattens `main`:
 * module elements in source order, each module-typed variable expanding its instance's
 * properties in place (depth first), then a stable grouping by property kind.
 * Returns undefined when the indices cannot be determined reliably.
 */
export function computePropertyIndices(model: NuXmvModel): NuXmvPropertyOccurrence[] | undefined {
    const modules = new Map(model.modules.map(module => [module.name, module]));
    const main = modules.get('main');
    if (!main) {
        return undefined;
    }
    const found: Array<{ property: NuXmvProperty, instance: string, rank: number }> = [];
    const stack = new Set<Module>();

    const moduleOfType = (type: Type): Module | undefined | null => {
        if (isSyncProcessType(type) || isAsyncProcessType(type)) {
            return modules.get(type.module.$refText) ?? null;
        }
        return undefined;
    };
    const containsModule = (type: Type): boolean =>
        isArrayType(type) ? containsModule(type.type) : moduleOfType(type) !== undefined;

    const visit = (module: Module, instance: string): boolean => {
        if (stack.has(module)) {
            return false;
        }
        stack.add(module);
        for (const element of module.elements) {
            const rank = propertyRank(element);
            if (rank >= 0) {
                found.push({ property: element as NuXmvProperty, instance, rank });
            } else if (isVariableDeclaration(element) || isIVariableDeclaration(element) || isFrozenVariableDeclaration(element)) {
                for (const variable of element.vars) {
                    // shortcut: module arrays (`array 0..1 of m`) are not expanded, so no indices; add if users need lenses there.
                    if (isArrayType(variable.type) && containsModule(variable.type)) {
                        return false;
                    }
                    const child = moduleOfType(variable.type);
                    if (child === null || (child && !visit(child, instance ? `${instance}.${variable.name}` : variable.name))) {
                        return false;
                    }
                }
            } else if (isIsaDeclaration(element)) {
                return false; // ISA is deprecated and its expansion order is unverified
            }
        }
        stack.delete(module);
        return true;
    };

    if (!visit(main, '')) {
        return undefined;
    }
    return found
        .map((entry, order) => ({ ...entry, order }))
        .sort((a, b) => a.rank - b.rank || a.order - b.order)
        .map((entry, index) => ({ property: entry.property, instance: entry.instance, index }));
}

export class NuXmvCodeLensProvider implements CodeLensProvider {
    provideCodeLens(document: LangiumDocument, _params: CodeLensParams): CodeLens[] | undefined {
        const model = document.parseResult.value;
        if (!isNuXmvModel(model) || document.parseResult.parserErrors.length > 0) {
            return undefined;
        }
        return computePropertyIndices(model)?.flatMap(({ property, index, instance }) => {
            const range = property.$cstNode?.range;
            if (!range) {
                return [];
            }
            return [{
                range: { start: range.start, end: range.start },
                command: {
                    title: instance ? `▶ Check in ${instance}` : '▶ Check',
                    command: CHECK_PROPERTY_COMMAND,
                    arguments: [document.uri.toString(), index]
                }
            }];
        });
    }
}
