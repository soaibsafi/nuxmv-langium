import { AstUtils } from 'langium';
import {
    ConstantSymbol,
    DefineBody,
    EnumType,
    EnumValue,
    FormalParameter,
    FunctionDeclaration,
    isArrayType,
    isEnumType,
    isEnumValue,
    isModule,
    isNuXmvModel,
    Module,
    NuXmvModel,
    Type,
    VarBody
} from './generated/ast.js';

export type NuXmvSymbol = Module | VarBody | FormalParameter | DefineBody | ConstantSymbol | EnumValue | FunctionDeclaration;

/** A symbolic constant: a symbolic enum value or a CONSTANTS entry. */
export type SymbolicConstant = EnumValue | ConstantSymbol;

export function hasSymbolName<T extends NuXmvSymbol>(symbol: T | undefined): symbol is T {
    return typeof symbol?.name === 'string' && symbol.name.length > 0;
}

export function findContainingModule(node: object): Module | undefined {
    return AstUtils.getContainerOfType(node as never, isModule);
}

export function findRoot(node: object): NuXmvModel | undefined {
    return AstUtils.getContainerOfType(node as never, (item): item is NuXmvModel => isNuXmvModel(item))
        ?? (isNuXmvModel(node) ? node : undefined);
}

export function collectModuleSymbols(module: Module): NuXmvSymbol[] {
    const symbols: NuXmvSymbol[] = [];
    if (hasSymbolName(module)) {
        symbols.push(module);
    }
    symbols.push(...module.params.filter(hasSymbolName));
    for (const element of module.elements) {
        if ('vars' in element && Array.isArray(element.vars)) {
            symbols.push(...element.vars.filter(hasSymbolName));
            for (const variable of element.vars) {
                symbols.push(...symbolicEnumValues(variable.type));
            }
        }
        if ('defineBodies' in element && Array.isArray(element.defineBodies)) {
            symbols.push(...element.defineBodies.filter(hasSymbolName));
        }
        if ('constants' in element && Array.isArray(element.constants)) {
            symbols.push(...element.constants.filter(hasSymbolName));
        }
        if ('functions' in element && Array.isArray(element.functions)) {
            symbols.push(...element.functions.filter(hasSymbolName));
        }
    }
    return symbols;
}

export function collectVisibleModuleSymbols(module: Module): Exclude<NuXmvSymbol, Module>[] {
    return collectModuleSymbols(module).filter((symbol): symbol is Exclude<NuXmvSymbol, Module> => !isModule(symbol));
}

export function collectSymbolNames(module: Module): string[] {
    return [...new Set(collectModuleSymbols(module).map(symbol => symbol.name))];
}

/** Whether the program declares `@TIME_DOMAIN continuous`, i.e. is a timed transition system. */
export function isTimedModel(node: object): boolean {
    return findRoot(node)?.timeDomain?.domain === 'continuous';
}

export function collectDeclaredModules(node: object): Module[] {
    return findRoot(node)?.modules.filter(hasSymbolName) ?? [];
}

/**
 * The enumeration type of a declared type, looking through array element types
 * (`array 0..3 of {a, b}`).
 */
export function enumTypeOf(type: Type | undefined): EnumType | undefined {
    let current: Type | undefined = type;
    while (isArrayType(current)) {
        current = current.type;
    }
    return isEnumType(current) ? current : undefined;
}

/** The symbolic (identifier) values of a declared enumeration type, if any. */
export function symbolicEnumValues(type: Type | undefined): EnumValue[] {
    return enumTypeOf(type)?.values.filter((value): value is EnumValue => isEnumValue(value) && hasSymbolName(value)) ?? [];
}

const globalConstantsCache = new WeakMap<NuXmvModel, Map<string, SymbolicConstant[]>>();

/**
 * Symbolic constants live in a program-wide namespace (manual 2.3.15): a constant declared
 * by any enumeration type or CONSTANTS declaration may be used in every module.
 */
export function findGlobalSymbolicConstants(node: object, name: string): SymbolicConstant[] {
    const root = findRoot(node);
    if (!root) {
        return [];
    }
    let table = globalConstantsCache.get(root);
    if (!table) {
        table = new Map();
        for (const module of root.modules) {
            for (const symbol of collectModuleSymbols(module)) {
                if (isEnumValue(symbol) || symbol.$type === 'ConstantSymbol') {
                    const constant = symbol as SymbolicConstant;
                    const existing = table.get(constant.name);
                    if (existing) {
                        existing.push(constant);
                    } else {
                        table.set(constant.name, [constant]);
                    }
                }
            }
        }
        globalConstantsCache.set(root, table);
    }
    return table.get(name) ?? [];
}
