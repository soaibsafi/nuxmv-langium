import { AstUtils, CstUtils, isLeafCstNode, type AstNode, type ValidationAcceptor } from 'langium';
import {
    AsyncProcessType,
    DefineBody,
    InitBody,
    isAssignConstraint,
    isAtExpression,
    isBinaryExpression,
    isBoundedTemporalExpression,
    isBoundedUntilExpression,
    isConstantSymbol,
    isDefineBody,
    isDefineDeclaration,
    isEnumType,
    isEnumValue,
    isFrozenVariableDeclaration,
    isFunctionSection,
    isInitBody,
    isIVariableDeclaration,
    isNextBody,
    isNextCallExpression,
    isReferenceExpression,
    isSyncProcessType,
    isAsyncProcessType,
    isUnaryExpression,
    isUntilCtlExpression,
    isVarBody,
    isVarBodyAssign,
    Module,
    NextBody,
    NuXmvModel,
    SyncProcessType,
    VarBody,
    VarBodyAssign,
    VariablePath
} from './generated/ast.js';
import { resolvePathSymbol } from './nu-xmv-types.js';

/*
 * Structural rules of the input language that are not about types (manual 2.3):
 * where next() and input variables may occur, how variables may be assigned, unique
 * declarations, module instantiation and circular definitions.
 */

// ---------------------------------------------------------------------------
// Expression contexts: next() and input variables
// ---------------------------------------------------------------------------

export type ExpressionContext = {
    /** e.g. 'INIT constraints', used in messages */
    label: string
    /** simple expressions (manual 2.2.4) must not contain next() */
    allowsNext: boolean
    /** INIT, init(), CTL, COMPUTE and PSL specifications must not refer to input variables (manual 2.3.1) */
    allowsInputs: boolean
    /** LTL operators only occur in LTL specifications, CTL operators only in CTL / COMPUTE specifications */
    temporal: 'none' | 'ltl' | 'ctl'
};

/**
 * Reports next() and input variables where the context does not allow them, including uses
 * hidden behind DEFINEs, and nested next() expressions.
 */
export function checkExpressionContext(
    expressions: Array<AstNode | undefined>,
    context: ExpressionContext,
    accept: ValidationAcceptor
): void {
    for (const expression of expressions) {
        if (!expression) {
            continue;
        }
        for (const node of AstUtils.streamAst(expression)) {
            if (isNextCallExpression(node)) {
                if (AstUtils.getContainerOfType(node.$container, isNextCallExpression)) {
                    accept('error', 'next() cannot be applied twice: nested next() is not allowed.', { node, keyword: 'next' });
                } else if (!context.allowsNext) {
                    accept('error', `next() is not allowed in ${context.label}.`, { node, keyword: 'next' });
                }
            } else if (isReferenceExpression(node) && node.path) {
                checkReference(node.path, context, accept);
            }
            const temporal = temporalOperator(node);
            if (temporal && temporal.logic !== context.temporal) {
                const kind = context.temporal === 'none' ? 'Temporal' : temporal.logic.toUpperCase();
                accept('error', `${kind} operator '${temporal.operator}' is not allowed in ${context.label}.`, { node });
            } else if (temporal && !isAtExpression(node)) {
                // `x @F p` yields a value, so it may be compared; formulas may not
                const operand = nonPropositionalParent(node);
                if (operand) {
                    accept('error', `Temporal operator '${temporal.operator}' cannot be an operand of ${operand}.`, { node });
                }
            }
        }
    }
}

const LTL_UNARY = new Set(['X', 'G', 'F', 'Y', 'Z', 'H', 'O']);
const CTL_UNARY = new Set(['EX', 'AX', 'EF', 'AF', 'EG', 'AG']);

const PROPOSITIONAL_OPERATORS = new Set(['&', '|', 'xor', 'xnor', '->', '<->', '!', 'U', 'V', 'S', 'T', ...LTL_UNARY, ...CTL_UNARY]);

/**
 * Temporal formulas can only be combined with logical and temporal operators: nuXmv rejects
 * e.g. `G p = F q` with a syntax error. Returns a description of the offending parent, if any.
 */
function nonPropositionalParent(node: AstNode): string | undefined {
    let current: AstNode | undefined = node.$container;
    while (current) {
        if (isBinaryExpression(current) || isUnaryExpression(current)) {
            if (!PROPOSITIONAL_OPERATORS.has(current.operator)) {
                return `'${current.operator}'`;
            }
        } else if (isNextCallExpression(current)) {
            return 'next()';
        } else if (current.$type === 'CaseBranch' || current.$type === 'TernaryExpression' || current.$type === 'FunctionCallExpression') {
            return 'a case, conditional or function call';
        } else if (current.$type !== 'GroupedExpression' && !temporalOperator(current)) {
            return undefined;
        }
        current = current.$container;
    }
    return undefined;
}

function temporalOperator(node: AstNode): { logic: 'ltl' | 'ctl', operator: string } | undefined {
    if (isUnaryExpression(node)) {
        return LTL_UNARY.has(node.operator) ? { logic: 'ltl', operator: node.operator }
            : CTL_UNARY.has(node.operator) ? { logic: 'ctl', operator: node.operator } : undefined;
    }
    // U inside E [ p U q ] / A [ p U q ] belongs to the CTL quantifier, wherever precedence put it
    if (isBinaryExpression(node) && ['U', 'V', 'S', 'T'].includes(node.operator)
        && !(node.operator === 'U' && AstUtils.getContainerOfType(node, isUntilCtlExpression))) {
        return { logic: 'ltl', operator: node.operator };
    }
    if (isAtExpression(node)) {
        return { logic: 'ltl', operator: node.operator };
    }
    if (isUntilCtlExpression(node)) {
        return { logic: 'ctl', operator: `${node.quantifier} [ ... ]` };
    }
    if (isBoundedTemporalExpression(node)) {
        return { logic: 'ctl', operator: node.operator };
    }
    if (isBoundedUntilExpression(node) && !isUntilCtlExpression(node.$container)) {
        return { logic: 'ctl', operator: 'BU' };
    }
    return undefined;
}

function checkReference(path: VariablePath, context: ExpressionContext, accept: ValidationAcceptor): void {
    const symbol = resolvePathSymbol(path, 0);
    const insideNext = !!AstUtils.getContainerOfType(path, isNextCallExpression);
    if (isInputVariable(symbol)) {
        if (insideNext) {
            accept('error', `Input variable '${symbol.name}' cannot be used inside next().`, { node: path, property: 'head' });
        } else if (!context.allowsInputs) {
            accept('error', `Input variable '${symbol.name}' cannot be used in ${context.label}.`, { node: path, property: 'head' });
        }
        return;
    }
    if (!isDefineBody(symbol) || path.segments.length > 0) {
        return;
    }
    const usage = defineUsage(symbol);
    if (usage.next && !context.allowsNext) {
        accept('error', `DEFINE '${symbol.name}' contains next(), which is not allowed in ${context.label}.`, { node: path, property: 'head' });
    } else if (usage.next && insideNext) {
        accept('error', `DEFINE '${symbol.name}' contains next(), so it cannot be used inside next().`, { node: path, property: 'head' });
    }
    if (usage.input && insideNext) {
        accept('error', `DEFINE '${symbol.name}' uses input variable '${usage.input}', so it cannot be used inside next().`, { node: path, property: 'head' });
    } else if (usage.input && !context.allowsInputs) {
        accept('error', `DEFINE '${symbol.name}' uses input variable '${usage.input}', which is not allowed in ${context.label}.`, { node: path, property: 'head' });
    }
}

type DefineUsage = { next: boolean, input?: string };
const defineUsageCache = new WeakMap<DefineBody, DefineUsage>();

/** Whether a DEFINE (transitively) contains next() or refers to an input variable. */
function defineUsage(define: DefineBody, visiting: Set<DefineBody> = new Set()): DefineUsage {
    const cached = defineUsageCache.get(define);
    if (cached) {
        return cached;
    }
    if (visiting.has(define)) {
        return { next: false };
    }
    visiting.add(define);
    const usage: DefineUsage = { next: false };
    const body = define.assignment ?? define.arrayValue;
    if (body) {
        for (const node of AstUtils.streamAst(body)) {
            if (isNextCallExpression(node)) {
                usage.next = true;
            } else if (isReferenceExpression(node) && node.path && node.path.segments.length === 0) {
                const symbol = resolvePathSymbol(node.path, 0);
                if (isInputVariable(symbol)) {
                    usage.input ??= symbol.name;
                } else if (isDefineBody(symbol)) {
                    const inner = defineUsage(symbol, visiting);
                    usage.next ||= inner.next;
                    usage.input ??= inner.input;
                }
            }
        }
    }
    visiting.delete(define);
    defineUsageCache.set(define, usage);
    return usage;
}

function isInputVariable(symbol: unknown): symbol is VarBody {
    return isVarBody(symbol) && isIVariableDeclaration(symbol.$container);
}

function isFrozenVariable(symbol: unknown): symbol is VarBody {
    return isVarBody(symbol) && isFrozenVariableDeclaration(symbol.$container);
}

// ---------------------------------------------------------------------------
// Assignments (manual 2.3.9)
// ---------------------------------------------------------------------------

type Assignment = VarBodyAssign | InitBody | NextBody;

/** Input variables cannot be assigned; frozen variables only with init(). */
export function checkAssignmentTarget(assignment: Assignment, accept: ValidationAcceptor): void {
    if (!assignment.var) {
        return;
    }
    const symbol = resolvePathSymbol(assignment.var);
    if (isInputVariable(symbol)) {
        accept('error', `Input variable '${assignment.var.head}' cannot be assigned.`, { node: assignment, property: 'var' });
    } else if (isFrozenVariable(symbol) && !isInitBody(assignment)) {
        accept('error', `Frozen variable '${assignment.var.head}' can only be assigned with init().`, { node: assignment, property: 'var' });
    } else if (isDefineBody(symbol) || isConstantSymbol(symbol) || isEnumValue(symbol)) {
        // module parameters may be assigned: instantiation is call-by-reference (manual 2.3.12)
        accept('error', `Only variables can be assigned, '${assignment.var.head}' is not a variable.`, { node: assignment, property: 'var' });
    }
    for (const segment of assignment.var.segments) {
        if (segment.$type === 'IndexSegment' && dependsOnVariables(segment.index)) {
            accept('error', 'Array subscripts on the left-hand side of assignments must be constant.', { node: segment });
        }
    }
}

/** Whether an expression reads a variable, directly or through DEFINEs. */
function dependsOnVariables(expression: AstNode | undefined, defines: Set<DefineBody> = new Set()): boolean {
    if (!expression) {
        return false;
    }
    return AstUtils.streamAst(expression).some(node => {
        if (!isReferenceExpression(node) || !node.path) {
            return false;
        }
        const symbol = resolvePathSymbol(node.path);
        if (isVarBody(symbol)) {
            return true;
        }
        if (isDefineBody(symbol) && !defines.has(symbol)) {
            return dependsOnVariables(symbol.assignment ?? symbol.arrayValue, new Set([...defines, symbol]));
        }
        return false;
    });
}

/** Declarations and assignments must end with ';' (constraints and specifications need not). */
export function checkSemicolon(node: AstNode & { semicolon: boolean }, accept: ValidationAcceptor): void {
    if (node.semicolon || !node.$cstNode) {
        return;
    }
    const last = CstUtils.streamCst(node.$cstNode).filter(isLeafCstNode).toArray().pop() ?? node.$cstNode;
    accept('error', `Missing ';' at the end of this ${describeStatement(node)}.`, { node, range: last.range });
}

function describeStatement(node: AstNode): string {
    switch (node.$type) {
        case 'VarBody':
            return 'variable declaration';
        case 'DefineBody':
            return 'DEFINE';
        case 'ConstantsDeclaration':
            return 'CONSTANTS declaration';
        case 'FunctionDeclaration':
            return 'function declaration';
        default:
            return 'assignment';
    }
}

/**
 * The single assignment rule: a variable is assigned either with `x :=` or with
 * `init(x) :=` and/or `next(x) :=`, and each of them at most once.
 */
function checkSingleAssignment(assignments: Assignment[], accept: ValidationAcceptor): void {
    const byTarget = new Map<string, Assignment[]>();
    for (const assignment of assignments) {
        const key = pathKey(assignment.var);
        if (key) {
            byTarget.set(key, [...(byTarget.get(key) ?? []), assignment]);
        }
    }
    for (const [target, group] of byTarget) {
        const plain = group.filter(isVarBodyAssign);
        const inits = group.filter(isInitBody);
        const nexts = group.filter(isNextBody);
        const report = (nodes: Assignment[], message: string) =>
            nodes.forEach(node => accept('error', message, { node, property: 'var' }));
        if (plain.length > 1) {
            report(plain.slice(1), `'${target}' is assigned more than once.`);
        }
        if (inits.length > 1) {
            report(inits.slice(1), `init(${target}) is assigned more than once.`);
        }
        if (nexts.length > 1) {
            report(nexts.slice(1), `next(${target}) is assigned more than once.`);
        }
        if (plain.length > 0 && inits.length + nexts.length > 0) {
            report([...inits, ...nexts], `'${target}' is assigned with ':=' and cannot also be assigned with init() or next().`);
        }
    }
}

/**
 * Combinatorial loops: cycles of dependencies between assignments that are not broken by
 * a delay (manual 2.3.9), e.g. `x := y; y := x;` or `next(x) := next(y); next(y) := next(x);`.
 */
function checkCombinatorialLoops(assignments: Assignment[], accept: ValidationAcceptor): void {
    // nodes are 'cur:x', 'next:x' and 'init:x'; an edge a -> b means a's value is computed from b
    const edges = new Map<string, Set<string>>();
    const origin = new Map<string, Assignment>();
    const addEdge = (from: string, to: string) => {
        edges.set(from, (edges.get(from) ?? new Set()).add(to));
    };
    for (const assignment of assignments) {
        const target = pathKey(assignment.var);
        if (!target) {
            continue;
        }
        if (isVarBodyAssign(assignment)) {
            // an invariant assignment holds in every state, in particular the initial and the next one
            const { current } = collectDependencies(assignment.assignment);
            for (const prefix of ['cur', 'next', 'init']) {
                origin.set(`${prefix}:${target}`, assignment);
                current.forEach(dependency => addEdge(`${prefix}:${target}`, `${prefix}:${dependency}`));
            }
        } else if (isInitBody(assignment)) {
            origin.set(`init:${target}`, assignment);
            collectDependencies(assignment.initial).current.forEach(dependency => addEdge(`init:${target}`, `init:${dependency}`));
        } else {
            // dependencies on current values are delayed by one step, only next() values matter
            origin.set(`next:${target}`, assignment);
            collectDependencies(assignment.next).next.forEach(dependency => addEdge(`next:${target}`, `next:${dependency}`));
        }
    }

    const reported = new Set<string>();
    const state = new Map<string, 'visiting' | 'done'>();
    const stack: string[] = [];
    const visit = (node: string) => {
        state.set(node, 'visiting');
        stack.push(node);
        for (const next of edges.get(node) ?? []) {
            if (state.get(next) === 'visiting') {
                const cycle = stack.slice(stack.indexOf(next));
                // an `x := …` loop shows up in the current, init and next view: report it once
                const key = cycle.map(item => item.slice(item.indexOf(':') + 1)).sort().join('|');
                const assignment = origin.get(next);
                if (!reported.has(key) && assignment) {
                    reported.add(key);
                    const names = [...cycle, next].map(item => describeNode(item)).join(' -> ');
                    accept('error', `Combinatorial loop in assignments: ${names}.`, { node: assignment, property: 'var' });
                }
            } else if (!state.has(next) && edges.has(next)) {
                visit(next);
            }
        }
        stack.pop();
        state.set(node, 'done');
    };
    for (const node of edges.keys()) {
        if (!state.has(node)) {
            visit(node);
        }
    }
}

function describeNode(node: string): string {
    const [prefix, ...rest] = node.split(':');
    const name = rest.join(':');
    return prefix === 'cur' ? name : `${prefix}(${name})`;
}

/** Variables an expression reads, split into current-state and next-state reads, looking through DEFINEs. */
function collectDependencies(expression: AstNode | undefined): { current: Set<string>, next: Set<string> } {
    const result = { current: new Set<string>(), next: new Set<string>() };
    const visit = (root: AstNode | undefined, inNext: boolean, defines: Set<DefineBody>) => {
        if (!root) {
            return;
        }
        for (const node of AstUtils.streamAst(root)) {
            if (!isReferenceExpression(node) || !node.path) {
                continue;
            }
            // roots are assignment values and DEFINE bodies, which are never inside next() themselves
            const nested = inNext || !!AstUtils.getContainerOfType(node.$container, isNextCallExpression);
            const symbol = resolvePathSymbol(node.path);
            if (isVarBody(symbol)) {
                const key = pathKey(node.path);
                if (key) {
                    (nested ? result.next : result.current).add(key);
                }
            } else if (isDefineBody(symbol) && node.path.segments.length === 0 && !defines.has(symbol)) {
                visit(symbol.assignment ?? symbol.arrayValue, nested, new Set([...defines, symbol]));
            }
        }
    };
    visit(expression, false, new Set());
    return result;
}

function pathKey(path: VariablePath | undefined): string | undefined {
    const text = path?.$cstNode?.text;
    return text ? text.replace(/\s+/g, '') : path?.head;
}

// ---------------------------------------------------------------------------
// Module level
// ---------------------------------------------------------------------------

export function checkModule(module: Module, accept: ValidationAcceptor): void {
    checkDuplicateDeclarations(module, accept);
    const assignments = module.elements
        .filter(isAssignConstraint)
        .flatMap(constraint => constraint.bodies);
    checkSingleAssignment(assignments, accept);
    checkCombinatorialLoops(assignments, accept);
    checkCircularDefines(module, accept);
    if (module.name === 'main' && module.params.length > 0) {
        accept('error', `Module 'main' must not have parameters.`, { node: module, property: 'params' });
    }
}

/** Variables, defines, module instances, functions and parameters share one namespace (manual 2.3.15). */
function checkDuplicateDeclarations(module: Module, accept: ValidationAcceptor): void {
    const seen = new Map<string, AstNode>();
    const wholeNames = new Set<string>();
    const indexedNames = new Set<string>();
    const declare = (node: AstNode & { name: string }) => {
        if (!node.name) {
            return;
        }
        // element-wise array DEFINEs (d[0] := ...; d[1] := ...;) share a name
        const indexed = isDefineBody(node) && node.indices.length > 0;
        const key = indexed
            ? node.name + node.indices.map(index => index.$cstNode?.text ?? '').join('')
            : node.name;
        const clash = indexed ? wholeNames.has(node.name) : indexedNames.has(node.name);
        (indexed ? indexedNames : wholeNames).add(node.name);
        if (seen.has(key) || clash) {
            accept('error', `Duplicate declaration of '${key}' in module '${module.name}'.`, { node, property: 'name' });
        } else {
            seen.set(key, node);
        }
    };
    module.params.forEach(declare);
    for (const element of module.elements) {
        if ('vars' in element) {
            element.vars.forEach(declare);
            element.vars.forEach(variable => checkEnumerationValues(variable, accept));
        } else if (isDefineDeclaration(element)) {
            element.defineBodies.forEach(declare);
        } else if (isFunctionSection(element)) {
            element.functions.forEach(declare);
        }
    }
}

/** All elements of an enumeration have to be unique (manual 2.1.2). */
function checkEnumerationValues(variable: VarBody, accept: ValidationAcceptor): void {
    let type: unknown = variable.type;
    while (type && typeof type === 'object' && 'type' in type && (type as { $type?: string }).$type?.endsWith('ArrayType')) {
        type = (type as { type: unknown }).type;
    }
    if (!isEnumType(type)) {
        return;
    }
    const seen = new Set<string>();
    for (const value of type.values) {
        const text = isEnumValue(value) ? value.name : String(value.value);
        if (seen.has(text)) {
            accept('error', `Duplicate enumeration value '${text}'.`, { node: value });
        }
        seen.add(text);
    }
}

/** Forward references to defined symbols are allowed but circular definitions are not (manual 2.3.2). */
function checkCircularDefines(module: Module, accept: ValidationAcceptor): void {
    const defines = module.elements.filter(isDefineDeclaration).flatMap(element => element.defineBodies);
    const reported = new Set<string>();
    for (const define of defines) {
        const cycle = findDefineCycle(define, define, [define], new Set());
        if (cycle) {
            const key = cycle.map(item => item.name).sort().join('|');
            if (!reported.has(key)) {
                reported.add(key);
                accept('error', `Circular definition: ${[...cycle, define].map(item => item.name).join(' -> ')}.`, { node: define, property: 'name' });
            }
        }
    }
}

function findDefineCycle(start: DefineBody, current: DefineBody, path: DefineBody[], visited: Set<DefineBody>): DefineBody[] | undefined {
    visited.add(current);
    const body = current.assignment ?? current.arrayValue;
    if (!body) {
        return undefined;
    }
    for (const node of AstUtils.streamAst(body)) {
        if (!isReferenceExpression(node) || !node.path) {
            continue;
        }
        const symbol = resolvePathSymbol(node.path);
        // element-wise array DEFINEs resolve by name only, so following them could report false cycles
        if (!isDefineBody(symbol) || symbol.indices.length > 0) {
            continue;
        }
        if (symbol === start) {
            return path;
        }
        if (!visited.has(symbol)) {
            const cycle = findDefineCycle(start, symbol, [...path, symbol], visited);
            if (cycle) {
                return cycle;
            }
        }
    }
    return undefined;
}

export function checkModuleInstantiation(type: SyncProcessType | AsyncProcessType, accept: ValidationAcceptor): void {
    const module = type.module?.ref;
    if (!module) {
        return;
    }
    if (type.params.length !== module.params.length) {
        accept('error', `Module '${module.name}' expects ${module.params.length} parameter${module.params.length === 1 ? '' : 's'}, found ${type.params.length}.`, {
            node: type,
            property: 'module'
        });
    }
}

export function checkProgram(model: NuXmvModel, accept: ValidationAcceptor): void {
    const seen = new Map<string, Module>();
    for (const module of model.modules) {
        if (!module.name) {
            continue;
        }
        if (seen.has(module.name)) {
            accept('error', `Duplicate module '${module.name}'.`, { node: module, property: 'name' });
        } else {
            seen.set(module.name, module);
        }
    }
    if (model.modules.length > 0 && !seen.has('main')) {
        accept('error', `No module named 'main': nuXmv starts from the module 'main'.`, { node: model.modules[0], property: 'name' });
    }
    checkCircularInstantiation(model, accept);
}

/** Forward references to module names are allowed, but circular references are not (manual 2.3.12). */
function checkCircularInstantiation(model: NuXmvModel, accept: ValidationAcceptor): void {
    const instantiated = (module: Module): Module[] => AstUtils.streamAst(module)
        .filter((node): node is SyncProcessType | AsyncProcessType => isSyncProcessType(node) || isAsyncProcessType(node))
        .map(node => node.module?.ref)
        .filter((target): target is Module => !!target)
        .toArray();
    const reported = new Set<string>();
    for (const start of model.modules) {
        const search = (current: Module, path: Module[], visited: Set<Module>): Module[] | undefined => {
            for (const target of instantiated(current)) {
                if (target === start) {
                    return path;
                }
                if (!visited.has(target)) {
                    visited.add(target);
                    const found = search(target, [...path, target], visited);
                    if (found) {
                        return found;
                    }
                }
            }
            return undefined;
        };
        const cycle = search(start, [start], new Set([start]));
        if (cycle) {
            const key = cycle.map(module => module.name).sort().join('|');
            if (!reported.has(key)) {
                reported.add(key);
                accept('error', `Circular module instantiation: ${[...cycle, start].map(module => module.name).join(' -> ')}.`, {
                    node: start,
                    property: 'name'
                });
            }
        }
    }
}
